/**
 * admin-staff-pay.js: Shifts & pay. Everyone on the Ops roster with their
 * usual rate, what they are owed now and their next shift. A row opens the
 * person's profile (admin-staff-profile).
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;

  var rows = [];
  var sort = { col: 'name', dir: 'asc' };
  var seq = 0;

  function el(id) { return document.getElementById(id); }

  async function load() {
    var mine = ++seq;
    var params = new URLSearchParams();
    var search = el('filter-search').value.trim();
    if (search) params.set('search', search);
    params.set('show', el('filter-show').value);
    try {
      var data = await AdminCore.fetchJSON('/api/v1/ops/staff-pay?' + params.toString());
      if (mine !== seq) return;
      rows = data.staff || [];
      renderTracking(data.trackingStartsOn);
      el('stat-owed').textContent = P.fromPence(P.pence(data.owedNow));
      el('stat-people').textContent = rows.filter(function (r) { return P.pence(r.owedNow) > 0; }).length;
      var label = el('as-refresh-label');
      if (label) label.textContent = 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      render();
    } catch (e) {
      el('staff-body').innerHTML = '<tr><td colspan="4" class="empty-state">Failed to load: ' + esc(e.message) + '</td></tr>';
    }
  }

  // ── Pay tracking start ──────────────────────────────────
  // Starting afresh never deletes anything: shifts before the date stay on
  // record in Ops and are left out of pay here, on profiles and in the pay run.
  function renderTracking(start) {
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
      AdminCore.notify(value ? 'Pay now counts shifts from ' + value : 'Pay now counts every shift', 'success');
      load();
    } catch (e) {
      AdminCore.notify('Could not save: ' + e.message, 'error');
    }
  }

  el('tracking-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var value = el('tracking-date').value;
    if (!value) { AdminCore.notify('Pick a date first.', 'error'); return; }
    saveTracking(value);
  });
  el('tracking-clear').addEventListener('click', function () { saveTracking(null); });

  function sortKey(r) {
    if (sort.col === 'payRate') return r.payRate == null ? -1 : P.pence(r.payRate);
    if (sort.col === 'owedNow') return P.pence(r.owedNow);
    if (sort.col === 'nextShift') return r.nextShift || '9999-12-31';
    return (r.name || '').toLowerCase();
  }

  function visible() {
    var list = rows.slice();
    if (el('filter-owed').value === 'owed') list = list.filter(function (r) { return P.pence(r.owedNow) > 0; });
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
      el('staff-body').innerHTML = '<tr><td colspan="4" class="empty-state">No staff match these filters</td></tr>';
      return;
    }
    el('staff-body').innerHTML = list.map(function (r) {
      var owed = P.pence(r.owedNow) > 0
        ? '<span class="pay-owed">' + P.money(r.owedNow) + '</span><div class="text-muted fs-sm">' + r.owedShifts + ' shift' + (r.owedShifts === 1 ? '' : 's') + '</div>'
        : '<span class="text-muted">£0.00</span>';
      var inactive = r.activeStatus !== 'ACTIVE' ? ' <span class="badge badge-muted">' + esc(r.activeStatus === 'LEFT' ? 'Left' : 'Inactive') + '</span>' : '';
      return '<tr class="pay-row" tabindex="0" data-id="' + esc(r.id) + '">'
        + '<td><div class="as-stack"><strong>' + esc(r.name) + '</strong>' + inactive + '<span class="text-muted fs-sm">' + esc(r.email || '') + '</span></div></td>'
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
  el('filter-show').addEventListener('change', load);
  el('filter-owed').addEventListener('change', render);
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-action]');
    if (!a) return;
    if (a.dataset.action === 'reload') load();
    if (a.dataset.action === 'import') openImport();
    if (a.dataset.action === 'export-csv') {
      AdminCore.exportCSV(visible().map(function (r) {
        return { Name: r.name, Email: r.email || '', 'Usual rate': r.payRate || '', 'Owed now': r.owedNow, 'Shifts owed': r.owedShifts, 'Next shift': r.nextShift || '' };
      }), 'staff-pay-' + P.todayLondon());
    }
  });

  // ── Import past shifts ──────────────────────────────────
  // Preview first: the server matches each line to a client and a worker and
  // says what it will do; Import sends the same text again with commit.

  var RESULT = {
    import: ['Will import', 'badge-HIRED'], duplicate: ['Already in, skipped', 'badge-muted'],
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
      : '<strong>' + s.toImport + ' to import</strong> onto ' + s.jobs + ' Ops booking' + (s.jobs === 1 ? '' : 's') + ', ' + P.money(s.pay) + ' of pay: '
        + s.paid + ' paid, ' + s.unpaid + ' unpaid (' + P.money(s.owed) + ' will show as owed).';
    var notes = [];
    if (s.duplicates) notes.push(s.duplicates + ' already in');
    if (s.leftOut) notes.push(s.leftOut + ' left out (no matching worker or client)');
    if (s.errors) notes.push('<span class="text-error">' + s.errors + ' with errors: fix them to import</span>');
    if (s.beforeTracking) notes.push(s.beforeTracking + ' dated before "Count shifts from", so stored but not counted in pay');
    var rowsHtml = d.lines.map(function (l) {
      var r = RESULT[l.result] || [l.result, 'badge-muted'];
      var shown = d.committed && l.result === 'import' ? 'Imported' : r[0];
      return '<tr><td class="text-muted">' + l.line + '</td><td class="nowrap">' + (/^\d{4}-\d{2}-\d{2}$/.test(l.date) ? P.day(l.date) : esc(l.date)) + '</td>'
        + '<td>' + esc(l.workerName) + (l.matchedAs && l.matchedAs.toLowerCase() !== l.workerName.toLowerCase() ? '<div class="text-muted fs-sm">&rarr; ' + esc(l.matchedAs) + '</div>' : '') + '</td>'
        + '<td class="num">' + (l.hours == null ? '-' : esc(String(l.hours))) + '</td>'
        + '<td class="num">' + (l.payRate == null ? '-' : P.rate(String(l.payRate.toFixed(2)))) + '</td>'
        + '<td class="num">' + P.money(l.pay) + '</td>'
        + '<td class="nowrap">' + (l.paidOn ? P.day(l.paidOn) : '<span class="text-muted">Unpaid</span>') + '</td>'
        + '<td><span class="badge ' + r[1] + '">' + esc(shown) + '</span>' + (l.detail ? '<div class="text-muted fs-sm">' + esc(l.detail) + '</div>' : '') + '</td></tr>';
    }).join('');
    el('import-preview').innerHTML = '<div class="pay-import-summary"><div>' + head + '</div>' + (notes.length ? '<div class="text-muted">' + notes.join(' · ') + '</div>' : '') + '</div>'
      + '<div class="pay-import-table"><table><thead><tr><th>Line</th><th>Date</th><th>Worker</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th><th>Paid</th><th>Result</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
    el('import-go').disabled = d.committed || !s.toImport || s.errors > 0;
  }

  async function sendImport(commit) {
    var csv = el('import-csv').value;
    if (!csv.trim()) { AdminCore.notify('Choose a CSV file or paste one first.', 'error'); return; }
    var btn = el(commit ? 'import-go' : 'import-check');
    btn.disabled = true;
    try {
      var d = await AdminCore.fetchJSON('/api/v1/ops/staff-pay/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv: csv, commit: commit }),
      });
      renderImport(d);
      if (commit) { AdminCore.notify('Imported ' + d.created + ' shifts', 'success'); load(); }
    } catch (e) {
      AdminCore.notify((commit ? 'Could not import: ' : 'Could not preview: ') + e.message, 'error');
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

  AdminCore.checkAuth().then(function (s) { if (s) load(); });
}());
