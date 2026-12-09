// Scorecard editor: the parts that are nicer without a round trip. Everything here also works as a
// plain form submit, so the editor is usable with this script off.
(function () {
  'use strict';
  var form = document.getElementById('sc-form');
  if (!form) return;
  form.classList.add('sc-js');

  // A check row shows the metric builder or the expression box, never both.
  function syncRow(row) {
    var metric = row.querySelector('[data-sc="metric"]');
    var op = row.querySelector('[data-sc="op"]');
    if (!metric) return;
    var expr = metric.value === 'expr';
    row.classList.toggle('is-expr', expr);
    row.classList.toggle('is-simple', !expr);
    row.classList.toggle('no-v2', !op || op.value !== 'between');
  }
  Array.prototype.forEach.call(form.querySelectorAll('.sc-check'), syncRow);

  // Changing scope changes which grains and subjects make sense: let the server redraw the form.
  var refresh = form.querySelector('.sc-refresh');
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.getAttribute('data-sc') === 'scope' && refresh) {
      refresh.hidden = false;
      refresh.click();
      return;
    }
    var row = t && t.closest ? t.closest('.sc-check') : null;
    if (row) syncRow(row);
    schedule();
  });
  form.addEventListener('input', function () { schedule(); });

  // Live preview: grade the recent occasions with the rules as typed. Nothing is saved.
  var out = document.getElementById('sc-preview');
  var timer = null;
  var seq = 0;
  function schedule() {
    if (!out) return;
    clearTimeout(timer);
    timer = setTimeout(run, 600);
  }
  function run() {
    var mine = ++seq;
    var body = new URLSearchParams(new FormData(form));
    body.set('action', 'preview');
    out.setAttribute('aria-busy', 'true');
    fetch('/api/scorecard/preview', { method: 'POST', body: body, headers: { 'content-type': 'application/x-www-form-urlencoded' } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (mine !== seq) return;
        if (j && typeof j.html === 'string') out.innerHTML = j.html;
      })
      .catch(function () { /* the Preview button still works */ })
      .then(function () { out.removeAttribute('aria-busy'); });
  }
  if (out && !out.querySelector('.sc-label')) schedule();
})();
