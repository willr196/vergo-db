/**
 * admin-screening.js — Inbox > Screening.
 *
 * Claude reads each new CV (src/services/cvAssessment.ts) and flags the ones
 * to reject: unreadable or not a CV, no relevant experience, too vague to
 * check, poor presentation (rules in src/config/cvAssessment.ts). Flagged
 * applications wait here, out of Pipeline, until someone rejects them (nothing
 * is emailed) or keeps them (back into Pipeline). Nobody is rejected by Claude
 * alone.
 */
(function () {
  'use strict';

  var esc    = AdminCore.escapeHtml;
  var fetch_ = AdminCore.fetchJSON;
  var fmtD   = AdminCore.formatDate;
  var toast  = function (m, t) { AdminCore.toast(m, t); };

  var API = '/api/v1/applications/cv-assessments';
  var rows = [];
  var selectedIds = new Set();
  var filters = { flag: '', search: '' };
  var readPoll = null;

  function name(app) {
    return ((app.firstName || '') + ' ' + (app.lastName || '')).trim() || 'Unnamed';
  }

  function visibleRows() {
    var q = filters.search.toLowerCase();
    return rows.filter(function (app) {
      if (filters.flag && !app.flags.some(function (f) { return f.code === filters.flag; })) return false;
      if (q && (name(app) + ' ' + (app.email || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  // ── Load ─────────────────────────────────────────────────
  async function load() {
    try {
      var data = await fetch_(API + '/screening');
      rows = data.applications || [];
      var ids = new Set(rows.map(function (r) { return r.id; }));
      selectedIds.forEach(function (id) { if (!ids.has(id)) selectedIds.delete(id); });
      AdminApplicant.setRows(rows);
      renderStatus(data.status || {});
      renderFlagFilter();
      render();
      AdminCore.stampUpdated();
    } catch (e) {
      document.getElementById('sc-body').innerHTML =
        '<tr><td colspan="7" class="empty-state">Failed to load: ' + esc(e.message) + '</td></tr>';
    }
  }

  function renderStatus(s) {
    document.getElementById('sc-off').classList.toggle('d-none', s.configured !== false);
    document.getElementById('sc-flagged').textContent = s.flagged || 0;
    document.getElementById('sc-reading').textContent = s.reading || 0;
    var unread = (s.notAssessed || 0) + (s.failed || 0);
    document.getElementById('sc-unread').textContent = unread;
    // Read and not flagged (or flagged and kept): those are in Pipeline.
    document.getElementById('sc-passed').textContent = Math.max(0, (s.done || 0) + (s.unreadable || 0) - (s.flagged || 0));
    var btn = document.getElementById('sc-read-btn');
    btn.classList.toggle('d-none', !s.configured || unread === 0 || s.reading > 0);
    btn.dataset.count = String(unread);

    clearTimeout(readPoll);
    if (s.reading > 0) readPoll = setTimeout(load, 5000); // flags land as CVs are read
  }

  function renderFlagFilter() {
    var select = document.getElementById('sc-filter-flag');
    var seen = {};
    rows.forEach(function (app) { app.flags.forEach(function (f) { seen[f.code] = f.label; }); });
    var current = filters.flag;
    select.innerHTML = '<option value="">All reasons</option>' + Object.keys(seen).map(function (code) {
      var n = rows.filter(function (app) { return app.flags.some(function (f) { return f.code === code; }); }).length;
      return '<option value="' + esc(code) + '"' + (code === current ? ' selected' : '') + '>' + esc(seen[code]) + ' (' + n + ')</option>';
    }).join('');
    if (current && !seen[current]) filters.flag = '';
  }

  function render() {
    var shown = visibleRows();
    var tbody = document.getElementById('sc-body');
    document.getElementById('sc-count').textContent = shown.length + (shown.length === 1 ? ' CV to review' : ' CVs to review');
    var rejectAll = document.getElementById('sc-reject-all');
    rejectAll.classList.toggle('d-none', shown.length === 0);
    rejectAll.textContent = 'Reject all ' + shown.length;

    if (!shown.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">'
        + (rows.length ? 'Nothing matches these filters' : 'Nothing to review. Every CV read so far is through to Pipeline.')
        + '</td></tr>';
      updateBulkBar();
      return;
    }

    tbody.innerHTML = shown.map(function (app) {
      var n = esc(name(app));
      var why = app.flags.map(function (f) {
        return '<div class="as-stack"><span class="badge badge-warning">' + esc(f.label) + '</span>'
          + (f.reason && f.reason !== f.label ? '<span class="text-muted fs-sm">' + esc(f.reason) + '</span>' : '')
          + '</div>';
      }).join('');
      return '<tr>'
        + '<td class="checkbox-col"><input type="checkbox" class="sc-checkbox" aria-label="Select ' + n + '" data-app-id="' + esc(app.id) + '"'
          + (selectedIds.has(app.id) ? ' checked' : '') + '></td>'
        + '<td><div class="as-stack">'
          + '<button type="button" class="applicant-link as-stack-title" data-action="open-drawer" data-app-id="' + esc(app.id) + '">' + n + '</button>'
          + '<span class="text-muted fs-sm">' + esc(app.email || '') + '</span>'
        + '</div></td>'
        + '<td>' + AdminApplicant.renderRolePills(app.roles || []) + '</td>'
        + '<td><div class="sc-why">' + why + '</div></td>'
        + '<td>' + AdminApplicant.renderExperienceCell(app.experience) + '</td>'
        + '<td class="text-muted fs-sm">' + fmtD(app.createdAt) + '</td>'
        + '<td class="sc-actions">'
          + '<button class="btn btn-ghost btn-sm" data-action="open-drawer" data-app-id="' + esc(app.id) + '">View CV</button>'
          + '<button class="btn btn-ghost btn-sm" data-action="keep-one" data-app-id="' + esc(app.id) + '">Keep</button>'
          + '<button class="btn btn-danger-quiet btn-sm" data-action="reject-one" data-app-id="' + esc(app.id) + '">Reject</button>'
        + '</td>'
        + '</tr>';
    }).join('');
    updateBulkBar();
  }

  function updateBulkBar() {
    document.getElementById('sc-bulk-count').textContent = selectedIds.size;
    document.getElementById('sc-bulk-bar').classList.toggle('visible', selectedIds.size > 0);
    var all = document.getElementById('sc-select-all');
    var shown = visibleRows();
    all.checked = shown.length > 0 && shown.every(function (r) { return selectedIds.has(r.id); });
  }

  // ── Decisions ────────────────────────────────────────────
  function plural(n) { return n + (n === 1 ? ' applicant' : ' applicants'); }

  async function reject(ids, btn) {
    if (!ids.length) return;
    var ok = await AdminCore.confirm(
      'Reject ' + plural(ids.length) + '?\n\nThey move to the rejected pile in Pipeline. No email is sent.',
      { ok: 'Reject ' + ids.length, danger: true });
    if (!ok) return;
    try {
      var data = await AdminCore.withLoading(btn, function () {
        return fetch_(API + '/screening/reject', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids })
        });
      });
      toast(plural(data.rejected) + ' rejected', 'success');
      ids.forEach(function (id) { selectedIds.delete(id); });
      await load();
    } catch (e) {
      toast('Reject failed: ' + e.message, 'error');
    }
  }

  async function keep(ids, btn) {
    if (!ids.length) return;
    try {
      var data = await AdminCore.withLoading(btn, function () {
        return fetch_(API + '/screening/keep', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids })
        });
      });
      toast(plural(data.kept) + ' kept: back in Pipeline', 'success');
      ids.forEach(function (id) { selectedIds.delete(id); });
      await load();
    } catch (e) {
      toast('Keep failed: ' + e.message, 'error');
    }
  }

  async function readCvs(btn) {
    var count = parseInt(btn.dataset.count || '0', 10);
    if (!count) return;
    var ok = await AdminCore.confirm(
      'Claude will read ' + count + (count === 1 ? ' CV' : ' CVs') + ' still in Pipeline. '
      + 'It costs about 5p a CV on the Anthropic account. Any it flags come here for you to decide.',
      { ok: 'Read ' + count + (count === 1 ? ' CV' : ' CVs') });
    if (!ok) return;
    try {
      var data = await AdminCore.withLoading(btn, function () { return fetch_(API + '/run', { method: 'POST' }); });
      toast('Reading ' + data.queued + (data.queued === 1 ? ' CV' : ' CVs'), 'success');
      await load();
    } catch (e) {
      toast('Couldn\'t start: ' + e.message, 'error');
    }
  }

  // ── Events ───────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action;
    if (action === 'reject-one')  return reject([el.dataset.appId], el);
    if (action === 'keep-one')    return keep([el.dataset.appId], el);
    if (action === 'bulk-reject') return reject(Array.from(selectedIds), el);
    if (action === 'bulk-keep')   return keep(Array.from(selectedIds), el);
    if (action === 'bulk-clear')  { selectedIds.clear(); return render(); }
    if (action === 'reject-all')  return reject(visibleRows().map(function (r) { return r.id; }), el);
    if (action === 'read-cvs')    return readCvs(el);
  });

  document.addEventListener('change', function (e) {
    var cb = e.target.closest('.sc-checkbox');
    if (cb) {
      if (cb.checked) selectedIds.add(cb.dataset.appId); else selectedIds.delete(cb.dataset.appId);
      return updateBulkBar();
    }
    if (e.target.id === 'sc-select-all') {
      visibleRows().forEach(function (r) {
        if (e.target.checked) selectedIds.add(r.id); else selectedIds.delete(r.id);
      });
      return render();
    }
    if (e.target.id === 'sc-filter-flag') {
      filters.flag = e.target.value;
      return render();
    }
  });

  document.getElementById('sc-filter-search').addEventListener('input', AdminCore.debounce(function (e) {
    filters.search = e.target.value.trim();
    render();
  }, 200));

  // ── Init ─────────────────────────────────────────────────
  async function init() {
    AdminCore.onRefresh(load);
    await Promise.all([
      load(),
      // The drawer lists the groups, so it waits for them. A decision made in it
      // (reject, keep moving them on) reloads the list.
      AdminGroups.load().then(function () { return AdminApplicant.init({ onChange: load }); })
    ]);
  }

  init();
}());
