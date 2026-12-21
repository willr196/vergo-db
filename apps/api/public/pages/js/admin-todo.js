/**
 * admin-todo.js — Inbox > To do: the team's own checklist.
 *
 * Items sit under headings (sections). Tick to finish, click the words to
 * reword, "Paste a list" takes a whole markdown or plain-text list at once.
 * The sidebar's "To do · N open" (admin-nav.js) is kept in step.
 * API: src/routes/adminTodos.ts.
 */
(function () {
  'use strict';

  var esc    = AdminCore.escapeHtml;
  var fetch_ = AdminCore.fetchJSON;
  var fmtD   = AdminCore.formatDate;
  var toast  = function (m, t) { AdminCore.toast(m, t); };
  var API = '/api/v1/admin/todos';

  var todos = [];
  var showDone = false;

  function send(path, method, body) {
    return fetch_(API + path, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
  }

  async function load() {
    try {
      var data = await fetch_(API);
      todos = data.todos || [];
      render();
      AdminCore.stampUpdated();
    } catch (e) {
      document.getElementById('td-open').innerHTML = '<div class="empty-state">Failed to load: ' + esc(e.message) + '</div>';
    }
  }

  // Sections in the order they first appear; items in order within them.
  function groupBySection(items) {
    var order = [];
    var by = {};
    items.forEach(function (t) {
      if (!by[t.section]) { by[t.section] = []; order.push(t.section); }
      by[t.section].push(t);
    });
    return order.map(function (s) { return { section: s, items: by[s] }; });
  }

  function itemHtml(t) {
    var meta = t.done && t.doneAt
      ? 'Done ' + fmtD(t.doneAt) + (t.doneBy ? ' by ' + t.doneBy : '')
      : '';
    return '<li class="td-item' + (t.done ? ' done' : '') + '">'
      + '<input type="checkbox" data-id="' + esc(t.id) + '" aria-label="Done: ' + esc(t.title) + '"' + (t.done ? ' checked' : '') + '>'
      + '<div><button type="button" class="td-title" data-action="edit-item" data-id="' + esc(t.id) + '" title="Click to edit">' + esc(t.title) + '</button>'
      + (meta ? '<span class="td-meta">' + esc(meta) + '</span>' : '') + '</div>'
      + '<div class="td-actions"><button class="btn btn-danger-quiet btn-sm" data-action="delete-item" data-id="' + esc(t.id) + '" aria-label="Delete: ' + esc(t.title) + '">Delete</button></div>'
      + '</li>';
  }

  function render() {
    var open = todos.filter(function (t) { return !t.done; });
    var done = todos.filter(function (t) { return t.done; });
    if (window.AdminNav && AdminNav.setTodoCount) AdminNav.setTodoCount(open.length);

    document.getElementById('td-summary').textContent = todos.length
      ? open.length + ' open, ' + done.length + ' done. Tick to finish; click the words to change them.'
      : 'Nothing here yet. Add an item, or paste a whole list (each item on its own line starting "- ", headings with "## ").';

    document.getElementById('td-open').innerHTML = groupBySection(open).map(function (g) {
      return '<section class="td-section">'
        + '<div class="td-section-head"><h2>' + esc(g.section) + '</h2>'
        + '<button class="btn-link fs-sm" data-action="add-item" data-section="' + esc(g.section) + '">+ Add</button></div>'
        + '<ul class="td-list">' + g.items.map(itemHtml).join('') + '</ul>'
        + '</section>';
    }).join('') || (todos.length ? '<div class="empty-state">All done.</div>' : '');

    var doneEl = document.getElementById('td-done');
    if (!done.length) { doneEl.innerHTML = ''; return; }
    var newestFirst = done.slice().sort(function (a, b) { return String(b.doneAt).localeCompare(String(a.doneAt)); });
    doneEl.innerHTML = '<button class="btn btn-ghost btn-sm td-done-toggle" data-action="toggle-done">'
      + (showDone ? 'Hide done' : 'Show done (' + done.length + ')') + '</button>'
      + (showDone ? '<ul class="td-list" style="margin-top:10px">' + newestFirst.map(itemHtml).join('') + '</ul>' : '');
  }

  // ── Changes ──────────────────────────────────────────────
  async function addItem(section) {
    var title = await AdminCore.ask(section ? 'Add to ' + section : 'What needs doing?', {
      title: 'Add item', label: 'Item', ok: 'Add', multiline: true
    });
    if (!title) return;
    try {
      await send('', 'POST', { title: title, section: section || undefined });
      await load();
    } catch (e) { toast('Couldn\'t add: ' + e.message, 'error'); }
  }

  async function pasteList() {
    var text = await AdminCore.ask('Paste a list. Each item on its own line starting "- " (or "- [ ] "); "## Heading" starts a section. Items already on the list are skipped.', {
      title: 'Paste a list', label: 'List', ok: 'Add items', multiline: true, placeholder: '## This week\n- [ ] Set the Anthropic key\n- [ ] Share the sheets'
    });
    if (!text) return;
    try {
      var data = await send('/import', 'POST', { text: text });
      toast(data.added + (data.added === 1 ? ' item added' : ' items added')
        + (data.skipped ? ', ' + data.skipped + ' already on the list' : ''), 'success');
      await load();
    } catch (e) { toast('Couldn\'t add the list: ' + e.message, 'error'); }
  }

  async function editItem(id) {
    var t = todos.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    var title = await AdminCore.ask('Change the wording', { title: 'Edit item', label: 'Item', ok: 'Save', value: t.title, multiline: true });
    if (!title || title === t.title) return;
    try {
      await send('/' + encodeURIComponent(id), 'PATCH', { title: title });
      await load();
    } catch (e) { toast('Couldn\'t save: ' + e.message, 'error'); }
  }

  async function setDone(id, done, box) {
    box.disabled = true;
    try {
      await send('/' + encodeURIComponent(id), 'PATCH', { done: done });
      await load();
    } catch (e) {
      box.checked = !done;
      box.disabled = false;
      toast('Couldn\'t update: ' + e.message, 'error');
    }
  }

  async function deleteItem(id) {
    var t = todos.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    if (!(await AdminCore.confirm('Delete "' + t.title + '"?', { ok: 'Delete', danger: true }))) return;
    try {
      await send('/' + encodeURIComponent(id), 'DELETE');
      await load();
    } catch (e) { toast('Couldn\'t delete: ' + e.message, 'error'); }
  }

  // ── Events ───────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.dataset.action;
    if (a === 'add-item')    return addItem(el.dataset.section || '');
    if (a === 'paste-list')  return pasteList();
    if (a === 'edit-item')   return editItem(el.dataset.id);
    if (a === 'delete-item') return deleteItem(el.dataset.id);
    if (a === 'toggle-done') { showDone = !showDone; return render(); }
  });

  document.addEventListener('change', function (e) {
    var box = e.target.closest('.td-item input[type=checkbox]');
    if (box) setDone(box.dataset.id, box.checked, box);
  });

  async function init() {
    AdminCore.onRefresh(load);
    await load();
  }

  init();
}());
