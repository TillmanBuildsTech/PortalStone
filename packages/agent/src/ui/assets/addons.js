/*
 * The addon advanced view, enhanced. Without this script every link and form still works: the tree
 * opens deeper tables by navigating, and the query form runs on submit. With it:
 *  - deeper tables load in place when opened,
 *  - every row can copy its query path,
 *  - the query editor runs as you type and highlights the expression.
 */
(function () {
  'use strict';

  // ---- data tree -------------------------------------------------------------------------------
  function wireCopy(root) {
    if (!navigator.clipboard) return;
    root.querySelectorAll('button.qcopy[hidden]').forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard.writeText(b.getAttribute('data-q') || '').then(function () {
          var was = b.textContent;
          b.textContent = 'copied';
          setTimeout(function () { b.textContent = was; }, 1200);
        });
      });
    });
  }

  function wireLazy(root) {
    root.querySelectorAll('a.lazy[data-src]').forEach(function (a) {
      var details = a.closest('details');
      if (!details) return;
      var load = function () {
        if (a.dataset.loading) return;
        a.dataset.loading = '1';
        a.textContent = 'loading…';
        fetch(a.getAttribute('data-src'), { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.text(); })
          .then(function (html) {
            var box = document.createElement('div');
            box.innerHTML = html;
            var list = box.firstElementChild;
            if (!list) throw new Error('empty');
            a.replaceWith(list);
            wireLazy(list);
            wireCopy(list);
          })
          .catch(function () {
            a.textContent = 'open →';
            delete a.dataset.loading;
          });
      };
      a.addEventListener('click', function (e) { e.preventDefault(); load(); });
      details.addEventListener('toggle', function () { if (details.open) load(); });
    });
  }

  var tree = document.querySelector('.explorer');
  if (tree) { wireLazy(tree); }
  wireCopy(document);

  var hit = document.getElementById('hit');
  if (hit) hit.scrollIntoView({ block: 'center' });

  // ---- query editor ----------------------------------------------------------------------------
  var form = document.querySelector('form.query-form');
  if (!form) return;
  var area = form.querySelector('textarea[name="expression"]');
  var hl = form.querySelector('pre.hl');
  var out = document.querySelector('[data-query-result]');
  var status = document.querySelector('[data-query-status]');
  var views = form.querySelector('[data-views]');
  var preview = document.querySelector('[data-query-preview]');

  function escapeHtml(s) {
    return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }

  // A small JSONata tokenizer: comments, strings, numbers, $functions/$variables, backtick names,
  // operators. Good enough to colour; the real parser is the one that runs.
  var TOKEN = /(\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)|(`[^`]*`?)|(\$[A-Za-z_][\w]*|\$)|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b(?:and|or|in|true|false|null|function)\b)|([A-Za-z_][\w]*)|([^\s\w])/g;
  function highlight(src, errAt) {
    var html = '';
    var last = 0;
    src.replace(TOKEN, function (m, comment, str, tick, fn, numb, kw, name, op, at) {
      html += escapeHtml(src.slice(last, at));
      var cls = comment ? 'c' : str ? 's' : tick ? 'n' : fn ? 'f' : numb ? 'd' : kw ? 'k' : name ? 'n' : 'o';
      var text = escapeHtml(m);
      if (errAt != null && errAt > at && errAt <= at + m.length) text = '<mark>' + text + '</mark>';
      html += '<span class="t-' + cls + '">' + text + '</span>';
      last = at + m.length;
      return m;
    });
    html += escapeHtml(src.slice(last));
    return html + '\n';
  }

  var errorAt = null;
  function paint() { if (hl) hl.innerHTML = highlight(area.value, errorAt); }
  if (hl) {
    form.classList.add('enhanced');
    area.addEventListener('scroll', function () { hl.scrollTop = area.scrollTop; hl.scrollLeft = area.scrollLeft; });
  }

  var timer = null;
  var seq = 0;
  function run() {
    var mine = ++seq;
    var body = {
      f: form.querySelector('[name="f"]').value,
      acct: (form.querySelector('[name="acct"]') || {}).value || '',
      expression: area.value,
      accounts: (form.querySelector('[name="accounts"]') || {}).value || 'combine',
      unit: (form.querySelector('[name="unit"]') || {}).value || 'plain',
      display: (form.querySelector('[name="display"]:checked') || {}).value || '',
      name: (form.querySelector('[name="name"]') || {}).value || '',
    };
    if (status) status.textContent = 'running…';
    fetch('/api/query/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (mine !== seq) return;
        errorAt = res.ok ? null : (res.error && typeof res.error.position === 'number' ? res.error.position : null);
        paint();
        if (status) {
          status.className = res.ok ? 'qstatus ok' : 'qstatus bad';
          status.innerHTML = res.statusHtml || '';
        }
        if (out && res.resultHtml != null) out.innerHTML = res.resultHtml;
        if (views && res.viewsHtml != null) { views.innerHTML = res.viewsHtml; }
        if (preview && res.previewHtml != null) preview.innerHTML = res.previewHtml;
      })
      .catch(function () { if (mine === seq && status) status.textContent = 'could not reach PortalStone'; });
  }
  function soon() { clearTimeout(timer); timer = setTimeout(run, 400); }

  area.addEventListener('input', function () { errorAt = null; paint(); soon(); });
  form.addEventListener('change', function (e) {
    if (e.target && (e.target.name === 'display' || e.target.name === 'unit' || e.target.name === 'accounts')) soon();
  });
  // Tab inserts two spaces instead of leaving the editor.
  area.addEventListener('keydown', function (e) {
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      var s = area.selectionStart, t = area.selectionEnd;
      area.value = area.value.slice(0, s) + '  ' + area.value.slice(t);
      area.selectionStart = area.selectionEnd = s + 2;
      paint(); soon();
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); clearTimeout(timer); run(); }
  });

  // Insert a field from the side list at the cursor.
  document.querySelectorAll('[data-insert]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.preventDefault();
      var text = b.getAttribute('data-insert');
      var s = area.selectionStart, t = area.selectionEnd;
      area.value = area.value.slice(0, s) + text + area.value.slice(t);
      area.focus();
      area.selectionStart = area.selectionEnd = s + text.length;
      paint(); soon();
    });
  });

  // ---- autocomplete: paths in this file and the helper functions ----------------------------------
  var completions = { paths: [], helpers: [] };
  var dataEl = document.getElementById('query-completions');
  if (dataEl) { try { completions = JSON.parse(dataEl.textContent); } catch (e) { /* none */ } }
  var list = document.createElement('ul');
  list.className = 'ac';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  area.parentNode.appendChild(list);
  var items = [];
  var active = 0;
  var tokenStart = 0;

  // The word being typed: a path (letters, digits, _, dots, backtick names) or a $name.
  function currentToken() {
    var end = area.selectionStart;
    var before = area.value.slice(0, end);
    var m = /(\$?[A-Za-z_][\w]*(?:\.(?:`[^`]*`|[A-Za-z_][\w]*))*\.?|\$)$/.exec(before);
    if (!m) return null;
    tokenStart = end - m[0].length;
    return m[0];
  }
  function close() { list.hidden = true; items = []; }
  function show() {
    var tok = currentToken();
    if (!tok || area.selectionStart !== area.selectionEnd) return close();
    var lower = tok.toLowerCase();
    if (tok.charAt(0) === '$') {
      items = completions.helpers.filter(function (h) { return h.name.toLowerCase().indexOf(lower) === 0; })
        .map(function (h) { return { text: h.name + '(', label: h.name, doc: h.doc }; });
    } else {
      items = completions.paths.filter(function (p) {
        return p.toLowerCase().indexOf(lower) === 0 && p.length > tok.length && p.slice(tok.length).replace(/^\./, '').indexOf('.') < 0;
      }).slice(0, 8).map(function (p) { return { text: p, label: p, doc: '' }; });
    }
    if (!items.length) return close();
    active = 0;
    render();
  }
  function render() {
    list.innerHTML = items.map(function (it, i) {
      return '<li role="option"' + (i === active ? ' class="on" aria-selected="true"' : '') + ' data-i="' + i + '"><code>' +
        escapeHtml(it.label) + '</code>' + (it.doc ? ' <span class="sub">' + escapeHtml(it.doc) + '</span>' : '') + '</li>';
    }).join('');
    list.hidden = false;
  }
  function accept(i) {
    var it = items[i];
    if (!it) return;
    var end = area.selectionStart;
    area.value = area.value.slice(0, tokenStart) + it.text + area.value.slice(end);
    area.selectionStart = area.selectionEnd = tokenStart + it.text.length;
    close(); paint(); soon(); area.focus();
  }
  area.addEventListener('input', show);
  area.addEventListener('blur', function () { setTimeout(close, 150); });
  list.addEventListener('mousedown', function (e) {
    var li = e.target.closest('li[data-i]');
    if (li) { e.preventDefault(); accept(Number(li.getAttribute('data-i'))); }
  });
  area.addEventListener('keydown', function (e) {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); active = (active + 1) % items.length; render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); active = (active - 1 + items.length) % items.length; render(); }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); accept(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  }, true);

  paint();
  // A saved query, or a path sent here from the Data tab, runs as soon as the page opens.
  if (area.value.trim() && out && !out.querySelector('pre.json, .notice')) run();
})();
