/* Geometra router — seamless same-origin navigation.
 *
 * Clicking an internal page link no longer reloads the document. The router fetches the target page, swaps
 * <main> and <footer> (plus <title>, body class and the nav's current-page marker) and uses history.pushState.
 * The header, the music toggle and the one <audio> element in music.js stay alive, so music never cuts out.
 *
 * - Page scripts register as window.GeoPages[name] = { init, destroy } (see guestbook.js). destroy() runs before
 *   the content is swapped out, init() after the new content is in.
 * - A script / stylesheet the new page needs is loaded once; if the page references a different cache tag than
 *   the one already loaded (a stale tab after a deploy) the router falls back to a normal navigation.
 * - Any problem (network error, non-2xx answer, unexpected markup) falls back to a normal navigation.
 * - Events: "geo:beforeswap" before and "geo:swap" after the content is replaced.
 */
(function () {
  'use strict';
  if (window.__geoRouter) return;
  window.__geoRouter = true;
  if (!window.fetch || !window.DOMParser || !history.pushState || !window.URL) return;

  var reduce = function () { return matchMedia('(prefers-reduced-motion: reduce)').matches; };
  var SKIP_PREFIX = ['/api/', '/music/', '/assets/'];
  var cache = {};                 // absolute url -> { p: Promise<string>, t: ms }
  var token = 0;                  // latest navigation wins
  var current = key(location.href);

  try { history.scrollRestoration = 'manual'; } catch (e) {}
  if (!history.state) history.replaceState({ geo: 1, y: window.pageYOffset }, '', location.href);

  /* ---------- helpers ---------- */
  function norm(path) {
    path = path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
    return path === '' ? '/' : path;
  }
  function key(href) { var u = new URL(href, location.href); return norm(u.pathname) + u.search; }

  // Is this URL one of the site's pages (html, "/" or extensionless)?
  function isPage(u) {
    if (u.origin !== location.origin) return false;
    var p = u.pathname;
    for (var i = 0; i < SKIP_PREFIX.length; i++) if (p.indexOf(SKIP_PREFIX[i]) === 0) return false;
    if (p === '/api' || p === '/music' || p === '/assets') return false;
    var last = p.split('/').pop();
    return last === '' || /\.html$/.test(last) || last.indexOf('.') === -1;
  }

  function fetchPage(url, fresh) {
    var hit = cache[url];
    if (!fresh && hit && Date.now() - hit.t < 60000) return hit.p;
    var p = fetch(url, { credentials: 'same-origin', headers: { 'Accept': 'text/html' } }).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      if (!r.ok || ct.indexOf('text/html') === -1) throw new Error('bad response ' + r.status);
      return r.text();
    });
    cache[url] = { p: p, t: Date.now() };
    p.catch(function () { delete cache[url]; });
    return p;
  }

  function samePathAs(url) { return key(url) === current; }

  function abs(el, attr, base) {          // make a src/href independent of the URL the page was fetched from
    var v = el.getAttribute(attr);
    if (!v || v.charAt(0) === '#' || /^(mailto:|tel:|data:|javascript:)/i.test(v)) return;
    try {
      var u = new URL(v, base);
      el.setAttribute(attr, u.origin === location.origin ? u.pathname + u.search + u.hash : u.href);
    } catch (e) {}
  }

  function loadAsset(el, kind) {
    return new Promise(function (resolve, reject) {
      var n = document.createElement(kind === 'script' ? 'script' : 'link');
      if (kind === 'script') { n.src = el.src; n.async = false; }
      else { n.rel = 'stylesheet'; n.href = el.href; }
      n.onload = function () { resolve(); };
      n.onerror = function () { reject(new Error('asset ' + (el.src || el.href))); };
      (kind === 'script' ? document.body : document.head).appendChild(n);
    });
  }

  // Compare the new page's scripts / stylesheets with what is already loaded.
  // Returns a list of loaders for the missing ones, or null if the page needs a real navigation.
  function planAssets(doc) {
    var loaded = {}, loadedFull = {}, jobs = [];
    [].forEach.call(document.querySelectorAll('script[src], link[rel~="stylesheet"][href]'), function (n) {
      var u = new URL(n.getAttribute('src') || n.getAttribute('href'), location.href);
      loadedFull[u.href] = 1; (loaded[u.origin + u.pathname] = loaded[u.origin + u.pathname] || []).push(u.search);
    });
    var bad = false;
    [].forEach.call(doc.querySelectorAll('script[src], link[rel~="stylesheet"][href]'), function (n) {
      var isScript = n.tagName === 'SCRIPT';
      var raw = n.getAttribute(isScript ? 'src' : 'href');
      var u = new URL(raw, location.href);
      if (loadedFull[u.href]) return;
      var same = u.origin === location.origin;
      if (same && loaded[u.origin + u.pathname]) { bad = true; return; }   // same file, other cache tag
      var probe = document.createElement(isScript ? 'script' : 'link');
      if (isScript) probe.src = u.href; else probe.href = u.href;
      jobs.push(function () { return loadAsset(probe, isScript ? 'script' : 'css'); });
    });
    return bad ? null : jobs;
  }

  /* ---------- the swap ---------- */
  function swapIn(html, url, nav) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var newMain = doc.querySelector('main'), curMain = document.querySelector('main');
    if (!newMain || !curMain) throw new Error('no <main>');
    var jobs = planAssets(doc);
    if (jobs === null) throw new Error('stale assets');
    var base = new URL(url, location.href).href;

    return Promise.all(jobs.map(function (j) { return j(); })).then(function () {
      if (nav.token !== token) return false;                 // a newer navigation took over
      document.dispatchEvent(new Event('geo:beforeswap'));
      var pages = window.GeoPages || {};
      Object.keys(pages).forEach(function (k) { try { pages[k].destroy && pages[k].destroy(); } catch (e) {} });

      // main + footer
      [newMain, doc.querySelector('footer')].forEach(function (n) {
        if (n) [].forEach.call(n.querySelectorAll('[src], [href]'), function (el) {
          if (el.hasAttribute('src')) abs(el, 'src', base);
          if (el.hasAttribute('href')) abs(el, 'href', base);
        });
      });
      curMain.replaceWith(document.importNode(newMain, true));
      var curFoot = document.querySelector('footer'), newFoot = doc.querySelector('footer');
      if (curFoot && newFoot) curFoot.replaceWith(document.importNode(newFoot, true));

      // header: only the current-page marker (and class) change; the header node itself stays
      var curNav = [].slice.call(document.querySelectorAll('header .nav a'));
      var newNav = [].slice.call(doc.querySelectorAll('header .nav a'));
      curNav.forEach(function (a, i) {
        var on = newNav[i] && newNav[i].hasAttribute('aria-current');
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });

      // title, body class / data-*, description
      document.title = doc.title;
      document.body.className = doc.body.className;
      [].slice.call(document.body.attributes).forEach(function (a) {
        if (/^data-/.test(a.name) && !doc.body.hasAttribute(a.name)) document.body.removeAttribute(a.name);
      });
      [].forEach.call(doc.body.attributes, function (a) { if (/^data-/.test(a.name)) document.body.setAttribute(a.name, a.value); });
      var d1 = document.querySelector('meta[name="description"]'), d2 = doc.querySelector('meta[name="description"]');
      if (d1 && d2) d1.setAttribute('content', d2.getAttribute('content') || '');
      return true;
    });
  }

  function afterSwap(u, nav) {
    current = key(u.href);
    // scripts that were just loaded have started themselves; make sure every page script is initialised
    var pages = window.GeoPages || {};
    Object.keys(pages).forEach(function (k) { try { pages[k].init && pages[k].init(); } catch (e) { try { console.error(e); } catch (x) {} } });
    document.dispatchEvent(new Event('geo:swap'));

    var target = u.hash && document.getElementById(decodeURIComponent(u.hash.slice(1)));
    if (target) target.scrollIntoView();
    else window.scrollTo(0, nav.y || 0);
    var main = document.querySelector('main');
    if (main) { main.setAttribute('tabindex', '-1'); try { main.focus({ preventScroll: true }); } catch (e) {} main.style.outline = 'none'; }
  }

  function go(href, opts) {
    opts = opts || {};
    var u = new URL(href, location.href);
    var nav = { token: ++token, y: opts.y || 0 };
    var fallback = function () { if (opts.push === false) location.reload(); else location.href = u.href; };

    return fetchPage(u.href, opts.push === false).then(function (html) {
      if (nav.token !== token) return;
      if (opts.push !== false) {
        try { history.replaceState({ geo: 1, y: opts.fromY != null ? opts.fromY : window.pageYOffset }, '', location.href); } catch (e) {}
        history.pushState({ geo: 1, y: 0 }, '', u.pathname + u.search + u.hash);
      }
      return swapIn(html, u.href, nav).then(function (ok) { if (ok) afterSwap(u, nav); });
    }).catch(function (err) {
      if (nav.token !== token) return;
      try { console.warn('[router] falling back to a normal navigation:', err && err.message); } catch (e) {}
      fallback();
    });
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    if (a.target && a.target !== '_self') return;
    if (a.hasAttribute('download') || /\bexternal\b/.test(a.getAttribute('rel') || '')) return;
    var u;
    try { u = new URL(a.href, location.href); } catch (err) { return; }
    if (!isPage(u)) return;
    if (samePathAs(u.href)) {
      if (u.hash) return;                                    // in-page anchor: let the browser handle it
      e.preventDefault();                                    // same page again: just go to the top
      window.scrollTo({ top: 0, behavior: reduce() ? 'auto' : 'smooth' });
      return;
    }
    e.preventDefault();
    go(u.href, { fromY: window.pageYOffset });
  });

  window.addEventListener('popstate', function (e) {
    var u = new URL(location.href);
    if (key(u.href) === current) {                           // only the hash (or nothing) changed
      if (e.state && typeof e.state.y === 'number' && !u.hash) window.scrollTo(0, e.state.y);
      return;
    }
    go(u.href, { push: false, y: (e.state && e.state.y) || 0 });
  });

  // warm up: fetch a page when the pointer/finger gets close, and the other nav pages when idle
  function prefetch(a, images) {
    try {
      var u = new URL(a.href, location.href);
      if (!isPage(u) || samePathAs(u.href) || (a.target && a.target !== '_self')) return;
      fetchPage(u.href).then(function (html) {
        if (!images) return;                                 // also warm the browser cache with the page's pictures
        var d = new DOMParser().parseFromString(html, 'text/html');
        [].forEach.call(d.querySelectorAll('main img[src]'), function (im) {
          if (im.getAttribute('loading') === 'lazy') return;
          var s = new URL(im.getAttribute('src'), u.href); if (s.origin === location.origin) new Image().src = s.href;
        });
      }).catch(function () {});
    } catch (e) {}
  }
  ['pointerover', 'touchstart', 'focusin'].forEach(function (t) {
    document.addEventListener(t, function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[href]');
      if (a) prefetch(a, true);
    }, { passive: true });
  });
  (window.requestIdleCallback || function (f) { setTimeout(f, 1500); })(function () {
    [].forEach.call(document.querySelectorAll('header .nav a'), prefetch);
  });

  // keep the scroll position for a reload (we turned off the browser's own restoration)
  window.addEventListener('pagehide', function () {
    try { history.replaceState(Object.assign({}, history.state, { geo: 1, y: window.pageYOffset }), '', location.href); } catch (e) {}
  });
  var nt = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  if (nt && nt.type === 'reload' && history.state && history.state.y && !location.hash) {
    window.addEventListener('load', function () { window.scrollTo(0, history.state.y); });
  }
})();
