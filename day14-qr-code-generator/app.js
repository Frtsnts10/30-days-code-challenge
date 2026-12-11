(function () {
  'use strict';

  // Encode text as UTF-8 so emoji and accents scan correctly.
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('canvas'), ctx = canvas.getContext('2d');
  var statusEl = $('status');
  var current = null; // { qr, opts } for the last successful render
  var type = 'text';
  var timer = null;

  // ---------- payload builders ----------
  function escWifi(s) { return s.replace(/([\;,:"])/g, '\\$1'); }

  function buildPayload() {
    if (type === 'text') return { data: $('text').value.trim() };
    if (type === 'wifi') {
      var ssid = $('ssid').value;
      if (!ssid) return { data: '' };
      var sec = $('wsec').value;
      var p = 'WIFI:T:' + sec + ';S:' + escWifi(ssid) + ';';
      if (sec !== 'nopass') {
        if (!$('wpass').value) return { data: '', error: 'Enter the Wi-Fi password, or choose “None”.' };
        p += 'P:' + escWifi($('wpass').value) + ';';
      }
      if ($('whidden').checked) p += 'H:true;';
      return { data: p + ';' };
    }
    var to = $('eto').value.trim();
    if (!to) return { data: '' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { data: '', error: 'That email address does not look valid.' };
    var q = [];
    if ($('esub').value) q.push('subject=' + encodeURIComponent($('esub').value));
    if ($('ebody').value) q.push('body=' + encodeURIComponent($('ebody').value));
    return { data: 'mailto:' + to + (q.length ? '?' + q.join('&') : '') };
  }

  // ---------- drawing ----------
  function options() {
    return {
      fg: $('fg').value, bg: $('bg').value,
      size: +$('size').value, margin: +$('margin').value,
      shape: $('shape').value
    };
  }

  // Calls shape(x, y, cell) for every dark module, in module units scaled by cell.
  function eachDark(qr, o, cell, cb) {
    var n = qr.getModuleCount();
    for (var r = 0; r < n; r++)
      for (var c = 0; c < n; c++)
        if (qr.isDark(r, c)) cb((c + o.margin) * cell, (r + o.margin) * cell, isFinder(r, c, n));
  }

  // The three 7x7 corner eyes stay square so scanners lock on reliably.
  function isFinder(r, c, n) { return (r < 7 && (c < 7 || c >= n - 7)) || (r >= n - 7 && c < 7); }

  function drawCanvas(qr, o) {
    var total = qr.getModuleCount() + o.margin * 2;
    var cell = Math.max(1, Math.floor(o.size / total));
    canvas.width = canvas.height = cell * total;
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = o.fg;
    eachDark(qr, o, cell, function (x, y, eye) {
      if (o.shape === 'square' || eye) ctx.fillRect(x, y, cell, cell);
      else {
        ctx.beginPath();
        if (o.shape === 'dot') ctx.arc(x + cell / 2, y + cell / 2, cell * 0.46, 0, Math.PI * 2);
        else if (ctx.roundRect) ctx.roundRect(x, y, cell, cell, cell * 0.35);
        else ctx.rect(x, y, cell, cell);
        ctx.fill();
      }
    });
  }

  function buildSvg(qr, o) {
    var total = qr.getModuleCount() + o.margin * 2, parts = [];
    eachDark(qr, o, 1, function (x, y, eye) {
      if (o.shape === 'square' || eye) parts.push('<rect x="' + x + '" y="' + y + '" width="1" height="1"/>');
      else if (o.shape === 'dot') parts.push('<circle cx="' + (x + 0.5) + '" cy="' + (y + 0.5) + '" r="0.46"/>');
      else parts.push('<rect x="' + x + '" y="' + y + '" width="1" height="1" rx="0.35"/>');
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total +
      '" width="' + o.size + '" height="' + o.size + '" shape-rendering="' + (o.shape === 'square' ? 'crispEdges' : 'auto') + '">' +
      '<rect width="100%" height="100%" fill="' + o.bg + '"/><g fill="' + o.fg + '">' + parts.join('') + '</g></svg>\n';
  }

  // ---------- state ----------
  function setStatus(msg, cls) { statusEl.textContent = msg || ''; statusEl.className = 'status' + (cls ? ' ' + cls : ''); }

  function setReady(ready) {
    canvas.hidden = !ready;
    $('empty').hidden = ready;
    ['dl-png', 'dl-svg', 'copy'].forEach(function (id) { $(id).disabled = !ready; });
  }

  function render() {
    var p = buildPayload(), o = options();
    $('count').textContent = $('text').value.length + ' characters';
    current = null;
    if (!p.data) { setReady(false); setStatus(p.error || '', p.error ? 'err' : ''); return; }
    try {
      var qr = qrcode(0, $('ec').value);
      qr.addData(p.data, 'Byte');
      qr.make();
      drawCanvas(qr, o);
      current = { qr: qr, o: o };
      setReady(true);
      var n = qr.getModuleCount();
      setStatus('Ready · version ' + ((n - 17) / 4) + ' · ' + n + '×' + n + ' modules' +
        (o.shape === 'dot' || o.fg.toLowerCase() === o.bg.toLowerCase() ? ' · check that it scans' : ''), 'ok');
    } catch (e) {
      setReady(false);
      setStatus(/overflow/i.test(String(e)) ?
        'Too much data for a QR code at this error-correction level. Shorten the text or lower the level.' :
        'Could not generate a QR code: ' + e.message, 'err');
    }
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

  // ---------- downloads ----------
  function stamp() { return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'); }

  function save(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function pngBlob(_unused, cb) {
    // Re-render at the requested size so downloads stay crisp.
    canvas.toBlob(function (b) { cb(b); }, 'image/png');
  }

  $('dl-png').onclick = function () {
    if (!current) return;
    pngBlob(current.o.size, function (b) {
      if (!b) return setStatus('Could not create the PNG.', 'err');
      save(b, 'qr-' + stamp() + '.png');
      setStatus('PNG downloaded.', 'ok');
    });
  };
  $('dl-svg').onclick = function () {
    if (!current) return;
    save(new Blob([buildSvg(current.qr, current.o)], { type: 'image/svg+xml' }), 'qr-' + stamp() + '.svg');
    setStatus('SVG downloaded.', 'ok');
  };
  $('copy').onclick = function () {
    if (!current) return;
    if (!navigator.clipboard || !window.ClipboardItem) return setStatus('Your browser cannot copy images. Use Download instead.', 'err');
    pngBlob(0, function (b) {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).then(
        function () { setStatus('Image copied to clipboard.', 'ok'); },
        function () { setStatus('Copy was blocked by the browser. Use Download instead.', 'err'); });
    });
  };

  // ---------- wiring ----------
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-type]');
    if (!b) return;
    type = b.dataset.type;
    document.querySelectorAll('#tabs button').forEach(function (x) { x.setAttribute('aria-selected', x === b); });
    document.querySelectorAll('.pane').forEach(function (p) { p.hidden = p.dataset.pane !== type; });
    render();
  });

  document.querySelectorAll('input,textarea,select').forEach(function (el) {
    el.addEventListener('input', function () {
      $('sizeOut').textContent = $('size').value;
      $('marginOut').textContent = $('margin').value;
      schedule();
    });
  });
  $('clear').onclick = function () { $('text').value = ''; $('text').focus(); render(); };

  var root = document.documentElement;
  try { root.dataset.theme = localStorage.getItem('qr-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
  catch (e) { root.dataset.theme = 'light'; }
  $('theme').onclick = function () {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('qr-theme', root.dataset.theme); } catch (e) { /* storage unavailable */ }
  };

  render();
})();
