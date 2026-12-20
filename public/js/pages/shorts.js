// Shorts: vertikal wischen, Endlos-Feed, Autoplay in Schleife.
import { api, el, html, raw, qs, compact, reportPlaying } from '../util.js';
import { icon } from '../icons.js';
import { avatar, subscribeButton, toast, shareDialog, openMenu, saveDialog, downloadDialog, closeOverlay, isMobile } from '../components.js';
import { mini } from '../app.js';
import { go } from '../router.js';
import { mountComments } from './comments.js';
import { PLAYER_CONFIG } from '../player.js';

export default async function shorts({ node, params, signal }) {
  if (mini.active) mini.close();
  node.innerHTML = html`<div class="shorts-page">
    <div class="shorts-scroller" tabindex="0"></div>
    <div class="shorts-nav">
      <button class="icon-btn round btn-tonal shorts-up" aria-label="Vorheriges Short">${raw(icon('up'))}</button>
      <button class="icon-btn round btn-tonal shorts-down" aria-label="Nächstes Short">${raw(icon('down'))}</button>
    </div>
  </div>`.toString();
  const scroller = node.querySelector('.shorts-scroller');
  const video = el('<video class="short-video" playsinline loop autoplay preload="auto"></video>');
  video.muted = localStorage.getItem('vl:shortsMuted') === '1';
  const paintMute = () => scroller.querySelectorAll('.short-mute').forEach((b) => (b.innerHTML = icon(video.muted ? 'volumeOff' : 'volume')));
  // Sofort abspielen. Blockiert der Browser Autoplay mit Ton, stumm starten (wie YouTube).
  const playNow = () =>
    video.play().catch((e) => {
      if (e?.name !== 'NotAllowedError') return;
      video.muted = true;
      paintMute();
      video.play().catch(() => {});
    });
  let shakaPlayer = null;
  let ids = [];
  let cont = null;
  let active = -1;
  let loading = false;
  let loadToken = 0;
  const metaCache = new Map();

  // ---- Feed laden ----------------------------------------------------------------
  async function fetchMore() {
    if (loading) return;
    loading = true;
    try {
      let data;
      if (cont) data = await api('/api/shorts' + qs({ cont, seed: engaged.shift() }), { signal });
      else data = await api('/api/shorts' + qs({ seed: params.id }), { signal });
      cont = data.cont;
      const fresh = data.ids.filter((id) => !ids.includes(id));
      for (const id of fresh) addSlide(id);
    } finally {
      loading = false;
    }
  }

  function addSlide(id) {
    ids.push(id);
    const slide = el(html`<section class="short-slide" data-id="${id}" data-index="${ids.length - 1}">
      <div class="short-frame">
        <img class="short-poster" src="https://i.ytimg.com/vi/${id}/oar2.jpg" data-fallback="https://i.ytimg.com/vi/${id}/hq2.jpg" alt="" loading="lazy">
        <div class="short-video-slot"></div>
        <div class="short-top">
          <button class="short-round short-playpause" aria-label="Wiedergabe">${raw(icon('pause'))}</button>
          <button class="short-round short-mute" aria-label="Ton">${raw(icon(video.muted ? 'volumeOff' : 'volume'))}</button>
          <span class="short-top-spacer"></span>
          <button class="short-round short-search" aria-label="Suchen">${raw(icon('search'))}</button>
        </div>
        <div class="short-paused-icon">${raw(icon('play'))}</div>
        <div class="short-bottom">
          <div class="short-channel"></div>
          <div class="short-caption"></div>
        </div>
        <div class="short-progress"><div></div></div>
      </div>
      <div class="short-actions">
        <button class="short-act like" aria-label="Mag ich"><span class="sa-icon">${raw(icon('likeFilled'))}</span><span class="like-count">Mag ich</span></button>
        <button class="short-act dislike" aria-label="Mag ich nicht"><span class="sa-icon">${raw(icon('dislikeFilled'))}</span><span>Mag ich nicht</span></button>
        <button class="short-act comments" aria-label="Kommentare"><span class="sa-icon">${raw(icon('commentFilled'))}</span><span class="comment-count">Kommentare</span></button>
        <button class="short-act share" aria-label="Teilen"><span class="sa-icon">${raw(icon('shareFilled'))}</span><span>Teilen</span></button>
        <button class="short-act more" aria-label="Mehr"><span class="sa-icon">${raw(icon('moreH'))}</span></button>
        <a class="short-act ch-thumb" aria-label="Kanal"></a>
      </div>
    </section>`);
    scroller.appendChild(slide);
    io.observe(slide);
    bindSlide(slide, id);
  }

  async function loadMeta(id) {
    if (metaCache.has(id)) return metaCache.get(id);
    const p = api(`/api/short/${id}`, { signal }).catch(() => null);
    metaCache.set(id, p);
    return p;
  }

  async function fillSlide(slide, id) {
    if (slide.dataset.filled) return;
    slide.dataset.filled = '1';
    const m = await loadMeta(id);
    if (!m) return;
    slide._meta = m;
    slide.querySelector('.short-caption').textContent = m.title;
    const ch = slide.querySelector('.short-channel');
    ch.innerHTML = '';
    ch.appendChild(el(html`<a href="/channel/${m.channel.id}" class="sc-link">${avatar(m.channel.avatar, 32, m.channel.name)}<span>@${m.channel.name.replace(/^@/, '')}</span></a>`));
    if (m.channel.id) ch.appendChild(subscribeButton({ id: m.channel.id, name: m.channel.name, avatar: m.channel.avatar }, m.subscribed));
    slide.querySelector('.like-count').textContent = m.likes != null ? compact(m.likes) : 'Mag ich';
    if (m.comments) slide.querySelector('.comment-count').textContent = m.comments;
    slide.querySelector('.like').classList.toggle('on', !!m.liked);
    slide.querySelector('.dislike').classList.toggle('on', !!m.disliked);
    slide._paintRating?.();
    const thumb = slide.querySelector('.ch-thumb');
    thumb.href = `/channel/${m.channel.id}`;
    thumb.innerHTML = String(avatar(m.channel.avatar, 40, m.channel.name));
  }

  function bindSlide(slide, id) {
    const frame = slide.querySelector('.short-frame');
    frame.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) return;
      if (Number(slide.dataset.index) !== active) return;
      if (video.paused) playNow();
      else video.pause();
    });
    slide.querySelector('.short-search').onclick = () => {
      document.body.classList.add('mobile-search');
      document.getElementById('search-input').focus();
    };
    slide.querySelector('.short-playpause').onclick = () => (video.paused ? playNow() : video.pause());
    slide.querySelector('.short-mute').onclick = () => {
      video.muted = !video.muted;
      localStorage.setItem('vl:shortsMuted', video.muted ? '1' : '0');
      paintMute();
    };
    const likeBtn = slide.querySelector('.like');
    const dislikeBtn = slide.querySelector('.dislike');
    // Aktiv = gefülltes Symbol (wie in der App).
    // Wie in der App: Symbole immer gefüllt, aktiv mit hellem Kreis und kurzem "Pop".
    const paintRating = () => {
      for (const b of [likeBtn, dislikeBtn]) {
        b.classList.remove('pop');
        if (b.classList.contains('on')) {
          void b.offsetWidth;
          b.classList.add('pop');
        }
      }
    };
    slide._paintRating = paintRating;
    const rate = async (r) => {
      const m = slide._meta || { title: '' };
      const v = { id, title: m.title, thumbnail: `https://i.ytimg.com/vi/${id}/oar2.jpg`, channel: m.channel, short: true };
      const prevLike = likeBtn.classList.contains('on');
      const prevDis = dislikeBtn.classList.contains('on');
      likeBtn.classList.toggle('on', r === 'like');
      dislikeBtn.classList.toggle('on', r === 'dislike');
      paintRating();
      try {
        await api('/api/rate', { method: 'POST', body: { id, rating: r, video: v } });
        if (m.likes != null) {
          const delta = (r === 'like' ? 1 : 0) - (prevLike ? 1 : 0);
          m.likes += delta;
          slide.querySelector('.like-count').textContent = compact(m.likes);
        }
      } catch (e) {
        likeBtn.classList.toggle('on', prevLike);
        dislikeBtn.classList.toggle('on', prevDis);
        paintRating();
        toast(e.message);
      }
    };
    likeBtn.onclick = () => {
      if (!likeBtn.classList.contains('on')) markEngaged(id);
      rate(likeBtn.classList.contains('on') ? 'none' : 'like');
    };
    dislikeBtn.onclick = () => rate(dislikeBtn.classList.contains('on') ? 'none' : 'dislike');
    slide.querySelector('.comments').onclick = () => openComments(id, slide._meta?.comments || '');
    slide.querySelector('.share').onclick = () => {
      const m = slide._meta || {};
      if (navigator.share) navigator.share({ title: m.title, url: `https://youtube.com/shorts/${id}` }).catch(() => {});
      else shareDialog({ id, title: m.title });
    };
    slide.querySelector('.more').onclick = (e) => {
      const m = slide._meta || {};
      const v = { id, title: m.title, thumbnail: `https://i.ytimg.com/vi/${id}/oar2.jpg`, channel: m.channel, short: true };
      openMenu(e.currentTarget, [
        { icon: 'save', label: 'In Playlist speichern', run: () => saveDialog(v) },
        { icon: 'download', label: 'Herunterladen', run: () => downloadDialog(v) },
        { icon: 'external', label: 'Als normales Video ansehen', run: () => go(`/watch?v=${id}`) }
      ]);
    };
  }

  // ---- Aktives Short ------------------------------------------------------------
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const slide = e.target;
      const idx = Number(slide.dataset.index);
      if (e.isIntersecting) fillSlide(slide, ids[idx]);
      // Beim Wischen per Finger entscheidet endDrag(), welches Short drankommt.
      if (e.isIntersecting && e.intersectionRatio >= 0.6 && idx !== active && !scroller.classList.contains('dragging')) activate(idx);
    }
  }, { root: scroller, threshold: [0, 0.6] });

  // ---- Schneller Start: ein Player für alle Shorts, der nächste wird vorgeladen ----------
  const streamCache = new Map(); // id -> Promise<streams>
  const preloads = new Map(); // id -> Promise<PreloadManager|null>
  const getStreams = (id) => {
    if (!streamCache.has(id)) streamCache.set(id, api(`/api/streams/${id}`, { signal }).catch((e) => (streamCache.delete(id), Promise.reject(e))));
    return streamCache.get(id);
  };
  const SHAKA_CONFIG = {
    ...PLAYER_CONFIG,
    streaming: { ...PLAYER_CONFIG.streaming, bufferingGoal: 12, rebufferingGoal: 0.3, bufferBehind: 10 },
    abr: { ...PLAYER_CONFIG.abr, defaultBandwidthEstimate: 2_500_000 }
  };

  async function ensureShaka() {
    if (shakaPlayer || !window.shaka?.Player?.isBrowserSupported()) return shakaPlayer;
    window.shaka.polyfill.installAll();
    const p = new window.shaka.Player();
    await p.attach(video);
    p.configure(SHAKA_CONFIG);
    // Schwerer Fehler (z. B. YouTube sperrt die Adresse nach ~1 min) → an derselben Stelle neu laden.
    p.addEventListener('error', (ev) => {
      if (ev.detail?.severity === 2) recover();
    });
    shakaPlayer = p;
    return p;
  }

  // ---- Selbstheilung: Shorts sollen nie hängen bleiben ------------------------------
  let recoveries = 0; // pro Short begrenzt, damit es keine Endlosschleife gibt
  let recovering = false;
  async function recover() {
    const idx = active;
    const id = ids[idx];
    if (!id || recovering || recoveries >= 3) return;
    recovering = true;
    recoveries++;
    const at = video.currentTime || 0;
    const token = ++loadToken;
    try {
      // Frische Adressen holen – der Server nimmt dabei einen anderen Abruf-Client.
      const s = await api(`/api/streams/${id}?fresh=1`, { signal });
      streamCache.set(id, Promise.resolve(s));
      if (token !== loadToken) return;
      const p = await ensureShaka().catch(() => null);
      if (p && (s.dash || s.hls)) {
        await p.load(s.dash || s.hls, at, s.dash ? 'application/dash+xml' : 'application/x-mpegurl');
      } else {
        const prog = [...(s.progressive || [])].sort((a, b) => parseInt(b.label) - parseInt(a.label));
        if (!prog[0]) return;
        if (shakaPlayer) await shakaPlayer.unload().catch(() => {});
        video.src = prog[0].url;
        video.addEventListener('loadedmetadata', () => (video.currentTime = at), { once: true });
      }
      if (token === loadToken) playNow();
    } catch {
      /* nächster Versuch beim nächsten Hänger */
    } finally {
      recovering = false;
    }
  }

  // Lädt das Short zu lange nach, erst neu anstoßen, dann neu laden.
  let stallTimer = null;
  const clearStall = () => clearTimeout(stallTimer);
  video.addEventListener('waiting', () => {
    clearStall();
    if (!video.currentTime) return; // Startphase übernimmt activate()
    stallTimer = setTimeout(() => {
      if (video.paused || video.readyState >= 3) return;
      shakaPlayer?.retryStreaming?.();
      stallTimer = setTimeout(() => {
        if (!video.paused && video.readyState < 3) recover();
      }, 6000);
    }, 6000);
  });
  video.addEventListener('playing', clearStall);
  video.addEventListener('pause', clearStall);
  // Fehler bei direkter MP4-Wiedergabe (ohne Shaka; Shaka meldet seine Fehler selbst).
  video.addEventListener('error', () => {
    if (video.error && video.currentSrc && !video.currentSrc.startsWith('blob:')) recover();
  });

  // Lädt Manifest und erste Segmente eines kommenden Shorts, während der aktuelle läuft.
  function preloadShort(id) {
    if (!id || preloads.has(id)) return;
    const promise = getStreams(id)
      .then(async (s) => {
        const p = await ensureShaka();
        if (!p || !s.dash || typeof p.preload !== 'function') return null;
        return p.preload(s.dash, 0, 'application/dash+xml');
      })
      .catch(() => null);
    preloads.set(id, promise);
    // Vorschaubild ebenfalls schon laden.
    const img = new Image();
    img.src = `https://i.ytimg.com/vi/${id}/oar2.jpg`;
  }

  function dropPreloads(keep) {
    for (const [id, pr] of preloads) {
      if (keep.includes(id)) continue;
      preloads.delete(id);
      pr.then((m) => m?.destroy?.()).catch(() => {});
    }
  }

  async function activate(idx) {
    active = idx;
    const id = ids[idx];
    const slide = scroller.children[idx];
    if (!slide) return;
    scroller.querySelectorAll('.short-slide.active').forEach((s) => s.classList.remove('active'));
    slide.classList.add('active', 'loading');
    slide.querySelector('.short-video-slot').appendChild(video);
    history.replaceState(history.state, '', `/shorts/${id}`);
    const token = ++loadToken;
    recoveries = 0;
    clearStall();
    video.pause();
    try {
      const s = await getStreams(id);
      if (token !== loadToken) return;
      await attach(id, s, token);
      if (token !== loadToken) return;
      playNow();
      api('/api/history', { method: 'POST', body: { video: { id, title: slide._meta?.title || '', thumbnail: `https://i.ytimg.com/vi/${id}/oar2.jpg`, channel: slide._meta?.channel || null, short: true } } }).catch(() => {});
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message);
    } finally {
      if (token === loadToken) slide.classList.remove('loading');
    }
    // Die nächsten drei Shorts vorladen (Video + Infos), ältere Vorladungen freigeben.
    const upcoming = [ids[idx + 1], ids[idx + 2], ids[idx + 3]].filter(Boolean);
    dropPreloads(upcoming);
    upcoming.forEach(preloadShort);
    for (const n of [idx + 1, idx + 2, idx + 3, idx + 4]) if (scroller.children[n]) fillSlide(scroller.children[n], ids[n]);
    if (idx >= ids.length - 5) fetchMore().catch(() => {});
  }

  async function attach(id, s, token) {
    // Kein removeAttribute('src') hier: Das nimmt Shaka die MediaSource weg, das nächste
    // Short bleibt dann hängen und muss erst per Play-Taste gestartet werden.
    const p = await ensureShaka().catch(() => null);
    if (p && (s.dash || s.hls)) {
      const pre = preloads.get(id);
      preloads.delete(id);
      const manager = pre ? await pre : null;
      if (token !== loadToken) {
        manager?.destroy?.().catch?.(() => {});
        return;
      }
      const mime = s.dash ? 'application/dash+xml' : 'application/x-mpegurl';
      try {
        if (manager) await p.load(manager);
        else await p.load(s.dash || s.hls, 0, mime);
        return;
      } catch (e) {
        if (token !== loadToken) return;
        // Vorladung abgelaufen o. Ä. → normal laden.
        try {
          await p.load(s.dash || s.hls, 0, mime);
          return;
        } catch {}
      }
    }
    if (shakaPlayer) await shakaPlayer.unload().catch(() => {});
    const prog = [...(s.progressive || [])].sort((a, b) => parseInt(b.label) - parseInt(a.label));
    if (prog[0]) video.src = prog[0].url;
    else throw new Error('Keine abspielbare Quelle gefunden');
  }

  // Lernsignal: Was du likest oder fast ganz schaust, wird Startpunkt für die nächsten Shorts.
  const engaged = [];
  const markEngaged = (id) => {
    if (id && !engaged.includes(id)) engaged.push(id);
  };
  video.addEventListener('timeupdate', () => {
    const slide = scroller.children[active];
    if (slide && !slide.dataset.engaged && video.duration && video.currentTime / video.duration > 0.85) {
      slide.dataset.engaged = '1';
      markEngaged(ids[active]);
    }
  });

  video.addEventListener('timeupdate', () => {
    const slide = scroller.children[active];
    const bar = slide?.querySelector('.short-progress div');
    if (bar && video.duration) bar.style.width = `${(video.currentTime / video.duration) * 100}%`;
  });
  const syncPause = () => {
    reportPlaying(!video.paused);
    const slide = scroller.children[active];
    if (!slide) return;
    slide.classList.toggle('paused', video.paused);
    slide.querySelector('.short-playpause').innerHTML = icon(video.paused ? 'play' : 'pause');
  };
  video.addEventListener('play', syncPause);
  video.addEventListener('pause', syncPause);

  // Fortschrittsleiste: tippen zum Springen
  scroller.addEventListener('click', (e) => {
    const bar = e.target.closest('.short-progress');
    if (!bar || !video.duration) return;
    const r = bar.getBoundingClientRect();
    video.currentTime = ((e.clientX - r.left) / r.width) * video.duration;
  });

  // ---- Kommentare -------------------------------------------------------------------
  function openComments(id, count) {
    const layer = el(`<div class="dialog-layer shorts-comments-layer"><div class="dialog sheet-dialog"><div class="dialog-body"></div></div></div>`);
    document.getElementById('overlay-root').appendChild(layer);
    const ctl = new AbortController();
    const close = () => {
      ctl.abort();
      layer.remove();
    };
    layer.addEventListener('click', (e) => {
      if (e.target === layer) close();
    });
    const root = mountComments(layer.querySelector('.dialog-body'), { id }, { signal: ctl.signal, countHint: count });
    root.classList.add('open', 'in-sheet');
    root.querySelector('.comments-close').onclick = close;
  }

  // ---- Steuerung ------------------------------------------------------------------
  // Eigenes, schnelles Einrasten (wie in der YouTube-App) statt der trägen Browser-Animation.
  const SNAP_MS = 200;
  let anim = 0;
  const topOf = (i) => (scroller.children[i]?.offsetTop ?? 0) - (scroller.children[0]?.offsetTop ?? 0);
  const animateTo = (target, ms = SNAP_MS) => {
    cancelAnimationFrame(anim);
    const from = scroller.scrollTop;
    const dist = target - from;
    if (Math.abs(dist) < 1) {
      scroller.classList.remove('dragging');
      return;
    }
    scroller.classList.add('dragging'); // Snap aus, solange wir selbst scrollen
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      scroller.scrollTop = from + dist * (1 - Math.pow(1 - k, 3)); // easeOutCubic
      if (k < 1) anim = requestAnimationFrame(step);
      else scroller.classList.remove('dragging');
    };
    anim = requestAnimationFrame(step);
  };
  const scrollToIdx = (i) => {
    if (!scroller.children[i]) return;
    // Nächstes Short sofort starten, nicht erst wenn es zu 60 % sichtbar ist.
    if (i !== active) activate(i);
    animateTo(topOf(i));
  };

  // Wischen per Finger: folgt dem Finger, beim Loslassen kurzer, schneller Sprung.
  let drag = null;
  scroller.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    cancelAnimationFrame(anim);
    const y = e.touches[0].clientY;
    drag = { idx: active, y, x: e.touches[0].clientX, top: scroller.scrollTop, moved: false, lastY: y, lastT: performance.now(), v: 0 };
  }, { passive: true });
  scroller.addEventListener('touchmove', (e) => {
    if (!drag) return;
    const y = e.touches[0].clientY;
    const dy = y - drag.y;
    if (!drag.moved) {
      if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(e.touches[0].clientX - drag.x)) return;
      drag.moved = true;
      scroller.classList.add('dragging');
    }
    e.preventDefault();
    const now = performance.now();
    drag.v = (y - drag.lastY) / Math.max(1, now - drag.lastT);
    drag.lastY = y;
    drag.lastT = now;
    scroller.scrollTop = drag.top - dy;
  }, { passive: false });
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) {
      // Getippt, während die Animation lief → sauber zu Ende einrasten.
      if (scroller.classList.contains('dragging')) animateTo(topOf(Math.max(0, active)));
      return;
    }
    const dy = d.lastY - d.y;
    const h = scroller.clientHeight || 1;
    const base = Math.max(0, d.idx);
    let target = base;
    // Kurzer schneller Wisch oder mehr als ein Fünftel der Höhe → nächstes/vorheriges Short.
    if (dy < -h * 0.2 || d.v < -0.35) target = base + 1;
    else if (dy > h * 0.2 || d.v > 0.35) target = base - 1;
    target = Math.max(0, Math.min(scroller.children.length - 1, target));
    scrollToIdx(target);
  };
  scroller.addEventListener('touchend', endDrag);
  scroller.addEventListener('touchcancel', endDrag);
  node.querySelector('.shorts-up').onclick = () => scrollToIdx(Math.max(0, active - 1));
  node.querySelector('.shorts-down').onclick = () => scrollToIdx(active + 1);
  const onKey = (e) => {
    if (e.target.closest('input, textarea') || document.querySelector('.shorts-comments-layer, .dialog-layer')) return;
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      scrollToIdx(active + 1);
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      scrollToIdx(Math.max(0, active - 1));
    } else if (e.key === ' ') {
      e.preventDefault();
      video.paused ? playNow() : video.pause();
    } else if (e.key === 'm') {
      scroller.children[active]?.querySelector('.short-mute').click();
    }
  };
  document.addEventListener('keydown', onKey);
  // App im Hintergrund → pausieren; beim Zurückkommen automatisch weiterspielen.
  let pausedByHide = false;
  const onVis = () => {
    if (document.hidden) {
      pausedByHide = !video.paused;
      video.pause();
    } else if (pausedByHide) {
      pausedByHide = false;
      playNow();
    }
  };
  document.addEventListener('visibilitychange', onVis);

  // Start
  if (params.id) addSlide(params.id);
  await fetchMore();
  if (!ids.length) {
    node.querySelector('.shorts-page').appendChild(el('<div class="empty-state"><h2>Keine Shorts gefunden</h2></div>'));
  }
  if (isMobile()) scroller.focus({ preventScroll: true });

  return () => {
    loadToken++;
    io.disconnect();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVis);
    closeOverlay();
    document.querySelectorAll('.shorts-comments-layer').forEach((l) => l.remove());
    video.pause();
    reportPlaying(false);
    shakaPlayer?.destroy().catch(() => {});
    video.removeAttribute('src');
    video.load();
  };
}
