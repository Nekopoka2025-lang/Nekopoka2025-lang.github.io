/* Geometra music — one <audio> for the whole site.
   - The three notes on the home page (buttons with data-music-note="1|2|3") pick a track.
   - A small fixed play/pause toggle (bottom-left) is injected on every page.
   - Selected track + position are remembered, so moving between pages carries on where you were. */
(function () {
  'use strict';
  // One player for the whole visit. router.js swaps page content without reloading, so this script runs once
  // and the Audio object below is never recreated; it only re-reads the notes after each page swap.
  if (window.__geoMusic) return;
  window.__geoMusic = true;

  /* ===== EDIT HERE: where the three tracks live (index 0 = Music 1 = left note) =====
     Local files in /music/ for now. To serve from R2 / a CDN instead, put full URLs here, or set
     window.MUSIC_TRACKS = ['https://…/1.mp3', …] in a <script> before music.js. */
  var DEFAULT_TRACKS = ['/music/1.mp3', '/music/2.mp3', '/music/3.mp3'];
  /* ================================================================================== */

  var TRACKS = (window.MUSIC_TRACKS && window.MUSIC_TRACKS.length) ? window.MUSIC_TRACKS : DEFAULT_TRACKS;
  var KEY = 'geometra-music';            // localStorage: {t: track index, pos: seconds, on: was playing}
  var audio = new Audio();
  window.__geoAudio = audio;             // handy for tests / debugging
  audio.loop = true;                     // each track repeats until paused / changed
  audio.preload = 'none';

  var cur = -1;                          // selected track index, -1 = none yet
  var unloading = false;
  var lastSave = 0;
  var toggle;
  var missing = {};                      // track index -> true when the file failed to load
  function getNotes() { return [].slice.call(document.querySelectorAll('[data-music-note]')); }

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function save(force) {
    var now = Date.now();
    if (!force && now - lastSave < 1000) return;
    lastSave = now;
    try { localStorage.setItem(KEY, JSON.stringify({ t: cur, pos: audio.currentTime || 0, on: !audio.paused })); } catch (e) {}
  }

  function render() {
    var playing = !audio.paused && !audio.error;
    if (toggle) {
      toggle.setAttribute('data-state', playing ? 'playing' : 'paused');
      toggle.setAttribute('aria-label', playing ? 'Pause music' : 'Play music');
    }
    getNotes().forEach(function (b) {
      var i = +b.getAttribute('data-music-note') - 1;
      b.setAttribute('aria-pressed', i === cur ? 'true' : 'false');
      b.classList.toggle('is-playing', i === cur && playing);
      if (missing[i]) b.setAttribute('data-missing', ''); else b.removeAttribute('data-missing');
    });
  }

  function fail(i) {                     // missing / unsupported file: stay quiet, return to the play state
    audio.pause();
    if (toggle) { toggle.classList.remove('shake'); void toggle.offsetWidth; toggle.classList.add('shake'); }
    missing[i] = true;
    render();
  }

  function setTrack(i, pos) {
    cur = i;
    audio.src = TRACKS[i];
    missing = {};
    if (pos > 0) {
      var seek = function () { try { audio.currentTime = pos; } catch (e) {} audio.removeEventListener('loadedmetadata', seek); };
      audio.addEventListener('loadedmetadata', seek);
    }
    if ('mediaSession' in navigator && window.MediaMetadata) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Music ' + (i + 1), artist: 'Geometra' });
    }
  }

  function play() {
    if (cur < 0) setTrack(0, 0);
    var p = audio.play();
    if (p && p.catch) p.catch(function (err) { if (err && err.name !== 'AbortError' && err.name !== 'NotAllowedError') fail(cur); render(); });
    render();
  }
  function pause() { audio.pause(); render(); save(true); }

  function pick(i) {
    if (i < 0 || i >= TRACKS.length) return;
    if (i === cur) { audio.paused ? play() : pause(); return; }   // same note again = pause / resume
    audio.pause();
    setTrack(i, 0);
    play();
  }

  audio.addEventListener('play', render);
  audio.addEventListener('playing', render);
  audio.addEventListener('pause', function () { render(); if (!unloading) save(true); });
  audio.addEventListener('timeupdate', function () { save(false); });
  audio.addEventListener('error', function () { if (audio.src) { try { console.warn('[music] cannot load', audio.src); } catch (e) {} fail(cur); } });
  window.addEventListener('pagehide', function () { save(true); unloading = true; });

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', play);
      navigator.mediaSession.setActionHandler('pause', pause);
    } catch (e) {}
  }

  function init() {
    // fixed toggle, every page
    toggle = document.createElement('button');
    toggle.className = 'music-toggle';
    toggle.type = 'button';
    toggle.setAttribute('data-state', 'paused');
    toggle.setAttribute('aria-label', 'Play music');
    toggle.innerHTML = '<img class="mt-play" src="/assets/music-play.svg" alt="" width="28" height="34"><img class="mt-pause" src="/assets/music-pause.svg" alt="" width="28" height="34">';
    toggle.addEventListener('click', function () { audio.paused ? play() : pause(); });
    document.body.appendChild(toggle);

    // notes on the home page: delegated, so they work on whichever page content is currently swapped in
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('[data-music-note]');
      if (b) pick(+b.getAttribute('data-music-note') - 1);
    });
    // after router.js swaps the page, re-apply the playing / selected state to the new notes
    document.addEventListener('geo:swap', render);

    // restore from the previous page
    var s = load();
    if (typeof s.t === 'number' && s.t >= 0 && s.t < TRACKS.length) {
      setTrack(s.t, s.pos || 0);
      if (s.on) {
        var p = audio.play();
        if (p && p.catch) p.catch(function (err) {
          // Browsers block sound until the visitor has interacted with this page.
          // Resume on the first tap / key press anywhere (except on the controls, which do their own thing).
          if (err && err.name === 'NotAllowedError') armResume();
          else if (err && err.name !== 'AbortError') fail(cur);
        });
      }
    }
    render();
  }

  function armResume() {
    var go = function (e) {
      if (e.target && e.target.closest && e.target.closest('.music-toggle, [data-music-note]')) { off(); return; }
      off(); if (audio.paused && cur >= 0) play();
    };
    var off = function () { ['pointerdown', 'keydown'].forEach(function (t) { document.removeEventListener(t, go, true); }); };
    ['pointerdown', 'keydown'].forEach(function (t) { document.addEventListener(t, go, true); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
