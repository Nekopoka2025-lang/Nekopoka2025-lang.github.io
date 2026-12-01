(function () {
  var KEY = 'geometra-theme', root = document.documentElement;
  function apply(t) {
    root.setAttribute('data-theme', t);
    var b = document.querySelector('.theme');
    if (b) { b.setAttribute('aria-pressed', t === 'dark'); b.setAttribute('aria-label', t === 'dark' ? '切换到浅色模式' : '切换到深色模式'); }
  }
  var saved = null; try { saved = localStorage.getItem(KEY); } catch (e) {}
  apply(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  document.addEventListener('DOMContentLoaded', function () {
    apply(root.getAttribute('data-theme'));
    var b = document.querySelector('.theme');
    b && b.addEventListener('click', function () {
      var t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      apply(t); try { localStorage.setItem(KEY, t); } catch (e) {}
    });
    var s = document.querySelector('.start');
    s && s.addEventListener('click', function () {
      var r = document.getElementById('recent');
      r && r.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
  });
})();
document.addEventListener('DOMContentLoaded', function () {
  var link = document.querySelector('[data-scroll-social]'), social = document.getElementById('social');
  if (!link || !social) return;
  link.addEventListener('click', function (e) {
    e.preventDefault();
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    social.classList.remove('nudge'); void social.offsetWidth; social.classList.add('nudge');
    setTimeout(function () { social.classList.remove('nudge'); var f = social.querySelector('a'); f && f.focus({ preventScroll: true }); }, 1500);
  });
});
document.addEventListener('DOMContentLoaded', function () {
  var tag = document.querySelector('[data-tag]'), soon = document.getElementById('style');
  if (!tag || !soon) return;
  tag.addEventListener('click', function (e) {
    e.preventDefault();
    if (history.replaceState) history.replaceState(null, '', '#style');
    tag.classList.remove('swing'); soon.classList.remove('pulse'); void tag.offsetWidth;
    tag.classList.add('swing'); soon.classList.add('pulse');
    var r = soon.getBoundingClientRect();
    if (r.bottom > innerHeight) soon.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    setTimeout(function () { tag.classList.remove('swing'); soon.classList.remove('pulse'); }, 1500);
  });
});
