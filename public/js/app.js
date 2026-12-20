// Einstiegspunkt: baut die App-Hülle (Kopfleiste, Navigation, Miniplayer) und startet das Routing.
import { route, startRouter, go, clearKeepAlive, render } from './router.js';
import { state, on, loadStatus, setAuth, signedIn, saveSettings, refreshAuth } from './state.js';
import { api, html, raw, el, esc, debounce, $, prefetch } from './util.js';
import { icon } from './icons.js';
import { openMenu, openDialog, closeOverlay, toast, avatar, isMobile } from './components.js';
import { player } from './player.js';

// ---- Routen (gleiche Pfade wie youtube.com) -------------------------------------
route('/', () => import('./pages/home.js'), { name: 'home', keepAlive: true });
route('/results', () => import('./pages/search.js'), { name: 'search', keepAlive: true });
route('/watch', () => import('./pages/watch.js'), { name: 'watch' });
route('/shorts', () => import('./pages/shorts.js'), { name: 'shorts' });
route('/shorts/:id', () => import('./pages/shorts.js'), { name: 'shorts' });
route('/channel/:id', () => import('./pages/channel.js'), { name: 'channel', keepAlive: true });
route('/channel/:id/:tab', () => import('./pages/channel.js'), { name: 'channel', keepAlive: true });
route('/(@[^/]+)', () => import('./pages/channel.js'), { name: 'channel', keepAlive: true });
route('/(@[^/]+)/:tab', () => import('./pages/channel.js'), { name: 'channel', keepAlive: true });
route('/c/:name', () => import('./pages/resolve.js'), { name: 'resolve' });
route('/c/:name/:tab', () => import('./pages/resolve.js'), { name: 'resolve' });
route('/user/:name', () => import('./pages/resolve.js'), { name: 'resolve' });
route('/playlist', () => import('./pages/playlist.js'), { name: 'playlist' });
route('/feed/subscriptions', () => import('./pages/subscriptions.js'), { name: 'subscriptions', keepAlive: true });
route('/feed/channels', () => import('./pages/channels.js'), { name: 'channels' });
route('/feed/you', () => import('./pages/you.js'), { name: 'you' });
route('/feed/library', () => import('./pages/you.js'), { name: 'you' });
route('/feed/history', () => import('./pages/history.js'), { name: 'history' });
route('/feed/playlists', () => import('./pages/playlists.js'), { name: 'playlists' });
route('/feed/trending', () => import('./pages/explore.js'), { name: 'explore' });
route('/feed/explore', () => import('./pages/explore.js'), { name: 'explore' });
route('/hashtag/:tag', () => import('./pages/hashtag.js'), { name: 'hashtag', keepAlive: true });
route('/notifications', () => import('./pages/notifications.js'), { name: 'notifications' });
route('/settings', () => import('./pages/settings.js'), { name: 'settings' });
route('/([A-Za-z0-9_-]{11})', () => import('./pages/resolve.js'), { name: 'resolve' }); // youtu.be-Links

// ---- Kopfleiste ------------------------------------------------------------------------
const LOGO = `<svg class="logo-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#7C4DFF"/><path d="M12 1a11 11 0 0 1 11 11h-3.6A7.4 7.4 0 0 0 12 4.6z" fill="#00E5FF"/><path d="M9.4 7.2v9.6L17 12z" fill="#fff"/></svg>`;

function buildMasthead() {
  $('#guide-btn').innerHTML = icon('menu');
  $('.logo-icon').innerHTML = LOGO;
  $('#search-back').innerHTML = icon('back');
  $('.search-icon-inline').innerHTML = icon('search');
  $('#search-clear').innerHTML = icon('close');
  $('.search-btn').innerHTML = icon('search');
  $('#voice-btn').innerHTML = icon('mic');
  $('#search-toggle').innerHTML = icon('search');
  $('#notif-btn').insertAdjacentHTML('afterbegin', icon('bell'));
  renderAccountButton();

  $('#guide-btn').onclick = toggleGuide;
  $('#guide-scrim').onclick = () => toggleGuide(false);
  $('#search-toggle').onclick = () => openMobileSearch(true);
  $('#search-back').onclick = () => openMobileSearch(false);
  $('#account-btn').onclick = (e) => accountMenu(e.currentTarget);
  $('#notif-btn').onclick = () => go('/notifications');
  setupSearch();
  setupVoice();
}

// "Du" in der Navigation zeigt nach der Anmeldung das Profilbild (wie in der App).
function updateYouNav() {
  const acc = state.auth.account;
  document.querySelectorAll('.pivot-item[data-name="you"], .mini-item[data-name="you"]').forEach((a) => {
    const label = a.querySelector('span:last-child')?.textContent || 'Du';
    if (signedIn() && acc?.photo) a.innerHTML = `${avatar(acc.photo, 26, acc.name)}<span>${label}</span>`;
    else a.innerHTML = `${icon('library', 'base-icon')}${icon('libraryFilled', 'when-active')}<span>${label}</span>`;
  });
}

function renderAccountButton() {
  updateYouNav();
  const b = $('#account-btn');
  const acc = state.auth.account;
  if (signedIn()) {
    b.innerHTML = String(avatar(acc?.photo, 32, acc?.name || 'G'));
    b.classList.remove('sign-in');
    $('#notif-btn').hidden = false;
    refreshNotifCount();
  } else {
    b.innerHTML = isMobile() ? icon('account') : `${icon('account')}<span>Anmelden</span>`;
    b.classList.add('sign-in');
    $('#notif-btn').hidden = true;
  }
}

let accountWait = null;
function waitForAccount() {
  clearInterval(accountWait);
  let tries = 0;
  accountWait = setInterval(async () => {
    const a = await refreshAuth();
    if (++tries >= 15 || a.status !== 'signed_in' || a.account?.photo) clearInterval(accountWait);
  }, 2000);
}

// Vorschaubilder der vorgeladenen Shorts schon in den Cache holen.
const warmedShorts = new Set();
async function warmShorts() {
  try {
    const { ids } = await api('/api/shorts/warm');
    for (const id of ids || []) {
      if (warmedShorts.has(id)) continue;
      warmedShorts.add(id);
      new Image().src = `https://i.ytimg.com/vi/${id}/oar2.jpg`;
    }
  } catch {}
}

async function refreshNotifCount() {
  try {
    const { count } = await api('/api/notifications/count');
    const badge = $('#notif-badge');
    badge.hidden = !count;
    badge.textContent = count > 9 ? '9+' : String(count);
  } catch {}
}

function openMobileSearch(open) {
  document.body.classList.toggle('mobile-search', open);
  if (open) {
    const input = $('#search-input');
    input.focus();
    showSuggestions(input.value);
  } else {
    hideSuggestions();
  }
}

// ---- Suche mit Vorschlägen -----------------------------------------------------------
let suggestCtl = null;
let activeSuggestion = -1;

function setupSearch() {
  const form = $('#search-form');
  const input = $('#search-input');
  const clear = $('#search-clear');
  const fetchSuggestions = debounce((q) => showSuggestions(q), 150);

  input.addEventListener('input', () => {
    clear.classList.toggle('visible', !!input.value);
    activeSuggestion = -1;
    fetchSuggestions(input.value);
  });
  input.addEventListener('focus', () => {
    form.classList.add('focused');
    showSuggestions(input.value);
  });
  input.addEventListener('blur', () => {
    form.classList.remove('focused');
    setTimeout(hideSuggestions, 180);
  });
  input.addEventListener('keydown', (e) => {
    const items = [...document.querySelectorAll('#suggestions li')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      const n = items.length;
      if (e.key === 'ArrowDown') activeSuggestion = activeSuggestion + 1 >= n ? -1 : activeSuggestion + 1;
      else activeSuggestion = activeSuggestion - 1 < -1 ? n - 1 : activeSuggestion - 1;
      items.forEach((li, i) => li.classList.toggle('active', i === activeSuggestion));
      if (activeSuggestion >= 0) input.value = items[activeSuggestion].dataset.q;
    } else if (e.key === 'Escape') {
      hideSuggestions();
      input.blur();
    }
  });
  clear.addEventListener('mousedown', (e) => e.preventDefault());
  clear.onclick = () => {
    input.value = '';
    clear.classList.remove('visible');
    input.focus();
    showSuggestions('');
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitSearch(input.value);
  });
}

function submitSearch(q) {
  q = q.trim();
  if (!q) return;
  hideSuggestions();
  $('#search-input').blur();
  document.body.classList.remove('mobile-search');
  // Direkt eingefügte YouTube-Links öffnen.
  const link = parseYouTubeLink(q);
  if (link) return go(link);
  go(`/results?search_query=${encodeURIComponent(q)}`);
}

export function parseYouTubeLink(q) {
  try {
    const u = new URL(q);
    if (u.hostname === 'youtu.be') return `/watch?v=${u.pathname.slice(1)}${u.searchParams.get('t') ? `&t=${u.searchParams.get('t')}` : ''}`;
    if (/(^|\.)youtube\.com$/.test(u.hostname)) return u.pathname + u.search;
  } catch {}
  return null;
}

async function showSuggestions(q) {
  const list = $('#suggestions');
  suggestCtl?.abort();
  suggestCtl = new AbortController();
  let data;
  try {
    data = await api(`/api/suggest?q=${encodeURIComponent(q.trim())}`, { signal: suggestCtl.signal });
  } catch {
    return;
  }
  const input = $('#search-input');
  if (document.activeElement !== input) return;
  list.innerHTML = '';
  for (const s of data.suggestions || []) {
    const li = el(html`<li role="option" data-q="${s.text}" class="${s.history ? 'history' : ''}">${raw(icon(s.history ? 'history' : 'search'))}<span>${highlight(s.text, q)}</span>${s.history ? html`<button class="sugg-remove" aria-label="Entfernen">Entfernen</button>` : ''}</li>`);
    li.addEventListener('mousedown', (e) => e.preventDefault());
    li.addEventListener('click', async (e) => {
      if (e.target.closest('.sugg-remove')) {
        await api(`/api/suggest?q=${encodeURIComponent(s.text)}`, { method: 'DELETE' }).catch(() => {});
        li.remove();
        return;
      }
      input.value = s.text;
      submitSearch(s.text);
    });
    list.appendChild(li);
  }
  list.hidden = !list.children.length;
}

function highlight(text, q) {
  q = q.trim().toLowerCase();
  if (q && text.toLowerCase().startsWith(q)) return raw(`${esc(text.slice(0, q.length))}<b>${esc(text.slice(q.length))}</b>`);
  return text;
}

function hideSuggestions() {
  $('#suggestions').hidden = true;
}

function setupVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('#voice-btn');
  if (!SR) {
    btn.hidden = true;
    return;
  }
  btn.onclick = () => {
    const rec = new SR();
    rec.lang = state.settings.lang === 'en' ? 'en-US' : 'de-DE';
    rec.interimResults = true;
    const body = el(`<div class="voice"><div class="voice-mic">${icon('mic')}</div><p class="voice-text">Sprich jetzt…</p></div>`);
    openDialog({ title: 'Sprachsuche', body, onClose: () => rec.abort() });
    rec.onresult = (e) => {
      const t = [...e.results].map((r) => r[0].transcript).join('');
      body.querySelector('.voice-text').textContent = t;
      if (e.results[e.results.length - 1].isFinal) {
        closeOverlay();
        $('#search-input').value = t;
        submitSearch(t);
      }
    };
    rec.onerror = () => {
      body.querySelector('.voice-text').textContent = 'Spracherkennung nicht verfügbar.';
    };
    rec.start();
  };
}

// ---- Navigation (Seitenleiste & untere Leiste) -------------------------------------
const NAV = [
  { href: '/', label: 'Startseite', icon: 'home', active: 'homeFilled', name: 'home' },
  { href: '/shorts', label: 'Shorts', icon: 'shorts', active: 'shortsFilled', name: 'shorts' },
  { href: '/feed/subscriptions', label: 'Abos', icon: 'subs', active: 'subsFilled', name: 'subscriptions' }
];

function buildGuide() {
  const g = $('#guide');
  const you = [
    { href: '/feed/history', label: 'Verlauf', icon: 'history', name: 'history' },
    { href: '/feed/playlists', label: 'Playlists', icon: 'playlist', name: 'playlists' },
    { href: '/playlist?list=WL', label: 'Später ansehen', icon: 'clock' },
    { href: '/playlist?list=LL', label: 'Videos mit „Mag ich“', icon: 'like' }
  ];
  const explore = [
    { href: '/feed/trending', label: 'Trends', icon: 'trending', name: 'explore' },
    { href: '/results?search_query=Musik', label: 'Musik', icon: 'music' },
    { href: '/results?search_query=Gaming', label: 'Gaming', icon: 'gaming' },
    { href: '/results?search_query=Nachrichten', label: 'Nachrichten', icon: 'news' },
    { href: '/results?search_query=Sport', label: 'Sport', icon: 'sports' },
    { href: '/results?search_query=live&features=live', label: 'Live', icon: 'live' }
  ];
  const link = (n) => html`<a class="guide-item" href="${n.href}" data-name="${n.name || ''}" data-href="${n.href}">${raw(icon(n.icon, n.active ? 'base-icon' : ''))}${n.active ? raw(icon(n.active, 'when-active')) : ''}<span>${n.label}</span></a>`;
  g.innerHTML = html`
    <div class="guide-head"><button class="icon-btn guide-close" aria-label="Navigation schließen">${raw(icon('menu'))}</button><a href="/" class="logo">${raw(`<span class="logo-icon">${LOGO}</span>`)}<span class="logo-text">Video Launcher</span></a></div>
    <div class="guide-section">${NAV.map(link)}</div>
    <div class="guide-section"><a class="guide-title" href="/feed/you">Du ${raw(icon('right'))}</a>${you.map(link)}</div>
    <div class="guide-section guide-subs"><h3 class="guide-title"><a href="/feed/channels">Abos</a></h3><div class="guide-subs-list"></div></div>
    <div class="guide-section"><h3 class="guide-title">Entdecken</h3>${explore.map(link)}</div>
    <div class="guide-section">${link({ href: '/settings', label: 'Einstellungen', icon: 'settings', name: 'settings' })}</div>
    <footer class="guide-footer">Ohne Werbung · ohne API-Key · läuft auf deinem Handy.<br>Inhalte © ihre jeweiligen Urheber.</footer>
  `.toString();
  g.querySelector('.guide-close').onclick = () => toggleGuide(false);
  g.addEventListener('click', (e) => {
    if (e.target.closest('a') && !isWide()) toggleGuide(false);
  });

  $('#mini-guide').innerHTML = [...NAV, { href: '/feed/you', label: 'Du', icon: 'library', active: 'libraryFilled', name: 'you' }]
    .map((n) => html`<a class="mini-item" href="${n.href}" data-name="${n.name}">${raw(icon(n.icon, 'base-icon'))}${raw(icon(n.active, 'when-active'))}<span>${n.label}</span></a>`)
    .join('');

  $('#pivot-bar').innerHTML = [
    ...NAV,
    { href: '/feed/you', label: 'Du', icon: 'library', active: 'libraryFilled', name: 'you' }
  ]
    .map((n) => html`<a class="pivot-item" href="${n.href}" data-name="${n.name}">${raw(icon(n.icon, 'base-icon'))}${raw(icon(n.active, 'when-active'))}<span>${n.label}</span></a>`)
    .join('');
  loadGuideSubs();
}

export async function loadGuideSubs() {
  const box = $('.guide-subs-list');
  if (!box) return;
  try {
    const { items } = await api('/api/subscriptions');
    state.subs = new Set(items.map((c) => c.id));
    box.innerHTML = '';
    const show = items.slice(0, 7);
    for (const c of show) {
      box.appendChild(el(html`<a class="guide-item" href="/channel/${c.id}">${avatar(c.avatar, 24, c.name)}<span>${c.name}</span></a>`));
    }
    if (items.length > 7) box.appendChild(el(html`<a class="guide-item" href="/feed/channels">${raw(icon('down'))}<span>${items.length - 7} weitere anzeigen</span></a>`));
    if (!items.length) box.appendChild(el('<p class="guide-hint">Abonniere Kanäle, um ihre neuesten Videos hier zu sehen.</p>'));
  } catch {
    box.innerHTML = '';
  }
}

const isWide = () => matchMedia('(min-width: 1312px)').matches;

function toggleGuide(force) {
  if (isWide() && document.body.dataset.page !== 'watch') {
    const collapsed = force === undefined ? !document.body.classList.contains('guide-collapsed') : !force;
    document.body.classList.toggle('guide-collapsed', collapsed);
    localStorage.setItem('vl:guideCollapsed', collapsed ? '1' : '0');
    return;
  }
  const open = force ?? !document.body.classList.contains('guide-open');
  document.body.classList.toggle('guide-open', open);
  $('#guide-scrim').hidden = !open;
}

function markActiveNav(path, name) {
  const full = location.pathname + location.search;
  document.querySelectorAll('[data-name], .guide-item[data-href]').forEach((a) => {
    const active = (a.dataset.name && a.dataset.name === name) || (a.dataset.href && a.dataset.href === full && !a.dataset.name);
    a.classList.toggle('active', !!active);
  });
}

// ---- Konto & Anmeldung ---------------------------------------------------------------
function accountMenu(anchor) {
  if (!signedIn()) {
    loginDialog();
    return;
  }
  const acc = state.auth.account || {};
  const items = [
    { icon: 'accountBox', label: `${acc.name || 'Google-Konto'}${acc.handle ? ` (${acc.handle})` : ''}`, run: () => acc.channelId && go(`/channel/${acc.channelId}`) },
    { divider: true },
    { icon: 'library', label: 'Du', run: () => go('/feed/you') },
    { icon: 'history', label: 'Verlauf', run: () => go('/feed/history') },
    { icon: 'theme', label: `Design: ${state.settings.theme === 'light' ? 'Hell' : state.settings.theme === 'system' ? 'Gerätedesign' : 'Dunkel'}`, run: () => themeMenu(anchor) },
    { icon: 'settings', label: 'Einstellungen', run: () => go('/settings') },
    { divider: true },
    { icon: 'logout', label: 'Abmelden', run: logout }
  ];
  openMenu(anchor, items);
}

export function themeMenu(anchor) {
  const cur = state.settings.theme;
  openMenu(anchor, [
    { label: 'Gerätedesign verwenden', check: cur === 'system', run: () => saveSettings({ theme: 'system' }) },
    { label: 'Dunkles Design', check: cur === 'dark', run: () => saveSettings({ theme: 'dark' }) },
    { label: 'Helles Design', check: cur === 'light', run: () => saveSettings({ theme: 'light' }) }
  ]);
}

async function logout() {
  try {
    setAuth(await api('/api/auth/logout', { method: 'POST' }));
    window.VLAndroid?.clearLogin?.();
    toast('Abgemeldet');
  } catch (e) {
    toast(e.message);
  }
}

let authPoll = null;

export function loginDialog() {
  const body = el(html`<div class="login">
    <div class="login-hero">${raw(LOGO)}<p>Melde dich mit deinem Google-Konto an, um deine Abos, Playlists, „Mag ich“-Bewertungen, den Verlauf und Empfehlungen zu nutzen – weiterhin ohne Werbung.</p></div>
    <div class="login-step login-start">
      <button class="btn btn-google">${raw('<svg viewBox="0 0 48 48" class="g-logo" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>')}<span>Mit Google anmelden</span></button>
      <p class="muted small">Du meldest dich direkt auf der offiziellen Google-Seite an. Dein Passwort wird nie in diese App eingegeben – auf dem Handy wird nur der Zugangsschlüssel gespeichert.</p>
    </div>
    <div class="login-step login-code" hidden>
      <p>1. Öffne <a class="login-url" target="_blank" rel="noopener" href="https://www.google.com/device">google.com/device</a> (auf diesem oder einem anderen Gerät)</p>
      <p>2. Gib diesen Code ein:</p>
      <div class="login-codebox"><code class="login-code-text"></code><button class="btn btn-text login-copy">${raw(icon('link'))} Kopieren</button></div>
      <p>3. Wähle dein Konto und bestätige den Zugriff.</p>
      <div class="login-wait"><div class="spinner"></div><span>Warte auf Bestätigung…</span></div>
    </div>
    <div class="login-step login-error" hidden><p class="error-text"></p><button class="btn btn-outline login-retry">Erneut versuchen</button></div>
    <details class="login-device" hidden>
      <summary>Alternative: Mit Code auf google.com/device anmelden</summary>
      <button class="btn btn-outline device-start">Code anzeigen</button>
    </details>
    <details class="login-cookie">
      <summary>Alternative: Mit Browser-Cookies anmelden</summary>
      <p class="muted small">Melde dich in einem Browser auf youtube.com an, kopiere den kompletten <code>Cookie</code>-Header einer Anfrage (Entwicklertools → Netzwerk) und füge ihn hier ein. Die Cookies bleiben nur auf deinem Handy.</p>
      <textarea class="cookie-input" rows="4" placeholder="SID=…; HSID=…; SSID=…; APISID=…; SAPISID=…; …"></textarea>
      <button class="btn btn-blue cookie-save">Mit Cookies anmelden</button>
    </details>
  </div>`);
  const showStep = (name) => {
    body.querySelectorAll('.login-step').forEach((s) => (s.hidden = !s.classList.contains(name)));
  };
  const showCode = (a) => {
    showStep('login-code');
    body.querySelector('.login-code-text').textContent = a.code;
    const link = body.querySelector('.login-url');
    link.href = a.url || 'https://www.google.com/device';
    link.textContent = (a.url || 'https://www.google.com/device').replace(/^https?:\/\/(www\.)?/, '');
  };
  const startPoll = () => {
    clearInterval(authPoll);
    authPoll = setInterval(async () => {
      try {
        const a = await api('/api/auth/status');
        if (a.status === 'signed_in') {
          clearInterval(authPoll);
          setAuth(a);
          closeOverlay();
          toast('Angemeldet' + (a.account?.name ? ` als ${a.account.name}` : ''));
          // Name und Profilbild lädt der Server erst nach der Anmeldung → nachfragen, bis sie da sind.
          if (!a.account?.photo) waitForAccount();
        } else if (a.status === 'error') {
          clearInterval(authPoll);
          showStep('login-error');
          body.querySelector('.error-text').textContent = a.error || 'Anmeldung fehlgeschlagen.';
        }
      } catch {}
    }, 2500);
  };
  const start = async () => {
    const btn = body.querySelector('.btn-google');
    btn.disabled = true;
    btn.classList.add('loading');
    try {
      const a = await api('/api/auth/oauth', { method: 'POST' });
      showCode(a);
      startPoll();
    } catch (e) {
      showStep('login-error');
      body.querySelector('.error-text').textContent = `Anmeldung konnte nicht gestartet werden: ${e.message}`;
    } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
    }
  };
  // In der Android-App: echte Google-Anmeldeseite direkt in der App (der Code-Login wird von
  // Google oft mit „Zugriff verweigert“ abgelehnt). Der Code-Login bleibt als Alternative.
  const inApp = typeof window.VLAndroid?.startGoogleLogin === 'function';
  if (inApp) {
    body.querySelector('.btn-google').onclick = () => window.VLAndroid.startGoogleLogin();
    body.querySelector('.login-device').hidden = false;
    body.querySelector('.device-start').onclick = start;
    window.vlOnLogin = async () => {
      closeOverlay();
      const a = await refreshAuth();
      toast('Angemeldet' + (a.account?.name ? ` als ${a.account.name}` : ''));
      if (!a.account?.photo) waitForAccount();
    };
  } else {
    body.querySelector('.btn-google').onclick = start;
  }
  body.querySelector('.login-retry').onclick = () => {
    showStep('login-start');
    if (inApp) window.VLAndroid.startGoogleLogin();
    else start();
  };
  body.querySelector('.login-copy').onclick = () => {
    navigator.clipboard?.writeText(body.querySelector('.login-code-text').textContent).then(() => toast('Code kopiert'));
  };
  body.querySelector('.cookie-save').onclick = async () => {
    try {
      const a = await api('/api/auth/cookie', { method: 'POST', body: { cookie: body.querySelector('.cookie-input').value } });
      setAuth(a);
      closeOverlay();
      toast('Mit Cookies angemeldet');
    } catch (e) {
      toast(e.message);
    }
  };
  if (state.auth.status === 'pending' && state.auth.code) {
    showCode(state.auth);
    startPoll();
  }
  openDialog({
    title: 'Anmelden',
    body,
    className: 'login-dialog',
    onClose: () => {
      clearInterval(authPoll);
      if (state.auth.status !== 'signed_in') api('/api/auth/cancel', { method: 'POST' }).catch(() => {});
    }
  });
}

// ---- Miniplayer --------------------------------------------------------------------------
export const mini = {
  active: false,
  info: null,
  show(info) {
    const box = $('#miniplayer');
    box.hidden = false;
    box.appendChild(player.root);
    player.setMode('mini');
    this.active = true;
    this.info = info;
    document.body.classList.add('has-mini');
    player.setHooks({
      ...player.hooks,
      onClose: () => this.close(),
      onExpand: () => this.expand()
    });
  },
  expand() {
    if (!this.info) return;
    go(this.info.url);
  },
  close() {
    player.stop();
    this.hide();
  },
  hide() {
    const box = $('#miniplayer');
    box.hidden = true;
    $('#player-host').appendChild(player.root);
    player.setMode('full');
    this.active = false;
    this.info = null;
    document.body.classList.remove('has-mini');
  }
};

// ---- Hinweis beim ersten Start ----------------------------------------------------------
function showFirstRunNotice() {
  if (localStorage.getItem('vl:noticeAccepted') === '1') return;
  openDialog({
    title: 'Willkommen bei Video Launcher',
    body: html`<div class="notice">
      <p>Video Launcher ist ein <b>unabhängiges Open-Source-Projekt</b>. Es ist nicht mit YouTube oder Google verbunden und wird von ihnen weder unterstützt noch geprüft.</p>
      <p>Die App läuft nur auf deinem Gerät: Inhalte werden direkt von den öffentlichen Servern abgerufen. Es gibt keinen zentralen Server, und die App speichert oder verbreitet keine Videos anderer.</p>
      <p>Bitte beachte die Rechte der Urheber und nutze die App nur privat und auf eigene Verantwortung.</p>
    </div>`,
    actions: [{ label: 'Verstanden', primary: true, run: () => localStorage.setItem('vl:noticeAccepted', '1') }],
    className: 'notice-dialog'
  });
}

// ---- Start ----------------------------------------------------------------------------------
async function boot() {
  buildMasthead();
  buildGuide();
  $('#player-host').appendChild(player.root);
  if (localStorage.getItem('vl:guideCollapsed') === '1') document.body.classList.add('guide-collapsed');

  on('navigate', ({ path, name }) => {
    markActiveNav(path, name);
    document.body.classList.remove('guide-open', 'mobile-search');
    $('#guide-scrim').hidden = true;
    closeOverlay();
    const q = new URLSearchParams(location.search).get('search_query');
    if (name === 'search' && q != null) $('#search-input').value = q;
    else if (name !== 'search') $('#search-input').value = '';
    $('#search-clear').classList.toggle('visible', !!$('#search-input').value);
  });
  on('auth', () => {
    renderAccountButton();
    loadGuideSubs();
    clearKeepAlive();
    if (document.body.dataset.page && document.body.dataset.page !== 'watch' && document.body.dataset.page !== 'shorts') render(false);
  });
  on('player:mini', () => {
    if (document.body.dataset.page === 'watch') go('/');
  });

  // Schon beim Berühren eines Videos Infos und Streams laden – spart beim Öffnen Zeit.
  document.addEventListener('pointerdown', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const watch = href.match(/^\/watch\?v=([\w-]{11})(?:&|$)/);
    const short = href.match(/^\/shorts\/([\w-]{11})/);
    if (watch) {
      if (!href.includes('list=')) prefetch(`/api/video/${watch[1]}`);
      prefetch(`/api/streams/${watch[1]}`);
    } else if (short) {
      prefetch(`/api/streams/${short[1]}`);
    }
  }, { passive: true, capture: true });

  // Globale Tastenkürzel: "/" fokussiert die Suche.
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = t.closest?.('input, textarea, select, [contenteditable="true"]');
    if (e.key === '/' && !typing) {
      e.preventDefault();
      if (isMobile()) openMobileSearch(true);
      else $('#search-input').focus();
      return;
    }
    if (typing) return;
    if (mini.active || document.body.dataset.page === 'watch') {
      if (player.meta && player.handleKey(e)) e.preventDefault();
    }
  });

  window.addEventListener('resize', debounce(renderAccountButton, 200));

  try {
    await loadStatus();
  } catch (e) {
    toast(e.message);
  }
  renderAccountButton();
  setInterval(() => signedIn() && refreshNotifCount(), 5 * 60 * 1000);
  startRouter();
  // Kontodaten (Name, Profilbild) kommen oft erst ein paar Sekunden nach dem Start.
  if (signedIn() && !state.auth.account?.photo) waitForAccount();
  // Shorts im Hintergrund vorladen (Server lädt Infos + Streams, hier die Vorschaubilder).
  setTimeout(warmShorts, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    warmShorts();
    refreshAuth();
  });
  // Erst nach dem ersten Rendern zeigen, sonst schließt die Navigation den Dialog sofort.
  showFirstRunNotice();
}

boot();
