/* Geometra guestbook — hand-drawn messages (no typing).
 *
 * API contract: /workspace/blog/guestbook-worker/API.md (Weber).
 * Base URL is window.GUESTBOOK_API, or "/api/guestbook" on the same origin.
 * Production: https://kellro.dpdns.org/api/guestbook
 * Local Worker: http://127.0.0.1:8788/api/guestbook
 *
 * On page load the client GETs /config for the Turnstile site key and limits.
 * If that request fails, it falls back to a localStorage mock so the page
 * still works for local preview before the Worker route is attached.
 */
(function () {
  "use strict";

  var API = window.GUESTBOOK_API || "/api/guestbook";
  var DEFAULT_LIMITS = {
    max_drawing_bytes: 51200,
    max_strokes: 200,
    max_points: 5000,
    rate_limit_per_hour: 5,
    max_entries: 1000,
    list_limit_default: 50,
    list_limit_max: 100
  };
  var DEFAULT_WIDTH = 0.012;
  var MIN_DISTANCE = 0.004;
  var MOCK_KEY = "geometra-guestbook-v1";
  var ERROR_TEXT = {
    invalid_drawing: "That drawing didn't go through. Try one more time?",
    too_many_strokes: "That's a lot of strokes — try a simpler drawing.",
    too_many_points: "This drawing is a bit too detailed to send.",
    drawing_too_large: "This drawing is a bit too heavy to send.",
    turnstile_failed: "The spam check didn't go through. Please try again.",
    rate_limited: "Please wait a little before sharing again.",
    cap_reached: "The guestbook is full right now.",
    invalid_json: "Couldn't share this drawing. Please try again.",
    invalid_query: "Couldn't load the guestbook. Please try again.",
    internal_error: "Something went wrong. Please try again.",
    not_found: "Couldn't load the guestbook. Please try again."
  };

  var limits = Object.assign({}, DEFAULT_LIMITS);
  var turnstileSiteKey = "";
  var useMock = false;
  var totalSaved = 0;

  var board, surface, live, promptEl, sendBtn, undoBtn, clearBtn, statusEl, listEl;
  var strokes = [];
  var current = null;
  var saved = [];
  var drawing = false;
  var submitting = false;
  var pointerId = null;
  var gen = 0;          // bumped on every init/destroy so late async results from a previous visit are ignored
  var inited = false;

  function $(sel, root) { return (root || document).querySelector(sel); }

  function setStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.textContent = msg || "";
    statusEl.hidden = !msg;
    statusEl.classList.toggle("is-error", !!isError);
  }

  function friendlyError(data, fallback) {
    var code = data && data.error;
    if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (data && data.message) return data.message;
    return fallback || "Something went wrong. Please try again.";
  }

  function totalPoints(ss) {
    return ss.reduce(function (n, s) { return n + (s.points ? s.points.length : 0); }, 0);
  }

  function isEmptySketch(ss) {
    if (!ss || !ss.length) return true;
    return ss.every(function (s) { return !s.points || !s.points.length; });
  }

  function clamp01(n) { return Math.max(0, Math.min(1, n)); }

  function compactDrawing(ss) {
    return {
      v: 1,
      strokes: ss.map(function (s) {
        var stroke = {
          points: s.points.map(function (pt) {
            return [Math.round(clamp01(pt[0]) * 1e6) / 1e6, Math.round(clamp01(pt[1]) * 1e6) / 1e6];
          }),
          width: typeof s.width === "number" ? s.width : DEFAULT_WIDTH
        };
        return stroke;
      }).filter(function (s) { return s.points.length >= 1; })
    };
  }

  function drawingBytes(drawing) {
    return new Blob([JSON.stringify(drawing)]).size;
  }

  /* ---------- data layer ---------- */
  function apiUrl(path) {
    var base = API.replace(/\/$/, "");
    if (!path) return base;
    return base + (path.charAt(0) === "?" || path.charAt(0) === "/" ? path : "/" + path);
  }

  function mockStore() {
    var raw = null;
    try { raw = localStorage.getItem(MOCK_KEY); } catch (e) {}
    var data = { nextId: 1, entries: [] };
    if (raw) {
      try { data = JSON.parse(raw) || data; } catch (e) {}
    }
    if (!Array.isArray(data.entries)) data.entries = [];
    if (!data.nextId) data.nextId = 1;
    return data;
  }

  function mockSave(data) {
    try { localStorage.setItem(MOCK_KEY, JSON.stringify(data)); } catch (e) {
      throw new Error("Couldn't save this drawing in the browser.");
    }
  }

  function mockConfig() {
    return { ok: true, turnstile_site_key: "", limits: Object.assign({}, DEFAULT_LIMITS) };
  }

  function mockListPage(after, limit) {
    var data = mockStore();
    var start = 0;
    if (after) {
      while (start < data.entries.length && data.entries[start].id <= after) start++;
    }
    var slice = data.entries.slice(start, start + limit);
    var hasMore = start + slice.length < data.entries.length;
    return {
      ok: true,
      entries: slice,
      has_more: hasMore,
      next_after: hasMore ? slice[slice.length - 1].id : null,
      total: data.entries.length
    };
  }

  function mockCreate(drawing) {
    var data = mockStore();
    if (data.entries.length >= limits.max_entries) {
      return Promise.reject({ error: "cap_reached" });
    }
    var item = { id: data.nextId++, drawing: drawing };
    data.entries.push(item);
    mockSave(data);
    return Promise.resolve({ ok: true, entry: item });
  }

  function loadConfig() {
    return fetch(apiUrl("/config"), { headers: { "Accept": "application/json" } })
      .then(function (r) {
        if (!r.ok) throw new Error("config " + r.status);
        return r.json();
      })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error("config");
        useMock = false;
        if (data.limits) {
          limits.max_drawing_bytes = data.limits.max_drawing_bytes || limits.max_drawing_bytes;
          limits.max_strokes = data.limits.max_strokes || limits.max_strokes;
          limits.max_points = data.limits.max_points || limits.max_points;
          limits.list_limit_default = data.limits.list_limit_default || limits.list_limit_default;
          limits.list_limit_max = data.limits.list_limit_max || limits.list_limit_max;
          limits.max_entries = data.limits.max_entries || limits.max_entries;
        }
        turnstileSiteKey = data.turnstile_site_key || "";
        return data;
      })
      .catch(function () {
        useMock = true;
        var cfg = mockConfig();
        limits = Object.assign({}, DEFAULT_LIMITS);
        turnstileSiteKey = "";
        return cfg;
      });
  }

  function fetchJson(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        data = data || {};
        data._status = r.status;
        return data;
      });
    });
  }

  function loadAll() {
    if (useMock) {
      var page = mockListPage(0, 100);
      return Promise.resolve({ entries: page.entries, total: page.total });
    }
    var all = [];
    var total = 0;
    function next(after) {
      var q = new URLSearchParams({ limit: String(Math.min(50, limits.list_limit_max || 100)) });
      if (after) q.set("after", String(after));
      return fetchJson(apiUrl("/?" + q), { headers: { "Accept": "application/json" } }).then(function (page) {
        if (!page.ok) throw page;
        var entries = page.entries || [];
        all.push.apply(all, entries);
        total = typeof page.total === "number" ? page.total : all.length;
        if (!page.has_more) return { entries: all, total: total };
        return next(page.next_after);
      });
    }
    return next();
  }

  function createDrawing(drawing, token) {
    if (useMock) return mockCreate(drawing);
    return fetchJson(apiUrl(""), {
      method: "POST",
      headers: { "Accept": "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ drawing: drawing, turnstile_token: token || "" })
    }).then(function (data) {
      if (!data.ok) throw data;
      return data;
    });
  }

  /* ---------- Turnstile ---------- */
  var turnstileWidgetId = null;
  var turnstileReady = null;

  function loadTurnstileScript() {
    if (window.turnstile) return Promise.resolve();
    if (turnstileReady) return turnstileReady;
    turnstileReady = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = resolve;
      s.onerror = function () { reject({ error: "turnstile_failed" }); };
      document.head.appendChild(s);
    });
    return turnstileReady;
  }

  function getTurnstileToken() {
    if (window.__GUESTBOOK_TURNSTILE_TOKEN) {
      return Promise.resolve(String(window.__GUESTBOOK_TURNSTILE_TOKEN));
    }
    if (!turnstileSiteKey) return Promise.resolve("");
    return loadTurnstileScript().then(function () {
      var host = $("#gb-turnstile");
      if (!host) {
        host = document.createElement("div");
        host.id = "gb-turnstile";
        host.className = "gb-turnstile";
        var actions = $("#gb-actions");
        if (actions && actions.parentNode) actions.parentNode.insertBefore(host, actions.nextSibling);
        else document.body.appendChild(host);
      }
      return new Promise(function (resolve, reject) {
        var settled = false;
        function done(token) { if (!settled) { settled = true; resolve(token || ""); } }
        function fail() { if (!settled) { settled = true; reject({ error: "turnstile_failed" }); } }
        if (turnstileWidgetId == null) {
          turnstileWidgetId = window.turnstile.render(host, {
            sitekey: turnstileSiteKey,
            size: "invisible",
            callback: done,
            "error-callback": fail,
            "expired-callback": function () { try { window.turnstile.reset(turnstileWidgetId); } catch (e) {} }
          });
        } else {
          try { window.turnstile.reset(turnstileWidgetId); } catch (e) {}
        }
        try { window.turnstile.execute(turnstileWidgetId); } catch (e) {}
        setTimeout(fail, 15000);
      });
    });
  }

  /* ---------- SVG render (unit square) ---------- */
  function ptsToD(pts) {
    if (!pts.length) return "";
    var d = "M " + pts[0][0] + " " + pts[0][1];
    if (pts.length === 1) {
      d += " L " + pts[0][0] + " " + pts[0][1];
      return d;
    }
    var i;
    for (i = 1; i < pts.length; i++) d += " L " + pts[i][0] + " " + pts[i][1];
    return d;
  }

  function pathEl(stroke) {
    var el = document.createElementNS("http://www.w3.org/2000/svg", "path");
    el.setAttribute("d", ptsToD(stroke.points || []));
    el.setAttribute("fill", "none");
    el.setAttribute("stroke", "currentColor");
    var w = typeof stroke.width === "number" ? stroke.width : DEFAULT_WIDTH;
    el.setAttribute("stroke-width", String(w));
    el.setAttribute("stroke-linecap", "round");
    el.setAttribute("stroke-linejoin", "round");
    return el;
  }

  function allStrokes() {
    return strokes.concat(current && current.points.length ? [current] : []);
  }

  function paintLive() {
    if (!live) return;
    while (live.firstChild) live.removeChild(live.firstChild);
    allStrokes().forEach(function (s) {
      if (s.points && s.points.length) live.appendChild(pathEl(s));
    });
  }

  function drawingSvgMarkup(drawing) {
    var ss = (drawing && drawing.strokes) || [];
    var parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet" fill="none" overflow="visible" aria-hidden="true">'
    ];
    ss.forEach(function (s) {
      if (!s.points || !s.points.length) return;
      var w = typeof s.width === "number" ? s.width : DEFAULT_WIDTH;
      parts.push(
        '<path d="' + ptsToD(s.points) +
        '" fill="none" stroke="currentColor" stroke-width="' + w +
        '" stroke-linecap="round" stroke-linejoin="round"/>'
      );
    });
    parts.push("</svg>");
    return parts.join("");
  }

  function updatePrompt() {
    var show = isEmptySketch(strokes) && !current && totalSaved === 0;
    if (promptEl) promptEl.hidden = !show;
    if (board) board.classList.toggle("is-empty", show);
    var canShare = !isEmptySketch(strokes) && !submitting;
    if (sendBtn) {
      sendBtn.disabled = !canShare;
      sendBtn.setAttribute("aria-disabled", canShare ? "false" : "true");
    }
    if (undoBtn) undoBtn.disabled = strokes.length === 0 && !current;
    if (clearBtn) clearBtn.disabled = strokes.length === 0 && !current;
  }

  function renderList() {
    if (!listEl) return;
    listEl.innerHTML = "";
    saved.forEach(function (item, i) {
      var li = document.createElement("li");
      li.className = "gb-entry fade";
      li.style.setProperty("--d", (0.04 * Math.min(i, 8)) + "s");
      var wrap = document.createElement("div");
      wrap.className = "gb-entry-board";
      var frame = document.createElement("img");
      frame.className = "gb-frame";
      frame.src = "/assets/gb-frame.svg";
      frame.alt = "";
      frame.setAttribute("aria-hidden", "true");
      var surf = document.createElement("div");
      surf.className = "gb-entry-surface";
      surf.innerHTML = drawingSvgMarkup(item.drawing);
      wrap.appendChild(frame);
      wrap.appendChild(surf);
      li.appendChild(wrap);
      li.setAttribute("aria-label", "Drawing " + (i + 1));
      listEl.appendChild(li);
    });
  }

  /* ---------- pointer ---------- */
  function localPoint(ev) {
    var r = surface.getBoundingClientRect();
    var x = (ev.clientX - r.left) / r.width;
    var y = (ev.clientY - r.top) / r.height;
    return [clamp01(x), clamp01(y)];
  }

  function maybeAdd(pt, pts) {
    if (!pts.length) { pts.push(pt); return; }
    var last = pts[pts.length - 1];
    var dx = pt[0] - last[0], dy = pt[1] - last[1];
    if (Math.sqrt(dx * dx + dy * dy) >= MIN_DISTANCE) {
      if (totalPoints(strokes) + pts.length < limits.max_points) pts.push(pt);
    }
  }

  function onDown(ev) {
    if (ev.button != null && ev.button !== 0) return;
    if (drawing) return;
    if (strokes.length >= limits.max_strokes || totalPoints(strokes) >= limits.max_points) {
      setStatus(ERROR_TEXT.too_many_strokes, true);
      return;
    }
    ev.preventDefault();
    drawing = true;
    pointerId = ev.pointerId;
    try { surface.setPointerCapture(pointerId); } catch (e) {}
    current = { points: [localPoint(ev)], width: DEFAULT_WIDTH };
    paintLive();
    updatePrompt();
  }

  function onMove(ev) {
    if (!drawing || ev.pointerId !== pointerId || !current) return;
    ev.preventDefault();
    maybeAdd(localPoint(ev), current.points);
    paintLive();
  }

  function onUp(ev) {
    if (!drawing || (ev.pointerId != null && ev.pointerId !== pointerId)) return;
    ev.preventDefault();
    if (current && current.points.length) strokes.push(current);
    current = null;
    drawing = false;
    pointerId = null;
    paintLive();
    updatePrompt();
  }

  function undo() {
    if (current) { current = null; drawing = false; }
    else if (strokes.length) strokes.pop();
    setStatus("");
    paintLive();
    updatePrompt();
  }

  function clearBoard() {
    strokes = [];
    current = null;
    drawing = false;
    setStatus("");
    paintLive();
    updatePrompt();
  }

  function validateForSubmit(drawing) {
    if (isEmptySketch(drawing.strokes)) return "Draw something in the box first.";
    if (drawing.strokes.length > limits.max_strokes) return ERROR_TEXT.too_many_strokes;
    if (totalPoints(drawing.strokes) > limits.max_points) return ERROR_TEXT.too_many_points;
    if (drawingBytes(drawing) > limits.max_drawing_bytes) return ERROR_TEXT.drawing_too_large;
    return null;
  }

  function share() {
    if (submitting) return;
    var drawing = compactDrawing(strokes);
    var err = validateForSubmit(drawing);
    if (err) { setStatus(err, true); return; }
    submitting = true;
    updatePrompt();
    setStatus("Sending…");
    var g = gen;
    getTurnstileToken().then(function (token) {
      if (g !== gen) throw { error: "cancelled", _stale: true };
      return createDrawing(drawing, token);
    }).then(function (res) {
      if (g !== gen) return;
      var entry = res.entry || { drawing: drawing };
      saved.push(entry);
      totalSaved = saved.length;
      clearBoard();
      renderList();
      setStatus("");
    }).catch(function (e) {
      if (g !== gen) return;
      setStatus(friendlyError(e, "Couldn't send this drawing."), true);
    }).then(function () {
      if (g !== gen) return;
      submitting = false;
      updatePrompt();
    });
  }

  function loadSaved(g) {
    return loadAll().then(function (res) {
      if (g !== gen) return;
      saved = res.entries || [];
      totalSaved = typeof res.total === "number" ? res.total : saved.length;
      renderList();
      updatePrompt();
    }).catch(function (e) {
      if (g !== gen) return;
      setStatus(friendlyError(e, "Couldn't load the guestbook."), true);
    });
  }

  function init() {
    if (inited) return;
    board = $("#gb-board");
    surface = $("#gb-surface");
    live = $("#gb-live");
    promptEl = $("#gb-prompt");
    sendBtn = $("#gb-send");
    undoBtn = $("#gb-undo");
    clearBtn = $("#gb-clear");
    statusEl = $("#gb-status");
    listEl = $("#gb-list");
    if (!surface || !live) return;
    inited = true;
    gen++;
    var g = gen;
    strokes = []; current = null; saved = []; drawing = false; submitting = false; pointerId = null; totalSaved = 0;

    live.setAttribute("viewBox", "0 0 1 1");
    live.setAttribute("preserveAspectRatio", "xMidYMid meet");

    // These elements live inside <main>, so their listeners go away with the page content when the
    // site router swaps pages; destroy() only has to drop references, the Turnstile widget and pending work.
    surface.addEventListener("pointerdown", onDown);
    surface.addEventListener("pointermove", onMove);
    surface.addEventListener("pointerup", onUp);
    surface.addEventListener("pointercancel", onUp);
    surface.addEventListener("lostpointercapture", onUp);
    surface.addEventListener("contextmenu", function (e) { e.preventDefault(); });

    undoBtn && undoBtn.addEventListener("click", undo);
    clearBtn && clearBtn.addEventListener("click", clearBoard);
    sendBtn && sendBtn.addEventListener("click", function (e) { e.preventDefault(); share(); });

    updatePrompt();
    loadConfig().then(function () { if (g === gen) return loadSaved(g); });
  }

  function destroy() {
    if (!inited) return;
    inited = false;
    gen++;                                   // invalidates in-flight config / list / send callbacks
    if (turnstileWidgetId != null) {
      try { window.turnstile && window.turnstile.remove(turnstileWidgetId); } catch (e) {}
      turnstileWidgetId = null;
    }
    board = surface = live = promptEl = sendBtn = undoBtn = clearBtn = statusEl = listEl = null;
    strokes = []; current = null; saved = []; drawing = false; submitting = false; pointerId = null;
  }

  // Register with the site router (router.js): it calls init() after swapping this page in
  // and destroy() before swapping it out. init() is idempotent, so a direct load just works too.
  window.GeoPages = window.GeoPages || {};
  window.GeoPages.guestbook = { init: init, destroy: destroy };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else init();
})();
