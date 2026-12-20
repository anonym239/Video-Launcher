// Verwaltet die InnerTube-Sitzung (youtubei.js) inklusive Google-Anmeldung.
// Alles läuft lokal: kein API-Key, keine Drittserver.
import './polyfills.js';
import path from 'node:path';
import { Innertube, UniversalCache } from 'youtubei.js';
import { DATA_DIR, auth, store } from './store.js';
import { installEvaluator } from './jsruntime.js';

installEvaluator();

let current = null; // Promise<Innertube>
let pending = null; // laufender Geräte-Login
let retryAt = 0; // Anmeldung vorübergehend gescheitert (z. B. kein Netz) → später erneut
const listeners = new Set();

const saved = auth.data || {};
const hasLogin = (cfg) => (cfg.method === 'oauth' && !!cfg.tokens) || (cfg.method === 'cookie' && !!cfg.cookie);

// Gespeicherte Anmeldung sofort übernehmen: Die App zeigt Konto und Profilbild direkt
// beim Start, auch bevor (oder ohne dass) Google erreichbar ist.
export const authState = {
  status: hasLogin(saved) ? 'signed_in' : 'signed_out', // signed_out | pending | signed_in | error
  method: hasLogin(saved) ? saved.method : null, // oauth | cookie
  code: null,
  url: null,
  expires: 0,
  error: null,
  account: hasLogin(saved) ? saved.account || null : null
};

function notify() {
  for (const fn of listeners) fn(authState);
}

export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function baseOptions() {
  const s = store.settings;
  return {
    lang: s.lang || 'de',
    location: s.region || 'DE',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || process.env.TZ || 'UTC',
    enable_safety_mode: !!s.restricted,
    retrieve_player: true,
    generate_session_locally: false,
    cache: new UniversalCache(true, path.join(DATA_DIR, 'cache'))
  };
}

// Speichert die Tokens samt Client-ID. Das Refresh-Token läuft nicht ab, solange die App
// ab und zu genutzt wird – so bleibt man auch nach Jahren angemeldet.
function persistTokens(inst, { keepAccount = true } = {}) {
  const o = inst.session.oauth;
  if (!o?.oauth2_tokens?.refresh_token) return;
  const prev = auth.data || {};
  auth.data = {
    method: 'oauth',
    tokens: { ...o.oauth2_tokens, client: o.oauth2_tokens.client || o.client_id || prev.tokens?.client },
    ...(keepAccount && prev.account ? { account: prev.account } : {})
  };
  auth.flush();
}

// Nur wenn Google die Anmeldung wirklich ablehnt (Token widerrufen/ungültig), abmelden.
// Netzwerkfehler, Zeitüberschreitungen oder Störungen bei Google dürfen das nie auslösen.
export function isAuthRejected(e) {
  const msg = String(e?.message || '');
  const info = e?.info || {};
  if (/invalid_grant|invalid_client|unauthorized_client/.test(JSON.stringify(info))) return true;
  return /Invalid tokens provided|Failed to refresh access token: (400|401)\b/.test(msg);
}

function dropLogin(reason) {
  console.warn('[auth] Anmeldung von Google abgelehnt, abgemeldet:', reason);
  auth.data = {};
  auth.flush();
  authState.status = 'signed_out';
  authState.method = null;
  authState.account = null;
}

async function create() {
  const cfg = auth.data || {};
  const opts = baseOptions();
  if (cfg.method === 'cookie' && cfg.cookie) opts.cookie = cfg.cookie;
  const inst = await Innertube.create(opts);
  retryAt = 0;

  if (cfg.method === 'oauth' && cfg.tokens) {
    inst.session.on('update-credentials', () => persistTokens(inst));
    try {
      await inst.session.signIn(cfg.tokens);
      persistTokens(inst);
      authState.status = 'signed_in';
      authState.method = 'oauth';
    } catch (e) {
      if (isAuthRejected(e)) {
        dropLogin(e.message);
      } else {
        // Vorübergehender Fehler: Tokens behalten, angemeldet bleiben, gleich erneut versuchen.
        console.warn('[auth] Anmeldung gerade nicht möglich, neuer Versuch in 20 s:', e.message);
        authState.status = 'signed_in';
        authState.method = 'oauth';
        retryAt = Date.now() + 20000;
        notify();
        return inst;
      }
    }
  } else if (cfg.method === 'cookie' && cfg.cookie) {
    authState.status = 'signed_in';
    authState.method = 'cookie';
  } else {
    authState.status = 'signed_out';
    authState.method = null;
  }
  if (authState.status === 'signed_in') {
    authState.account = cfg.account || null;
    loadAccount(inst);
  } else authState.account = null;
  notify();
  return inst;
}

// Wird bei API-Fehlern aufgerufen: Hat Google die Anmeldung im laufenden Betrieb
// widerrufen, sauber abmelden statt bei jeder Anfrage erneut zu scheitern.
export function handleAuthError(e) {
  if (authState.status !== 'signed_in' || authState.method !== 'oauth' || !isAuthRejected(e)) return false;
  dropLogin(e.message);
  notify();
  resetYT();
  return true;
}

// Sucht im rohen InnerTube-JSON nach Kontodaten (Name, Bild, Handle, Kanal).
// Die Antworten unterscheiden sich je nach Client (WEB/TV), deshalb generisch.
export function extractAccount(root) {
  const found = [];
  let channelId = '';
  const text = (t) => (t ? t.simpleText || (t.runs || []).map((r) => r.text).join('') || t.content || '' : '');
  const seen = new WeakSet();
  const walk = (n) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.accountName && (n.accountPhoto || n.channelHandle)) {
      found.push({
        name: text(n.accountName),
        handle: text(n.channelHandle) || text(n.accountByline),
        photo: (n.accountPhoto?.thumbnails || []).slice(-1)[0]?.url || '',
        selected: n.isSelected !== false,
        channelId: n.serviceEndpoint?.selectActiveIdentityEndpoint?.supportedTokens?.find?.((t) => t.pageIdToken)?.pageIdToken?.pageId || ''
      });
    }
    const bid = n.browseEndpoint?.browseId;
    if (!channelId && typeof bid === 'string' && /^UC[\w-]{22}$/.test(bid)) channelId = bid;
    for (const v of Object.values(n)) walk(v);
  };
  walk(root);
  const acc = found.find((a) => a.selected && a.name) || found.find((a) => a.name);
  if (!acc) return null;
  let photo = acc.photo;
  if (photo.startsWith('//')) photo = 'https:' + photo;
  // Größeres Profilbild anfordern (=s88 → =s176).
  photo = photo.replace(/=s\d+(-[^/]*)?$/, '=s176$1');
  return { name: acc.name, handle: acc.handle, photo, channelId: channelId || '' };
}

// Bestes Profilbild aus einer youtubei.js-Thumbnail-Liste.
function bestPhoto(list) {
  const arr = Array.isArray(list) ? [...list] : [];
  arr.sort((a, b) => (b.width || 0) - (a.width || 0));
  let url = arr[0]?.url || '';
  if (url.startsWith('//')) url = 'https:' + url;
  return url;
}

let accountRetry = null;
async function loadAccount(inst, attempt = 0) {
  clearTimeout(accountRetry);
  const sources = [
    () => inst.actions.execute('/account/account_menu', { client: 'WEB', parse: false }),
    () => inst.actions.execute('/account/accounts_list', { client: 'TV', parse: false }),
    () => inst.actions.execute('/account/accounts_list', { client: 'WEB', parse: false, requestType: 'ACCOUNTS_LIST_REQUEST_TYPE_CHANNEL_SWITCHER', callCircumstance: 'SWITCHING_USERS_FULL' })
  ];
  let account = null;
  for (const src of sources) {
    try {
      const res = await src();
      account = extractAccount(res?.data ?? res);
      if (account) break;
    } catch (e) {
      console.warn('[auth] Kontoinfo-Quelle fehlgeschlagen:', e.message);
    }
  }
  // Kanal-ID fehlt? Über das Hauptmenü des Kontos nachschlagen.
  if (account && !account.channelId) {
    try {
      const res = await inst.actions.execute('/browse', { browseId: 'SPaccount_overview', client: 'WEB', parse: false });
      account.channelId = extractAccount(res?.data)?.channelId || '';
    } catch {}
  }
  // Kein Profilbild in der Kontoantwort (kommt bei der TV-Anmeldung vor)? Dann das Bild des eigenen Kanals nehmen.
  if (account && !account.photo && account.channelId) {
    try {
      const ch = await inst.getChannel(account.channelId);
      account.photo = bestPhoto(ch.metadata?.avatar) || bestPhoto(ch.header?.author?.thumbnails) || bestPhoto(ch.header?.content?.image?.avatar?.image) || '';
    } catch {}
  }
  if (current && (await current.catch(() => null)) !== inst) return; // inzwischen neu angemeldet
  if (authState.status !== 'signed_in') return;
  if (account) {
    authState.account = account;
    // Für den nächsten App-Start merken → Profilbild ist sofort da.
    if (hasLogin(auth.data || {})) {
      auth.data = { ...auth.data, account };
      auth.flush();
    }
  } else if (!authState.account) {
    authState.account = { name: 'Google-Konto', handle: '', photo: '', channelId: '' };
  }
  notify();
  // Unvollständig (z. B. kurz kein Netz)? Später noch einmal versuchen.
  if ((!account || !account.photo) && attempt < 4) {
    accountRetry = setTimeout(() => loadAccount(inst, attempt + 1), 30000 * (attempt + 1));
    accountRetry.unref?.();
  }
}


export function getYT() {
  // Anmeldung war vorübergehend nicht möglich → Sitzung jetzt neu aufbauen.
  if (current && retryAt && Date.now() > retryAt) {
    retryAt = 0;
    current = null;
  }
  if (!current) {
    current = create().catch((e) => {
      current = null;
      throw e;
    });
  }
  return current;
}

// Nach Änderungen an Sprache/Region/Login die Sitzung neu aufbauen.
export function resetYT() {
  current = null;
  anon = null;
  return getYT();
}

// Sitzung ohne Anmeldung für den Videoabruf: Mit Cookies lehnt YouTube manche Abruf-Clients
// (Android/iOS/TV) ab. Videos selbst brauchen keine Anmeldung.
let anon = null;
export function getAnonYT() {
  if (authState.method !== 'cookie') return getYT();
  if (!anon) {
    anon = Innertube.create(baseOptions()).catch((e) => {
      anon = null;
      throw e;
    });
  }
  return anon;
}

export const isSignedIn = () => authState.status === 'signed_in';

// ---- Anmeldung über Google (Geräte-Code auf google.com/device) -------------
export async function startOAuth() {
  cancelOAuth();
  const inst = await Innertube.create({ ...baseOptions() });
  const token = {};
  pending = token;

  return new Promise((resolve, reject) => {
    inst.session.on('auth-pending', (data) => {
      if (pending !== token) return;
      authState.status = 'pending';
      authState.method = 'oauth';
      authState.code = data.user_code;
      authState.url = data.verification_url || 'https://www.google.com/device';
      authState.expires = Date.now() + (data.expires_in || 1800) * 1000;
      authState.error = null;
      notify();
      resolve({ code: authState.code, url: authState.url, expires: authState.expires });
    });
    inst.session.on('auth', () => {
      if (pending !== token) return;
      pending = null;
      persistTokens(inst, { keepAccount: false });
      authState.code = null;
      authState.url = null;
      authState.account = null; // Konto des neuen Logins wird gleich geladen
      retryAt = 0;
      current = Promise.resolve(inst);
      authState.status = 'signed_in';
      authState.method = 'oauth';
      notify();
      loadAccount(inst);
    });
    inst.session.on('update-credentials', () => {
      if (pending === null) persistTokens(inst);
    });
    inst.session.on('auth-error', (err) => {
      if (pending !== token) return;
      pending = null;
      authState.status = 'error';
      authState.error = err?.message || 'Anmeldung fehlgeschlagen';
      authState.code = null;
      notify();
      reject(err);
    });
    // Nicht auf das Ende warten: signIn() löst erst nach erfolgreichem Login auf.
    inst.session.oauth.init().catch((e) => {
      if (pending !== token) return;
      pending = null;
      authState.status = 'error';
      authState.error = e?.message || String(e);
      notify();
      reject(e);
    });
  });
}

export function cancelOAuth() {
  pending = null;
  if (authState.status === 'pending' || authState.status === 'error') {
    authState.status = auth.data?.method ? 'signed_in' : 'signed_out';
    authState.code = null;
    authState.url = null;
    authState.error = null;
    notify();
  }
}

// ---- Anmeldung mit Browser-Cookies (Alternative für Fortgeschrittene) -----
// Wird auch von der In-App-Anmeldung (Android) genutzt. refresh = täglicher Abgleich der
// von Google erneuerten Cookies: nur wenn noch per Cookie angemeldet, Konto bleibt erhalten.
export async function cookieLogin(cookie, { refresh = false } = {}) {
  cookie = String(cookie || '').trim().replace(/^cookie:\s*/i, '');
  if (!/(SAPISID|__Secure-3PAPISID)=/.test(cookie)) {
    throw Object.assign(new Error('Die Cookies enthalten kein SAPISID / __Secure-3PAPISID. Bitte den kompletten Cookie-Header von youtube.com einfügen.'), { status: 400 });
  }
  const prev = auth.data || {};
  if (refresh) {
    // Nach dem Abmelden nie automatisch wieder anmelden.
    if (prev.method !== 'cookie') return authState;
    if (prev.cookie === cookie) return authState;
    auth.data = { ...prev, cookie };
  } else {
    auth.data = { method: 'cookie', cookie };
    authState.account = null;
  }
  auth.flush();
  await resetYT();
  return authState;
}

export async function signOut() {
  const cfg = auth.data || {};
  if (cfg.method === 'oauth') {
    try {
      const yt = await getYT();
      await yt.session.signOut();
    } catch {
      /* Widerruf ist optional */
    }
  }
  clearTimeout(accountRetry);
  auth.data = {};
  auth.flush();
  authState.account = null;
  await resetYT();
  return authState;
}
