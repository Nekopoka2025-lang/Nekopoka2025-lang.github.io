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
