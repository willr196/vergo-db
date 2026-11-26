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
    if (a.dataset.action === 'export-csv') {
      AdminCore.exportCSV(visible().map(function (r) {
        return { Name: r.name, Email: r.email || '', 'Usual rate': r.payRate || '', 'Owed now': r.owedNow, 'Shifts owed': r.owedShifts, 'Next shift': r.nextShift || '' };
      }), 'staff-pay-' + P.todayLondon());
    }
  });

  AdminCore.checkAuth().then(function (s) { if (s) load(); });
}());
