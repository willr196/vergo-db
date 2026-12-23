/**
 * admin-pay-run.js: the weekly pay run. Pick a week (Monday to Sunday), see
 * each person's worked, unpaid shifts and what they still owe, then "Mark
 * employee paid" for one person (in full or in part) or the ticked shifts.
 *
 * Opens on last week, the usual week to pay. Shifts still waiting on a
 * timesheet are not payable yet and are listed above the run, as are unpaid
 * shifts left over from earlier weeks.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;

  var run = null;
  var ticked = new Set();
  var seq = 0;

  function el(id) { return document.getElementById(id); }

  function lastWeek() { return P.addDays(P.mondayOf(P.todayLondon()), -7); }

  function weekFromUrl() {
    var w = new URLSearchParams(window.location.search).get('weekStart');
    return w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? P.mondayOf(w) : lastWeek();
  }

  var weekStart = weekFromUrl();

  function setWeek(monday) {
    weekStart = P.mondayOf(monday);
    var url = new URL(window.location.href);
    url.searchParams.set('weekStart', weekStart);
    window.history.replaceState(null, '', url.toString());
    load();
  }

  async function load() {
    var mine = ++seq;
    el('week-date').value = weekStart;
    el('week-label').innerHTML = P.day(weekStart) + ' to ' + P.day(P.addDays(weekStart, 6));
    try {
      var data = await AdminCore.fetchJSON('/api/v1/ops/pay-run?weekStart=' + encodeURIComponent(weekStart));
      if (mine !== seq) return;
      run = data;
      // Everything payable starts ticked; untick anyone not being paid this time.
      ticked = new Set();
      run.people.forEach(function (p) { p.shifts.forEach(function (s) { ticked.add(s.id); }); });
      render();
    } catch (e) {
      el('run-body').innerHTML = '<div class="empty-state">Failed to load: ' + esc(e.message) + '</div>';
    }
  }

  function render() {
    el('k-total').textContent = P.fromPence(P.pence(run.owed));
    el('k-people').textContent = run.people.length;
    el('k-shifts').textContent = run.shiftCount;

    var notices = [];
    if (run.trackingStartsOn && run.trackingStartsOn > run.weekStart) {
      notices.push('<div class="pay-notice">Pay counts shifts from <strong>' + P.day(run.trackingStartsOn) + '</strong>, so shifts before it are not in this run. Change it on <a href="/admin-staff-pay">Staff</a>.</div>');
    }
    if (run.awaitingTimesheet.length) {
      notices.push('<div class="pay-notice"><strong>Waiting on timesheets:</strong> '
        + run.awaitingTimesheet.map(function (w) {
          return '<a href="/admin-staff-profile?id=' + encodeURIComponent(w.staffId) + '">' + esc(w.name) + '</a>' + (w.count > 1 ? ' (' + w.count + ')' : '');
        }).join(', ')
        + '. These shifts are paid once the timesheet is approved: <a href="/ops#/timesheets">Ops timesheets</a> or the person\'s profile.</div>');
    }
    if (run.earlierUnpaid.count) {
      notices.push('<div class="pay-notice"><strong>' + run.earlierUnpaid.count + ' worked shift' + (run.earlierUnpaid.count === 1 ? '' : 's') + ' from earlier weeks still unpaid</strong> (' + esc(P.fromPence(P.pence(run.earlierUnpaid.total))) + '): '
        + run.earlierUnpaid.weeks.map(function (w) { return '<a href="#" data-goto="' + esc(w) + '">w/c ' + P.day(w) + '</a>'; }).join(', ') + '</div>');
    }
    el('run-notices').innerHTML = notices.join('');

    if (!run.people.length) {
      el('run-body').innerHTML = '<div class="as-table-wrap"><div class="empty-state">Nothing to pay for this week.</div></div>';
      syncBar();
      return;
    }

    el('run-body').innerHTML = run.people.map(function (p) {
      return '<div class="as-table-wrap pay-person" data-person="' + esc(p.staff.id) + '">'
        + '<div class="pay-person-head">'
        + '<label class="as-check"><input type="checkbox" data-person-box="' + esc(p.staff.id) + '"> <span><strong><a class="detail-link" href="/admin-staff-profile?id=' + encodeURIComponent(p.staff.id) + '">' + esc(p.staff.name) + '</a></strong>'
        + (p.staff.payrollReference ? ' <span class="text-muted fs-sm">payroll ref ' + esc(p.staff.payrollReference) + '</span>' : '') + '</span></label>'
        + '<span class="as-row-actions"><span class="text-muted fs-sm">' + p.shifts.length + ' shift' + (p.shifts.length === 1 ? '' : 's') + ', ' + esc(String(p.hours)) + 'h paid · </span>'
        + (P.pence(p.paidSoFar) > 0 ? '<span class="text-muted fs-sm">' + P.money(p.paidSoFar) + ' paid so far · </span>' : '')
        + '<strong class="pay-owed">' + P.money(p.owed) + '</strong>'
        + ' <button class="btn btn-ghost btn-sm" data-pay-person="' + esc(p.staff.id) + '">Mark employee paid</button></span>'
        + '</div>'
        + '<table class="as-cards"><thead><tr><th class="checkbox-col"></th><th>Date</th><th>Job</th><th>Role</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th></tr></thead><tbody>'
        + p.shifts.map(function (s) {
          return '<tr>'
            + '<td class="checkbox-col"><input type="checkbox" data-shift="' + esc(s.id) + '" aria-label="Pay ' + esc(p.staff.name) + ' for ' + esc(s.date) + '"></td>'
            + '<td>' + P.day(s.date) + '</td>'
            + '<td>' + P.jobCell(s) + '</td>'
            + '<td>' + esc(s.role || '-') + '</td>'
            + '<td class="num">' + P.hoursCell(s) + '</td>'
            + '<td class="num">' + P.rate(s.payRate) + '</td>'
            + '<td class="num">' + P.money(s.pay) + P.nightNote(s) + (P.pence(s.paidSoFar) > 0 ? '<div class="text-muted fs-sm">' + P.money(s.paidSoFar) + ' paid, ' + P.money(s.owed) + ' owed</div>' : '') + '</td>'
            + '</tr>';
        }).join('')
        + '</tbody></table></div>';
    }).join('');
    document.querySelectorAll('#run-body table').forEach(AdminCore.labelCards);
    syncBoxes();
  }

  function shiftById(id) {
    for (var i = 0; i < run.people.length; i++) {
      var s = run.people[i].shifts.filter(function (x) { return x.id === id; })[0];
      if (s) return s;
    }
    return null;
  }

  function syncBoxes() {
    document.querySelectorAll('[data-shift]').forEach(function (box) { box.checked = ticked.has(box.dataset.shift); });
    run.people.forEach(function (p) {
      var box = document.querySelector('[data-person-box="' + p.staff.id + '"]');
      if (!box) return;
      var n = p.shifts.filter(function (s) { return ticked.has(s.id); }).length;
      box.checked = n === p.shifts.length;
      box.indeterminate = n > 0 && n < p.shifts.length;
    });
    syncBar();
  }

  function syncBar() {
    var total = 0;
    ticked.forEach(function (id) { var s = shiftById(id); if (s) total += P.pence(s.owed); });
    el('run-bar').classList.toggle('d-none', !run || !run.people.length);
    el('run-selection').innerHTML = '<strong>' + ticked.size + '</strong> shift' + (ticked.size === 1 ? '' : 's') + ' ticked · <strong>' + esc(P.fromPence(total)) + '</strong>';
    el('run-mark-paid').disabled = ticked.size === 0;
    return total;
  }

  el('run-body').addEventListener('change', function (e) {
    var shift = e.target.closest('[data-shift]');
    if (shift) {
      if (shift.checked) ticked.add(shift.dataset.shift); else ticked.delete(shift.dataset.shift);
    }
    var person = e.target.closest('[data-person-box]');
    if (person) {
      var p = run.people.filter(function (x) { return x.staff.id === person.dataset.personBox; })[0];
      p.shifts.forEach(function (s) { if (person.checked) ticked.add(s.id); else ticked.delete(s.id); });
    }
    syncBoxes();
  });

  el('run-mark-paid').addEventListener('click', function () {
    var ids = Array.from(ticked);
    P.openMarkPaid({ ids: ids, totalPence: syncBar(), defaultReference: 'Pay run w/c ' + weekStart, onDone: load });
  });

  el('week-date').addEventListener('change', function () { if (el('week-date').value) setWeek(el('week-date').value); });

  document.addEventListener('click', function (e) {
    var goto = e.target.closest('[data-goto]');
    if (goto) { e.preventDefault(); setWeek(goto.dataset.goto); return; }
    var wk = e.target.closest('[data-week]');
    if (wk) { setWeek(wk.dataset.week === 'last' ? lastWeek() : P.addDays(weekStart, Number(wk.dataset.week))); return; }
    var one = e.target.closest('[data-pay-person]');
    if (one && run) {
      var p = run.people.filter(function (x) { return x.staff.id === one.dataset.payPerson; })[0];
      var mine = p.shifts.filter(function (s) { return ticked.has(s.id); });
      if (!mine.length) mine = p.shifts;
      P.openMarkPaid({
        ids: mine.map(function (s) { return s.id; }),
        totalPence: mine.reduce(function (t, s) { return t + P.pence(s.owed); }, 0),
        staffId: p.staff.id, staffName: p.staff.name, periodStart: run.weekStart, periodEnd: run.weekEnd,
        defaultReference: 'Pay run w/c ' + weekStart, onDone: load,
      });
      return;
    }
    var a = e.target.closest('[data-action]');
    if (!a || !run) return;
    if (a.dataset.action === 'select-all') { run.people.forEach(function (p) { p.shifts.forEach(function (s) { ticked.add(s.id); }); }); syncBoxes(); }
    if (a.dataset.action === 'select-none') { ticked.clear(); syncBoxes(); }
    if (a.dataset.action === 'export-csv') {
      var lines = [];
      run.people.forEach(function (p) {
        p.shifts.forEach(function (s) {
          lines.push({
            Name: p.staff.name, 'Payroll ref': p.staff.payrollReference || '', Date: s.date, Job: s.job ? s.job.reference : '',
            Client: s.job ? s.job.client || '' : '', Role: s.role || '', Hours: s.hours, 'Paid hours': s.paidHours, Rate: s.payRate,
            'Night hours': s.nightHours, 'Night pay': s.nightPay, Pay: s.pay,
            'Paid so far': s.paidSoFar, Owed: s.owed,
          });
        });
      });
      if (lines.length) AdminCore.exportCSV(lines, 'pay-run-' + weekStart);
    }
  });

  load().then(AdminCore.stampUpdated);
  AdminCore.onRefresh(function () { return load(); });
}());
