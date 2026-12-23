/**
 * admin-staff-pay.js: Staff. Everyone on the Ops roster: their roles, whether
 * they can be booked (and what is missing if not), documents sent back to
 * check, usual rate, what they are owed and their next shift. A row opens the
 * person's profile (admin-staff-profile), where everything about them is done.
 * People hired in the pipeline but never sent a login are listed above, since
 * they are not on the roster until they are.
 *
 * The one staff list: the Ops roster's filters (right to work, agreement,
 * pension...) are under More filters, and /ops#/workers links land here with
 * theirs. Add person and Login link are here too. Filters live in the URL.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;

  var rows = [];
  var sort = { col: 'name', dir: 'asc' };
  var seq = 0;

  function el(id) { return document.getElementById(id); }
  function moreFields() { return [].slice.call(document.querySelectorAll('#more-filters [data-filter]')); }

  async function load() {
    var mine = ++seq;
    var params = new URLSearchParams();
    var search = el('filter-search').value.trim();
    if (search) params.set('search', search);
    params.set('show', el('filter-show').value);
    var extra = 0;
    moreFields().forEach(function (f) {
      var v = f.value.trim();
      if (v) { params.set(f.dataset.filter, v); extra++; }
    });
    el('more-count').textContent = extra ? '(' + extra + ' on)' : '';
    var only = el('filter-owed').value;
    var shown = new URLSearchParams(params);
    if (only) shown.set('only', only);
    if (shown.get('show') === 'active') shown.delete('show');
    history.replaceState(null, '', location.pathname + (shown.toString() ? '?' + shown.toString() : ''));
    try {
      var data = await AdminCore.fetchJSON('/api/v1/ops/staff-pay?' + params.toString());
      if (mine !== seq) return;
      rows = data.staff || [];
      renderTracking(data.trackingStartsOn);
      renderHired(data.notOnRoster || []);
      var owedPeople = rows.filter(function (r) { return P.pence(r.owedNow) > 0; }).length;
      el('stat-owed').textContent = P.fromPence(P.pence(data.owedNow));
      el('stat-people').textContent = owedPeople ? owedPeople + (owedPeople === 1 ? ' person' : ' people') + ', worked and unpaid' : 'Worked, not yet paid';
      el('stat-not-ready').textContent = rows.filter(notReady).length;
      var toCheck = rows.reduce(function (n, r) { return n + (r.docsToCheck || 0); }, 0);
      var waiting = rows.reduce(function (n, r) { return n + (r.docsWaiting || 0); }, 0);
      el('stat-docs').textContent = toCheck;
      el('stat-docs-sub').textContent = waiting ? waiting + ' more asked for, not sent yet' : 'Sent back by staff';
      var label = el('as-refresh-label');
      if (label) label.textContent = 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      render();
    } catch (e) {
      el('staff-body').innerHTML = '<tr><td colspan="6" class="empty-state">Failed to load: ' + esc(e.message) + '</td></tr>';
    }
  }

  // ── Pay tracking start ──────────────────────────────────
  // Starting afresh never deletes anything: shifts before the date stay on
  // record in Ops and are left out of pay here, on profiles and in the pay run.
  function renderTracking(start) {
    el('tracking-summary').textContent = start ? 'Pay counts shifts from ' + P.day(start) + '. Change' : 'Pay counts every shift. Change';
    el('tracking-date').value = start || '';
    el('tracking-clear').classList.toggle('d-none', !start);
    el('tracking-text').innerHTML = start
      ? 'Pay counts shifts from <strong>' + P.day(start) + '</strong>. Earlier shifts stay on record in Ops but are left out of pay here, on profiles and in the pay run.'
      : 'Every shift counts. Pick a date to start afresh: earlier shifts stay on record in Ops but are left out of pay.';
  }

  async function saveTracking(value) {
    try {
      await AdminCore.fetchJSON('/api/v1/ops/settings/payTrackingStartsOn', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: value }),
      });
      AdminCore.toast(value ? 'Pay now counts shifts from ' + value : 'Pay now counts every shift', 'success');
      load();
    } catch (e) {
      AdminCore.toast('Could not save: ' + e.message, 'error');
    }
  }

  el('tracking-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var value = el('tracking-date').value;
    if (!value) { AdminCore.toast('Pick a date first.', 'error'); return; }
    saveTracking(value);
  });
  el('tracking-clear').addEventListener('click', function () { saveTracking(null); });

  // ── Hired, no login yet ─────────────────────────────────

  function renderHired(list) {
    el('hired-section').classList.toggle('d-none', !list.length);
    el('hired-title').textContent = 'Hired, no login yet (' + list.length + ')';
    el('hired-list').innerHTML = list.map(function (h) {
      return '<div class="pay-ask"><div><div class="pay-ask-title">' + esc(h.name) + '</div>'
        + '<div class="pay-ask-meta">' + esc(h.email) + (h.phone ? ' · ' + esc(h.phone) : '') + ' · hired ' + AdminCore.formatDate(h.hiredAt) + '</div></div>'
        + '<div class="pay-ask-actions"><button type="button" class="btn btn-primary btn-sm" data-send-login="' + esc(h.applicationId) + '">Send login</button></div></div>';
    }).join('');
    AdminCore.foldList(el('hired-list'), 3, 'hired');
  }

  el('hired-list').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-send-login]');
    if (!b) return;
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again to email them'; return; }
    b.disabled = true;
    try {
      var out = await AdminCore.fetchJSON('/api/v1/applications/' + encodeURIComponent(b.dataset.sendLogin) + '/roster-approval-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      AdminCore.toast((out && out.message) || 'Login sent. They are on the list now.', 'success');
      load();
    } catch (err) {
      AdminCore.toast('Could not send the login: ' + err.message, 'error');
      b.disabled = false;
    }
  });

  function notReady(r) { return r.activeStatus === 'ACTIVE' && !r.ready; }

  function sortKey(r) {
    if (sort.col === 'ready') return (r.ready ? 1 : 0) * 100 + Math.min(99, (r.missing || []).length) * -1;
    if (sort.col === 'payRate') return r.payRate == null ? -1 : P.pence(r.payRate);
    if (sort.col === 'owedNow') return P.pence(r.owedNow);
    if (sort.col === 'nextShift') return r.nextShift || '9999-12-31';
    return (r.name || '').toLowerCase();
  }

  function visible() {
    var list = rows.slice();
    var only = el('filter-owed').value;
    if (only === 'owed') list = list.filter(function (r) { return P.pence(r.owedNow) > 0; });
    if (only === 'not-ready') list = list.filter(notReady);
    if (only === 'docs') list = list.filter(function (r) { return r.docsToCheck > 0; });
    document.querySelectorAll('[data-only]').forEach(function (c) { c.classList.toggle('is-on', c.dataset.only === only); });
    list.sort(function (a, b) {
      var x = sortKey(a), y = sortKey(b);
      var c = x < y ? -1 : x > y ? 1 : 0;
      return sort.dir === 'asc' ? c : -c;
    });
    return list;
  }

  function render() {
    var list = visible();
    el('staff-count').textContent = list.length + (list.length === 1 ? ' person' : ' people');
    document.querySelectorAll('th[data-sort]').forEach(function (th) {
      var icon = th.querySelector('.sort-icon');
      if (icon) icon.innerHTML = th.dataset.sort === sort.col ? (sort.dir === 'asc' ? '&#9650;' : '&#9660;') : '&#8597;';
    });
    if (!list.length) {
      el('staff-body').innerHTML = '<tr><td colspan="6" class="empty-state">No staff match these filters</td></tr>';
      return;
    }
    el('staff-body').innerHTML = list.map(function (r) {
      var owed = P.pence(r.owedNow) > 0
        ? '<span class="pay-owed">' + P.money(r.owedNow) + '</span><div class="text-muted fs-sm">' + r.owedShifts + ' shift' + (r.owedShifts === 1 ? '' : 's') + '</div>'
        : '<span class="text-muted">£0.00</span>';
      var inactive = r.activeStatus !== 'ACTIVE' ? ' <span class="badge badge-muted">' + esc(r.activeStatus === 'LEFT' ? 'Left' : 'Inactive') + '</span>' : '';
      var missing = r.missing || [];
      var ready = r.activeStatus !== 'ACTIVE'
        ? '<span class="text-muted">-</span>'
        : r.ready
          ? '<span class="badge badge-success">Ready</span>'
          : '<div class="as-stack"><span class="badge badge-warning" title="' + esc(missing.join('\n')) + '">' + missing.length + ' to sort</span>'
            + '<span class="pay-missing">' + esc(missing[0] || '') + (missing.length > 1 ? ' +' + (missing.length - 1) + ' more' : '') + '</span></div>';
      var docs = r.docsToCheck
        ? '<span class="badge badge-success" title="Documents sent back to check">' + r.docsToCheck + ' to check</span>'
        : r.docsWaiting ? '<span class="text-muted fs-sm" title="Asked for, not sent yet">' + r.docsWaiting + ' asked</span>' : '';
      return '<tr class="pay-row" tabindex="0" data-id="' + esc(r.id) + '">'
        + '<td><div class="as-stack"><strong>' + esc(r.name) + '</strong>' + inactive + '<span class="text-muted fs-sm">' + (r.workerRef ? '<span class="staff-ref">' + esc(r.workerRef) + '</span> · ' : '') + esc(r.email || '') + '</span></div></td>'
        + '<td class="pay-roles">' + esc((r.roles || []).join(', ')) + '</td>'
        + '<td><div class="as-stack">' + ready + docs + '</div></td>'
        + '<td class="num">' + P.rate(r.payRate) + '</td>'
        + '<td class="num">' + owed + '</td>'
        + '<td>' + (r.nextShift ? P.day(r.nextShift) : '<span class="text-muted">None booked</span>') + '</td>'
        + '</tr>';
    }).join('');
  }

  function open(id) { window.location.href = '/admin-staff-profile?id=' + encodeURIComponent(id); }

  el('staff-body').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-id]');
    if (tr) open(tr.dataset.id);
  });
  el('staff-body').addEventListener('keydown', function (e) {
    var tr = e.target.closest('tr[data-id]');
    if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(tr.dataset.id); }
  });
  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    th.style.cursor = 'pointer';
    th.addEventListener('click', function () {
      var col = th.dataset.sort;
      sort = { col: col, dir: sort.col === col && sort.dir === 'asc' ? 'desc' : (col === 'owedNow' ? 'desc' : 'asc') };
      render();
    });
  });

  var timer = null;
  el('filter-search').addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(load, 250); });
  moreFields().forEach(function (f) {
    f.addEventListener(f.type === 'text' ? 'input' : 'change', function () { clearTimeout(timer); timer = setTimeout(load, f.type === 'text' ? 300 : 0); });
  });
  el('more-clear').addEventListener('click', function () { moreFields().forEach(function (f) { f.value = ''; }); load(); });
  el('filter-show').addEventListener('change', load);
  el('filter-owed').addEventListener('change', render);
  document.querySelectorAll('[data-only]').forEach(function (card) {
    card.addEventListener('click', function () {
      el('filter-owed').value = el('filter-owed').value === card.dataset.only ? '' : card.dataset.only;
      render();
    });
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-action]');
    if (!a) return;
    if (a.dataset.action === 'reload') load();
    if (a.dataset.action === 'import') openImport();
    if (a.dataset.action === 'export-csv') {
      AdminCore.exportCSV(visible().map(function (r) {
        return {
          Name: r.name, Email: r.email || '', Phone: r.phone || '', Roles: (r.roles || []).join(', '), Status: r.activeStatus,
          'Ready to book': r.ready ? 'Yes' : 'No', 'To sort': (r.missing || []).join('; '),
          'Usual rate': r.payRate || '', 'Owed now': r.owedNow, 'Shifts owed': r.owedShifts, 'Next shift': r.nextShift || '',
        };
      }), 'staff-' + P.todayLondon());
    }
  });

  // ── Import past shifts ──────────────────────────────────
  // Preview first: the server matches each line to a client and a worker and
  // says what it will do; Import sends the same text again with commit.

  var RESULT = {
    import: ['Will import', 'badge-HIRED'], update: ['Will fill in', 'badge-REVIEWING'], duplicate: ['Already in, skipped', 'badge-muted'],
    no_worker: ['Left out', 'badge-warning'], no_client: ['Left out', 'badge-warning'], error: ['Error', 'badge-REJECTED'],
  };

  function openImport() {
    el('import-preview').innerHTML = '';
    el('import-go').disabled = true;
    el('import-modal').classList.remove('d-none');
    el('import-csv').focus();
  }
  function closeImport() { el('import-modal').classList.add('d-none'); }

  function renderImport(d) {
    var s = d.summary;
    var head = d.committed
      ? '<strong>Imported ' + d.created + ' shift' + (d.created === 1 ? '' : 's') + '</strong> onto ' + d.jobs.length + ' Ops booking' + (d.jobs.length === 1 ? '' : 's') + '.'
        + (d.updated ? ' Filled in ' + d.updated + ' already in.' : '')
        + (d.updateSkipped && d.updateSkipped.length ? ' <span class="text-error">' + d.updateSkipped.length + ' not filled in: ' + esc(d.updateSkipped[0].reason) + '</span>' : '')
      : '<strong>' + s.toImport + ' to import</strong> onto ' + s.jobs + ' Ops booking' + (s.jobs === 1 ? '' : 's') + ', ' + P.money(s.pay) + ' of pay: '
        + s.paid + ' paid, ' + s.unpaid + ' unpaid (' + P.money(s.owed) + ' will show as owed).';
    var notes = [];
    if (s.updates) notes.push('<strong>' + s.updates + ' already in to fill in</strong> (times or paid date)');
    if (s.duplicates) notes.push(s.duplicates + ' already in');
    if (s.leftOut) notes.push(s.leftOut + ' left out (no matching worker or client)');
    if (s.errors) notes.push('<span class="text-error">' + s.errors + ' with errors: fix them to import</span>');
    if (s.beforeTracking) notes.push(s.beforeTracking + ' dated before "Count shifts from", so stored but not counted in pay');
    var rowsHtml = d.lines.map(function (l) {
      var r = RESULT[l.result] || [l.result, 'badge-muted'];
      var shown = d.committed && l.result === 'import' ? 'Imported' : d.committed && l.result === 'update' ? 'Filled in' : r[0];
      return '<tr><td class="text-muted">' + l.line + '</td><td class="nowrap">' + (/^\d{4}-\d{2}-\d{2}$/.test(l.date) ? P.day(l.date) : esc(l.date)) + '</td>'
        + '<td>' + esc(l.workerName) + (l.matchedAs && l.matchedAs.toLowerCase() !== l.workerName.toLowerCase() ? '<div class="text-muted fs-sm">&rarr; ' + esc(l.matchedAs) + '</div>' : '') + '</td>'
        + '<td class="num">' + (l.hours == null ? '-' : esc(String(l.hours))) + (l.start ? '<div class="text-muted fs-sm nowrap">' + esc(l.start) + '–' + esc(l.finish) + (l.breakMins ? ' −' + l.breakMins + 'm' : '') + '</div>' : '') + '</td>'
        + '<td class="num">' + (l.payRate == null ? '-' : P.rate(String(l.payRate.toFixed(2)))) + '</td>'
        + '<td class="num">' + P.money(l.pay) + '</td>'
        + '<td class="nowrap">' + (l.paidOn ? P.day(l.paidOn) : '<span class="text-muted">Unpaid</span>') + '</td>'
        + '<td><span class="badge ' + r[1] + '">' + esc(shown) + '</span>' + (l.detail ? '<div class="text-muted fs-sm">' + esc(l.detail) + '</div>' : '') + '</td></tr>';
    }).join('');
    el('import-preview').innerHTML = '<div class="pay-import-summary"><div>' + head + '</div>' + (notes.length ? '<div class="text-muted">' + notes.join(' · ') + '</div>' : '') + '</div>'
      + '<div class="pay-import-table"><table><thead><tr><th>Line</th><th>Date</th><th>Worker</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th><th>Paid</th><th>Result</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
    el('import-go').disabled = d.committed || !(s.toImport || s.updates) || s.errors > 0;
  }

  async function sendImport(commit) {
    var csv = el('import-csv').value;
    if (!csv.trim()) { AdminCore.toast('Choose a CSV file or paste one first.', 'error'); return; }
    var btn = el(commit ? 'import-go' : 'import-check');
    btn.disabled = true;
    try {
      var d = await AdminCore.fetchJSON('/api/v1/ops/staff-pay/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv: csv, commit: commit }),
      });
      renderImport(d);
      if (commit) { AdminCore.toast('Imported ' + d.created + ' shifts' + (d.updated ? ', filled in ' + d.updated : ''), 'success'); load(); }
    } catch (e) {
      AdminCore.toast((commit ? 'Could not import: ' : 'Could not preview: ') + e.message, 'error');
    } finally {
      if (!commit) btn.disabled = false;
    }
  }

  el('import-file').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    file.text().then(function (t) { el('import-csv').value = t; el('import-go').disabled = true; sendImport(false); });
  });
  el('import-csv').addEventListener('input', function () { el('import-go').disabled = true; });
  el('import-check').addEventListener('click', function () { sendImport(false); });
  el('import-go').addEventListener('click', function () { sendImport(true); });
  el('import-modal').addEventListener('click', function (e) {
    if (e.target === el('import-modal') || e.target.closest('[data-import-close]')) closeImport();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el('import-modal').classList.contains('d-none')) closeImport(); });

  // ── Add person and login links ──────────────────────────
  // Adding puts someone on the Ops roster (POST /api/v1/ops/workers), from an
  // existing account or new; their profile opens next.
  var addTimer;
  function openAdd(email) {
    el('add-form').reset();
    el('add-email').value = email || '';
    el('add-search').value = email || '';
    el('add-modal').classList.remove('d-none');
    findAccounts();
    el(email ? 'add-first' : 'add-search').focus();
  }
  function closeAdd() { el('add-modal').classList.add('d-none'); }
  async function addWorker(body) {
    var w = await AdminCore.fetchJSON('/api/v1/ops/workers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    location.href = '/admin-staff-profile?id=' + encodeURIComponent(w.id);
  }
  async function findAccounts() {
    var term = el('add-search').value.trim();
    var box = el('add-results');
    try {
      var list = await AdminCore.fetchJSON('/api/v1/ops/workers/candidates?search=' + encodeURIComponent(term));
      box.innerHTML = list.length
        ? '<ul class="pay-asks">' + list.slice(0, 8).map(function (u) {
            return '<li><span><strong>' + esc(u.firstName + ' ' + u.lastName) + '</strong> <span class="text-muted fs-sm">' + esc(u.email) + (u.removedAt ? ' · removed ' + esc(P.day(String(u.removedAt).slice(0, 10))) : '') + '</span></span>'
              + '<button type="button" class="btn btn-ghost btn-sm" data-add-user="' + esc(u.id) + '">' + (u.removedAt ? 'Add back' : 'Add') + '</button></li>';
          }).join('') + '</ul>'
        : '<p class="text-muted fs-sm">' + (term ? 'No account matches that isn\'t already on Staff.' : 'Type a name or email.') + '</p>';
    } catch (e) {
      box.innerHTML = '<p class="text-error fs-sm">Could not search: ' + esc(e.message) + '</p>';
    }
  }
  el('add-search').addEventListener('input', function () { clearTimeout(addTimer); addTimer = setTimeout(findAccounts, 250); });
  el('add-results').addEventListener('click', function (e) {
    var b = e.target.closest('[data-add-user]');
    if (!b) return;
    AdminCore.withLoading(b, function () { return addWorker({ userId: b.dataset.addUser }); }).catch(function (err) { AdminCore.toast(err.message, 'error'); });
  });
  el('add-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {};
    new FormData(el('add-form')).forEach(function (v, k) { v = String(v).trim(); if (v) body[k] = v; });
    AdminCore.withLoading(el('add-go'), function () { return addWorker(body); }).catch(function (err) { AdminCore.toast(err.message, 'error'); });
  });
  el('add-modal').addEventListener('click', function (e) {
    if (e.target === el('add-modal') || e.target.closest('[data-add-close]')) closeAdd();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el('add-modal').classList.contains('d-none')) closeAdd(); });
  document.querySelector('[data-action="add-person"]').addEventListener('click', function () { openAdd(''); });
  document.querySelector('[data-action="login-link"]').addEventListener('click', function () { AdminLoginLink.open(); });

  // Filters from the address: a link from Ops, the dashboard or a bookmark.
  (function fromUrl() {
    var q = new URLSearchParams(location.search);
    if (q.get('search')) el('filter-search').value = q.get('search');
    if (q.get('show') === 'all') el('filter-show').value = 'all';
    if (q.get('only')) el('filter-owed').value = q.get('only');
    var any = false;
    moreFields().forEach(function (f) { var v = q.get(f.dataset.filter); if (v) { f.value = v; any = true; } });
    if (any) el('more-filters').open = true;
    if (q.get('add') != null) openAdd(q.get('add'));
  }());

  load();
}());
