/* Platform reliability: older iPad Safari guard. Plain ES5 on purpose (no arrows, let/const, template strings), so
   it runs on any Safari. If this Safari cannot run the app (no ES modules), or the app has not drawn anything 10 s
   after the page loaded (a newer JS feature failed), it shows a clear message instead of a blank screen and sends one
   line to /api/beacon (Safari/iOS version and the reason only; no names or data). */
(function () {
  var shown = false;
  function ua() {
    var u = navigator.userAgent || '';
    var os = /OS (\d+[_.]\d+(?:[_.]\d+)?) like Mac OS X/.exec(u);
    var v = /Version\/(\d+(?:\.\d+)*)/.exec(u);
    return (os ? 'iOS ' + os[1].replace(/_/g, '.') : 'unknown OS') + (v ? ' Safari ' + v[1] : '');
  }
  function send(code) {
    try {
      if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
      var x = new XMLHttpRequest();
      x.open('POST', '/api/beacon', true);
      x.setRequestHeader('Content-Type', 'application/json');
      x.send(JSON.stringify({ v: 1, kind: 'compat', code: code, app: 'legacy-check', route: 'boot', online: navigator.onLine !== false, ua: ua() }));
    } catch (e) {
      /* never throw */
    }
  }
  function show(code) {
    if (shown) return;
    shown = true;
    send(code);
    var el = document.getElementById('app') || document.body;
    var box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'max-width:560px;margin:80px auto;padding:24px 28px;border-radius:14px;background:#fff6dd;border:1px solid #ecd48f;color:#16283e;font:18px/1.45 -apple-system,Helvetica,Arial,sans-serif;text-align:left';
    /* v1.14.81 (CALAHR item 3, blank screen on reload): a modern Safari whose app did not draw is NOT "too old": say it is slow
       to start and offer Reload (usually an update still arriving). The old-Safari message stays for no-modules only. */
    if (code === 'app_slow') {
      box.innerHTML =
        '<p style="margin:0 0 10px;font-weight:bold;font-size:20px">The app is taking longer than usual to start.</p>' +
        '<p style="margin:0 0 10px">This usually means an update is still arriving. Unsent marks stay on this iPad.</p>' +
        '<button style="font:inherit;padding:8px 18px;border-radius:18px;border:1px solid #16283e;background:#fff" onclick="location.reload()">Reload</button>';
      el.appendChild(box);
      return;
    }
    box.innerHTML =
      '<p style="margin:0 0 10px;font-weight:bold;font-size:20px">This iPad\u2019s Safari is too old for the attendance app.</p>' +
      '<p style="margin:0 0 10px">Found: ' + ua().replace(/</g, '') + '. The app needs iPadOS 15 or newer.</p>' +
      '<p style="margin:0 0 10px">Fix: Settings \u203a General \u203a Software Update, then open the app again. If this iPad can\u2019t update, use another iPad for attendance today.</p>' +
      '<button style="font:inherit;padding:8px 18px;border-radius:18px;border:1px solid #16283e;background:#fff" onclick="location.reload()">Try again</button>';
    el.appendChild(box);
  }
  var s = document.createElement('script');
  if (!('noModule' in s)) {
    // No ES module support: the app's script will never run.
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { show('no_modules'); });
    else show('no_modules');
    return;
  }
  window.addEventListener('load', function () {
    setTimeout(function () {
      var app = document.getElementById('app');
      if (app && !app.firstChild) show('app_slow');
    }, 8000);
  });
})();
