/* Theme (dark mode) + small page behaviours.
   All click handlers are delegated on `document`, so they keep working after router.js swaps page content
   and they are only ever bound once. */
(function () {
  if (window.__geoTheme) return; window.__geoTheme = true;
  var KEY = 'geometra-theme', root = document.documentElement;
  var reduce = function () { return matchMedia('(prefers-reduced-motion: reduce)').matches; };
  function apply(t) {
    root.setAttribute('data-theme', t);
    var b = document.querySelector('.theme');
    if (b) { b.setAttribute('aria-pressed', t === 'dark'); b.setAttribute('aria-label', t === 'dark' ? '切换到浅色模式' : '切换到深色模式'); }
  }
  var saved = null; try { saved = localStorage.getItem(KEY); } catch (e) {}
  apply(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  document.addEventListener('DOMContentLoaded', function () { apply(root.getAttribute('data-theme')); });
  // the router calls this after it updates the header, so the button label always matches the theme
  document.addEventListener('geo:swap', function () { apply(root.getAttribute('data-theme')); });

  document.addEventListener('click', function (e) {
    var t = e.target; if (!t || !t.closest) return;

    // theme toggle (header)
    if (t.closest('.theme')) {
      var n = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      apply(n); try { localStorage.setItem(KEY, n); } catch (err) {}
      return;
    }

    // home: "Get start" scrolls to #recent
    if (t.closest('.start')) {
      var r = document.getElementById('recent');
      r && r.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth' });
      return;
    }

    // about: "scroll to the bottom"
    var link = t.closest('[data-scroll-social]');
    if (link) {
      var social = document.getElementById('social');
      if (!social) return;
      e.preventDefault();
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce() ? 'auto' : 'smooth' });
      social.classList.remove('nudge'); void social.offsetWidth; social.classList.add('nudge');
      setTimeout(function () { social.classList.remove('nudge'); var f = social.querySelector('a'); f && f.focus({ preventScroll: true }); }, 1500);
      return;
    }

    // tag: the hanging tag swings and "coming soon" pulses
    var tag = t.closest('[data-tag]'), soon = document.getElementById('style');
    if (tag && soon) {
      e.preventDefault();
      if (history.replaceState) history.replaceState(history.state, '', '#style');
      tag.classList.remove('swing'); soon.classList.remove('pulse'); void tag.offsetWidth;
      tag.classList.add('swing'); soon.classList.add('pulse');
      var rc = soon.getBoundingClientRect();
      if (rc.bottom > innerHeight) soon.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'center' });
      setTimeout(function () { tag.classList.remove('swing'); soon.classList.remove('pulse'); }, 1500);
    }
  });
})();
