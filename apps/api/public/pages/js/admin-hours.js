/**
 * admin-hours.js: People > Hours. Who worked in a date range, from the
 * Scheduling board and Ops, with the jobs that ran short of people logged.
 *
 * Reads /api/v1/ops/hours. Board shifts are written through the board's own
 * crew calls (/api/v1/scheduling/...): add someone to a job, change their
 * hours, take them off. An Ops shift has its times confirmed here
 * (POST /api/v1/ops/shifts/:id/times) and is marked paid, or the payment
 * undone (/api/v1/ops/shifts/mark-paid, mark-unpaid); anything else about it
 * is changed in Ops (the person's profile).
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;

  var data = null;
  var staff = null; // board people, for the pickers
  var open = new Set(); // people whose shifts are showing
  var seq = 0;

  function el(id) { return document.getElementById(id); }

  // ── Range ───────────────────────────────────────────────────────────────

  function monthStart(ymd) { return ymd.slice(0, 8) + '01'; }
  function monthEnd(ymd) {
    var p = ymd.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1], 0)).toISOString().slice(0, 10);
  }

  function preset(name) {
    var today = P.todayLondon();
    var mon = P.mondayOf(today);
    if (name === 'this-week') return [mon, P.addDays(mon, 6)];
    if (name === 'last-week') return [P.addDays(mon, -7), P.addDays(mon, -1)];
    if (name === 'last-month') { var prev = P.addDays(monthStart(today), -1); return [monthStart(prev), prev]; }
    if (name === 'year') return [today.slice(0, 4) + '-01-01', today.slice(0, 4) + '-12-31'];
    return [monthStart(today), monthEnd(today)];
  }

  function fromUrl() {
    var q = new URLSearchParams(window.location.search);
    var f = q.get('from'), t = q.get('to');
    var ok = /^\d{4}-\d{2}-\d{2}$/;
    return f && t && ok.test(f) && ok.test(t) && f <= t ? [f, t] : preset('this-month');
  }

  var range = fromUrl();

  function setRange(r) {
    range = r;
    var url = new URL(window.location.href);
    url.searchParams.set('from', r[0]);
    url.searchParams.set('to', r[1]);
    window.history.replaceState(null, '', url.toString());
    load();
  }

  // ── Load and draw ───────────────────────────────────────────────────────

  async function load() {
    var mine = ++seq;
    el('h-from').value = range[0];
    el('h-to').value = range[1];
    try {
      var d = await AdminCore.fetchJSON('/api/v1/ops/hours?from=' + range[0] + '&to=' + range[1]);
      if (mine !== seq) return;
      data = d;
      render();
    } catch (e) {
      el('people-body').innerHTML = '<div class="as-table-wrap"><div class="empty-state">Failed to load: ' + esc(e.message) + '</div></div>';
    }
  }

  /** The "Only" filter: what still needs doing on a shift. */
  function needs(s) {
    var only = el('h-only').value;
    if (!only) return true;
    if (s.source !== 'ops') return false;
    if (only === 'confirm') return !s.times && !s.disputed && s.state !== 'PAID';
    if (only === 'disputed') return s.disputed;
    return s.state !== 'PAID';
  }

  function matches(name) {
    var q = el('h-search').value.trim().toLowerCase();
    return !q || q.split(/\s+/).every(function (t) { return name.toLowerCase().indexOf(t) !== -1; });
  }

  function hrs(n) { return esc(String(n)) + 'h'; }

  function jobLine(s) {
    var where = [s.client, s.venue].filter(Boolean).join(' · ');
    return '<strong>' + esc(s.title) + '</strong>'
      + (s.reference ? ' <span class="text-muted fs-sm">' + esc(s.reference) + '</span>' : '')
      + (where ? '<div class="text-muted fs-sm">' + esc(where) + '</div>' : '');
  }

  function breakText(mins) { return mins ? ' <span class="text-muted fs-sm" style="white-space:nowrap">less ' + esc(String(mins)) + ' min</span>' : ''; }

  /** What the worker's app recorded, to compare before confirming. */
  function appTimes(s) {
    return (s.app ? '<div class="text-muted fs-sm">App ' + esc(s.app.in || '?') + '–' + esc(s.app.out || 'no check-out') + '</div>' : '')
      + (s.clientApprovedBy ? '<div class="text-muted fs-sm">Client approved: ' + esc(s.clientApprovedBy) + '</div>' : '');
  }

  /** Times: confirmed (with a tick), or the planned times and a button to confirm what was worked. */
  function timesCell(s) {
    if (s.source !== 'ops') {
      return (s.start ? esc(s.start) + '–' + esc(s.finish || '') : '') + '<div><span class="badge">' + (s.draft ? 'Board · draft job' : 'Board') + '</span></div>';
    }
    if (s.times) {
      return '<span title="Times confirmed">&#10003; ' + esc(s.times.start) + '–' + esc(s.times.finish) + '</span>' + breakText(s.times.breakMins) + appTimes(s)
        + '<div><button class="btn btn-ghost btn-sm" data-times="' + esc(s.id) + '">Change</button></div>';
    }
    var planned = s.start ? '<div class="text-muted fs-sm">Planned ' + esc(s.start) + '–' + esc(s.finish || '') + '</div>' : '<div class="text-muted fs-sm">No times recorded</div>';
    if (s.disputed) return planned + appTimes(s) + '<span class="badge badge-warning">Disputed</span>' + (s.disputeReason ? '<div class="text-muted fs-sm">' + esc(s.disputeReason) + '</div>' : '');
    return planned + appTimes(s) + '<button class="btn btn-ghost btn-sm" data-times="' + esc(s.id) + '">Confirm times</button>';
  }

  /** Paid: the date it was paid (and an undo), a button to mark it paid, or why it can't be yet. */
  function paidCell(s) {
    if (s.source !== 'ops') return '<span class="text-muted fs-sm">The board keeps no paid date</span>';
    if (s.state === 'PAID') {
      return '<span class="badge badge-HIRED">Paid ' + esc(P.day(s.paidOn)) + '</span>'
        + (s.payReference ? '<div class="text-muted fs-sm">' + esc(s.payReference) + '</div>' : '')
        + '<div><button class="btn btn-danger-quiet btn-sm" data-unpay="' + esc(s.id) + '">Undo</button></div>';
    }
    if (s.disputed) return '<span class="badge badge-warning">Not paid yet</span><div class="text-muted fs-sm">Resolve the dispute first</div>';
    if (s.state === 'WORKED') return '<span class="badge badge-REVIEWING">Not paid yet</span><div><button class="btn btn-ghost btn-sm" data-pay="' + esc(s.id) + '">Mark paid</button></div>';
    return '<span class="badge badge-warning">Not paid yet</span><div class="text-muted fs-sm">Confirm its times first</div>';
  }

  function shiftActions(s, person) {
    if (s.source === 'ops') {
      var out = [];
      // Ops timesheet actions, here since Ops > Timesheets folded into Hours.
      if (s.state !== 'PAID' && !s.invoiced) {
        out.push(s.disputed
          ? '<button class="btn btn-ghost btn-sm" data-resolve="' + esc(s.id) + '">Resolve</button>'
          : '<button class="btn btn-danger-quiet btn-sm" data-dispute="' + esc(s.id) + '">Dispute</button>');
      }
      if (!s.clientApprovedBy && s.state !== 'PAID') out.push('<button class="btn btn-ghost btn-sm" data-client-ok="' + esc(s.id) + '">Client approved</button>');
      if (person.opsUserId) out.push('<a class="btn btn-ghost btn-sm" href="/admin-staff-profile?id=' + encodeURIComponent(person.opsUserId) + '">Open in Staff</a>');
      return '<div class="as-row-actions">' + out.join('') + '</div>';
    }
    return '<button class="btn btn-ghost btn-sm" data-edit="' + esc(s.id) + '">Change hours</button> '
      + '<button class="btn btn-danger-quiet btn-sm" data-remove="' + esc(s.id) + '">Take off</button>';
  }

  /** What is still to do for a person's Ops shifts, beside their name. */
  function todoText(shifts) {
    var ops = shifts.filter(function (s) { return s.source === 'ops'; });
    var toConfirm = ops.filter(function (s) { return !s.times && s.state !== 'PAID'; }).length;
    var unpaid = ops.filter(function (s) { return s.state !== 'PAID'; });
    var owed = unpaid.reduce(function (t, s) { return t + P.pence(s.pay); }, 0);
    var bits = [];
    if (toConfirm) bits.push(toConfirm + ' to confirm');
    if (unpaid.length) bits.push(P.fromPence(owed) + ' not paid');
    return bits.length ? ' <span class="text-muted fs-sm">· ' + esc(bits.join(' · ')) + '</span>' : '';
  }

  function render() {
    var t = data.totals;
    el('k-people').textContent = t.people;
    el('k-shifts').textContent = t.shifts;
    el('k-hours').textContent = t.hours;
    el('k-pay').textContent = P.fromPence(P.pence(t.pay));

    // Not logged yet
    el('gaps-section').classList.toggle('d-none', !data.gaps.length);
    el('gaps-body').innerHTML = data.gaps.map(function (g) {
      return '<tr data-gap-row="' + esc(g.jobId) + '">'
        + '<td>' + P.day(g.date) + '<div class="text-muted fs-sm">' + esc(g.start) + '–' + esc(g.finish) + '</div></td>'
        + '<td>' + jobLine(g) + '</td>'
        + '<td class="num">' + g.logged + ' of ' + g.needed + '</td>'
        + '<td class="num"><button class="btn btn-ghost btn-sm" data-gap="' + esc(g.jobId) + '">Add who worked</button></td>'
        + '</tr>';
    }).join('');

    var only = el('h-only').value;
    var people = data.people.filter(function (p) {
      return matches(p.name) && (!only || data.shifts.some(function (s) { return s.personKey === p.key && needs(s); }));
    });
    // Narrowed to what needs doing: show those shifts straight away.
    if (only) people.forEach(function (p) { open.add(p.key); });
    if (!people.length) {
      el('people-body').innerHTML = '<div class="as-table-wrap"><div class="empty-state">'
        + (only ? 'Nothing like that in this range.' : data.people.length ? 'Nobody by that name in this range.' : 'No shifts logged in this range.') + '</div></div>';
      return;
    }
    el('people-body').innerHTML = '<div class="as-table-wrap"><table>'
      + '<thead><tr><th>Name</th><th class="num">Shifts</th><th class="num">Hours</th><th class="num">Pay</th></tr></thead><tbody>'
      + people.map(function (p) {
        var isOpen = open.has(p.key);
        var row = '<tr class="pay-row" tabindex="0" data-person="' + esc(p.key) + '" aria-expanded="' + isOpen + '">'
          + '<td><strong>' + esc(p.name) + '</strong>' + (p.noRate ? ' <span class="text-muted fs-sm">(' + p.noRate + ' with no rate)</span>' : '')
          + todoText(data.shifts.filter(function (s) { return s.personKey === p.key; })) + '</td>'
          + '<td class="num">' + p.shifts + '</td>'
          + '<td class="num">' + hrs(p.hours) + '</td>'
          + '<td class="num">' + P.money(p.pay) + '</td>'
          + '</tr>';
        if (!isOpen) return row;
        var shifts = data.shifts.filter(function (s) { return s.personKey === p.key && needs(s); });
        return row + '<tr><td colspan="4" style="padding:0 0 12px 18px"><table>'
          + '<thead><tr><th>Date</th><th>Job</th><th>Times</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th><th>Paid</th><th></th></tr></thead><tbody>'
          + shifts.map(function (s) {
            return '<tr>'
              + '<td style="white-space:nowrap">' + P.day(s.date) + '</td>'
              + '<td class="hr-job">' + jobLine(s) + '</td>'
              + '<td style="white-space:nowrap">' + timesCell(s) + '</td>'
              + '<td class="num">' + hrs(s.hours) + '</td>'
              + '<td class="num">' + P.rate(s.rate) + '</td>'
              + '<td class="num">' + P.money(s.pay) + P.nightNote(s) + '</td>'
              + '<td>' + paidCell(s) + '</td>'
              + '<td class="hr-actions">' + shiftActions(s, p) + '</td>'
              + '</tr>';
          }).join('')
          + '</tbody></table></td></tr>';
      }).join('')
      + '</tbody></table></div>';
  }

  // ── Board people ────────────────────────────────────────────────────────

  async function boardStaff() {
    if (staff) return staff;
    var list = await AdminCore.fetchJSON('/api/v1/scheduling/staff');
    staff = (Array.isArray(list) ? list : list.staff || [])
      .filter(function (s) { return s.status !== 'INACTIVE'; })
      .sort(function (a, b) { return (a.firstName + a.lastName).localeCompare(b.firstName + b.lastName); });
    return staff;
  }

  function personOptions(exclude) {
    return '<option value="">Pick someone</option>' + staff.map(function (s) {
      var name = (s.firstName + ' ' + s.lastName).trim();
      var on = exclude && exclude.indexOf(s.id) !== -1;
      var noRate = s.hourlyRate == null;
      return '<option value="' + esc(s.id) + '"' + (on || noRate ? ' disabled' : '') + '>'
        + esc(name) + (on ? ' (already on it)' : noRate ? ' (no rate: set one on the board)' : ' · ' + esc(P.fromPence(P.pence(s.hourlyRate))) + '/h') + '</option>';
    }).join('');
  }

  async function addCrew(jobId, staffId, hours) {
    var res = await fetch('/api/v1/scheduling/jobs/' + encodeURIComponent(jobId) + '/crew', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: staffId, hours: hours }),
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(body.error || res.statusText);
    if (body.clash) AdminCore.toast(body.clash, 'success', 8000);
    return body;
  }

  // ── Inline: add who worked to a job short of people ─────────────────────

  async function openGap(jobId) {
    var g = data.gaps.filter(function (x) { return x.jobId === jobId; })[0];
    var row = document.querySelector('[data-gap-row="' + jobId + '"]');
    if (!g || !row) return;
    var existing = document.querySelector('[data-gap-form="' + jobId + '"]');
    if (existing) { existing.remove(); return; }
    try { await boardStaff(); } catch (e) { AdminCore.toast('Could not load people: ' + e.message, 'error'); return; }
    var onIt = data.shifts.filter(function (s) { return s.source === 'board' && s.jobId === jobId; }).map(function (s) { return s.staffId; });
    var tr = document.createElement('tr');
    tr.setAttribute('data-gap-form', jobId);
    tr.innerHTML = '<td colspan="4"><div class="pay-form">'
      + '<div class="form-group wide"><label class="as-label">Who worked</label><select class="as-input" data-gap-person>' + personOptions(onIt) + '</select></div>'
      + '<div class="form-group"><label class="as-label">Hours</label><input class="as-input" type="number" min="0.25" max="24" step="0.25" value="' + esc(String(g.jobHours)) + '" data-gap-hours></div>'
      + '<div class="form-group"><button class="btn btn-primary btn-sm" data-gap-save="' + esc(jobId) + '">Add</button></div>'
      + '</div></td>';
    row.after(tr);
    tr.querySelector('[data-gap-person]').focus();
  }

  async function saveGap(btn) {
    var jobId = btn.dataset.gapSave;
    var form = document.querySelector('[data-gap-form="' + jobId + '"]');
    var who = form.querySelector('[data-gap-person]').value;
    var hours = Number(form.querySelector('[data-gap-hours]').value);
    if (!who) { AdminCore.toast('Pick who worked', 'error'); return; }
    if (!(hours > 0 && hours <= 24)) { AdminCore.toast('Hours between 0.25 and 24', 'error'); return; }
    await AdminCore.withLoading(btn, async function () {
      try {
        await addCrew(jobId, who, hours);
        AdminCore.toast('Logged', 'success');
        await load();
      } catch (e) { AdminCore.toast(e.message, 'error'); }
    });
  }

  // ── Change hours / take off a board shift ───────────────────────────────

  function shiftById(id) { return data.shifts.filter(function (s) { return s.id === id; })[0]; }

  async function editHours(id) {
    var s = shiftById(id);
    if (!s) return;
    var v = await AdminCore.ask('Hours ' + s.name + ' worked on ' + s.title + ', ' + s.date + ':', { title: 'Change hours', label: 'Hours', type: 'number', step: '0.25', value: String(s.hours), ok: 'Save' });
    if (v == null) return;
    var hours = Number(String(v).trim());
    if (!(hours > 0 && hours <= 24)) { AdminCore.toast('Hours between 0.25 and 24', 'error'); return; }
    try {
      var res = await fetch('/api/v1/scheduling/crew/' + encodeURIComponent(id), {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hours: hours }),
      });
      var body = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(body.error || res.statusText);
      AdminCore.toast('Hours changed', 'success');
      await load();
    } catch (e) { AdminCore.toast(e.message, 'error'); }
  }

  async function removeShift(id) {
    var s = shiftById(id);
    if (!s) return;
    var ok = await AdminCore.confirm('Take ' + s.name + ' off ' + s.title + ' on ' + s.date + '? Their ' + s.hours + 'h there come off the log and the board.', { title: 'Take off this shift', ok: 'Take off', danger: true });
    if (!ok) return;
    try {
      var res = await fetch('/api/v1/scheduling/crew/' + encodeURIComponent(id), { method: 'DELETE', credentials: 'include' });
      if (!res.ok) { var body = await res.json().catch(function () { return {}; }); throw new Error(body.error || res.statusText); }
      AdminCore.toast('Taken off', 'success');
      await load();
    } catch (e) { AdminCore.toast(e.message, 'error'); }
  }

  // ── Confirm times on an Ops shift ───────────────────────────────────────

  var timesFor = null;

  function minutesOf(c) { var p = c.split(':').map(Number); return p[0] * 60 + p[1]; }

  /** The hours the dialog's times make, as the server works them out (a finish before the start is past midnight). */
  function timesMakes() {
    var a = el('times-start').value, b = el('times-finish').value, br = Number(el('times-break').value) || 0;
    if (!a || !b) return null;
    var mins = minutesOf(b) - minutesOf(a);
    if (mins <= 0) mins += 1440;
    return Math.round(Math.max(0, mins - br) / 60 * 100) / 100;
  }

  function showMakes() {
    var s = timesFor, h = timesMakes();
    if (!s) return;
    var locked = s.state === 'PAID' || s.invoiced;
    var text = h == null ? 'Add the start and finish.' : 'Makes ' + h + 'h';
    if (h != null && Math.abs(h - s.hours) >= 0.01) {
      text += locked ? ', but it was ' + (s.state === 'PAID' ? 'paid' : 'invoiced') + ' for ' + s.hours + 'h: those hours are locked.' : ' (now ' + s.hours + 'h): the shift\'s hours and pay change to match.';
    } else if (h != null) text += ', the same as its hours now.';
    if (h != null && s.state === 'AWAITING') text += ' Confirming approves its timesheet, so it can be paid.';
    el('times-makes').textContent = text;
  }

  function openTimes(id) {
    var s = shiftById(id);
    if (!s) return;
    timesFor = s;
    el('times-alert').innerHTML = '';
    el('times-who').textContent = s.name + ', ' + s.title + ', ' + P.day(s.date);
    var t = s.times || { start: s.start || '', finish: s.finish || '', breakMins: 0 };
    el('times-start').value = t.start;
    el('times-finish').value = t.finish;
    el('times-break').value = t.breakMins || 0;
    el('times-save').textContent = s.times ? 'Save times' : 'Confirm times';
    showMakes();
    el('times-modal').classList.remove('d-none');
    el('times-start').focus();
  }

  function closeTimes() { el('times-modal').classList.add('d-none'); timesFor = null; }

  async function saveTimes(btn) {
    var s = timesFor;
    if (!s) return;
    el('times-alert').innerHTML = '';
    var body = { start: el('times-start').value, finish: el('times-finish').value, breakMins: Number(el('times-break').value) || 0 };
    if (!body.start || !body.finish) { AdminCore.showAlert('Add the start and finish', 'error', 'times-alert'); return; }
    if (!(body.breakMins >= 0 && body.breakMins <= 240)) { AdminCore.showAlert('A break of 0 to 240 minutes', 'error', 'times-alert'); return; }
    await AdminCore.withLoading(btn, async function () {
      try {
        var d = await AdminCore.fetchJSON('/api/v1/ops/shifts/' + encodeURIComponent(s.id) + '/times', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        AdminCore.toast('Times confirmed: ' + d.start + '–' + d.finish + ', ' + d.hours + 'h', 'success');
        closeTimes();
        await load();
      } catch (e) { AdminCore.showAlert(e.message, 'error', 'times-alert'); }
    });
  }

  // ── Paid, or not, on an Ops shift ───────────────────────────────────────

  var payFor = null;

  function openPaid(id) {
    var s = shiftById(id);
    if (!s) return;
    payFor = s;
    el('paid-alert').innerHTML = '';
    el('paid-who').textContent = s.name + ', ' + s.title + ', ' + P.day(s.date) + ': ' + P.fromPence(P.pence(s.pay)) + ' for ' + s.hours + 'h';
    el('paid-on').value = P.todayLondon();
    el('paid-on').max = P.todayLondon();
    el('paid-ref').value = '';
    el('paid-modal').classList.remove('d-none');
    el('paid-on').focus();
  }

  function closePaid() { el('paid-modal').classList.add('d-none'); payFor = null; }

  async function savePaid(btn) {
    var s = payFor;
    if (!s) return;
    el('paid-alert').innerHTML = '';
    var on = el('paid-on').value;
    if (!on) { AdminCore.showAlert('Pick the day it was paid', 'error', 'paid-alert'); return; }
    if (on > P.todayLondon()) { AdminCore.showAlert('A payment date cannot be in the future', 'error', 'paid-alert'); return; }
    await AdminCore.withLoading(btn, async function () {
      try {
        var d = await AdminCore.fetchJSON('/api/v1/ops/shifts/mark-paid', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [s.id], paidAt: on, reference: el('paid-ref').value.trim() || undefined }),
        });
        if (!d.paid) throw new Error((d.skipped && d.skipped[0] && d.skipped[0].reason) || 'Not marked paid');
        AdminCore.toast(s.name + ' marked paid', 'success');
        closePaid();
        await load();
      } catch (e) { AdminCore.showAlert(e.message, 'error', 'paid-alert'); }
    });
  }

  async function undoPaid(id) {
    var s = shiftById(id);
    if (!s) return;
    var ok = await AdminCore.confirm('Mark ' + s.name + '\'s shift on ' + P.day(s.date) + ' as not paid? It shows as owed again (' + P.fromPence(P.pence(s.pay)) + '). The audit log keeps the payment date it had.', { title: 'Undo payment', ok: 'Mark not paid', danger: true });
    if (!ok) return;
    try {
      await AdminCore.fetchJSON('/api/v1/ops/shifts/mark-unpaid', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [s.id] }) });
      AdminCore.toast('Marked not paid', 'success');
      await load();
    } catch (e) { AdminCore.toast(e.message, 'error'); }
  }

  // ── Log hours dialog ────────────────────────────────────────────────────

  var dayJobs = [];

  async function loadDayJobs() {
    var date = el('log-date').value;
    el('log-job').innerHTML = '<option>Loading…</option>';
    dayJobs = [];
    if (!date) { el('log-job').innerHTML = '<option value="">Pick a date</option>'; return; }
    try {
      var rota = await AdminCore.fetchJSON('/api/v1/scheduling/rota?weekStart=' + P.mondayOf(date));
      if (el('log-date').value !== date) return;
      dayJobs = (rota.jobs || []).filter(function (j) { return j.date === date; });
    } catch (e) { AdminCore.showAlert('Could not load the board: ' + e.message, 'error', 'log-alert'); }
    el('log-job').innerHTML = dayJobs.map(function (j) {
      return '<option value="' + esc(j.id) + '">' + esc(j.startTime + '–' + j.endTime + ' ' + j.title.trim() + ' (' + j.reference + ', ' + j.crewCount + (j.staffNeeded ? ' of ' + j.staffNeeded : '') + ' on)') + '</option>';
    }).join('') + '<option value="new">Not on the board: make a job for it</option>';
    syncJob();
  }

  function syncJob() {
    var v = el('log-job').value;
    el('log-new-job').classList.toggle('d-none', v !== 'new');
    var j = dayJobs.filter(function (x) { return x.id === v; })[0];
    if (j) el('log-hours').value = j.hours;
    el('log-person').innerHTML = personOptions(j ? j.staffIds : []);
  }

  function newJobHours() {
    var s = el('log-start').value, f = el('log-finish').value;
    if (!s || !f) return;
    var a = s.split(':').map(Number), b = f.split(':').map(Number);
    var mins = b[0] * 60 + b[1] - (a[0] * 60 + a[1]);
    if (mins <= 0) mins += 1440;
    el('log-hours').value = Math.round(mins / 15) / 4;
  }

  async function openLog() {
    el('log-alert').innerHTML = '';
    try { await boardStaff(); } catch (e) { AdminCore.toast('Could not load people: ' + e.message, 'error'); return; }
    if (!el('log-date').value) el('log-date').value = P.todayLondon();
    el('log-modal').classList.remove('d-none');
    await loadDayJobs();
    el('log-date').focus();
  }

  function closeLog() { el('log-modal').classList.add('d-none'); }

  async function saveLog(again, btn) {
    el('log-alert').innerHTML = '';
    var date = el('log-date').value;
    var job = el('log-job').value;
    var who = el('log-person').value;
    var hours = Number(el('log-hours').value);
    var fail = function (m) { AdminCore.showAlert(m, 'error', 'log-alert'); };
    if (!date) return fail('Pick the date');
    if (date > P.todayLondon()) return fail('That date is still to come: put them on the job on the board instead');
    if (!job) return fail('Pick the job');
    if (!who) return fail('Pick who worked');
    if (!(hours > 0 && hours <= 24)) return fail('Hours between 0.25 and 24');
    var nj = null;
    if (job === 'new') {
      nj = {
        title: el('log-title-in').value.trim(), venueName: el('log-venue').value.trim() || null, date: date,
        startTime: el('log-start').value, endTime: el('log-finish').value, chargeRate: el('log-charge').value,
        status: 'COMPLETED', staffNeeded: 1,
      };
      if (!nj.title) return fail('Say what the job was');
      if (!nj.startTime || !nj.endTime) return fail('Add the start and finish');
      if (nj.chargeRate === '' || !(Number(nj.chargeRate) >= 0)) return fail('Add what the client is charged per hour (0 if nothing)');
    }
    await AdminCore.withLoading(btn, async function () {
      try {
        var jobId = job;
        if (nj) {
          var res = await fetch('/api/v1/scheduling/jobs', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(nj),
          });
          var made = await res.json().catch(function () { return {}; });
          if (!res.ok) throw new Error(made.error || res.statusText);
          jobId = made.id;
        }
        await addCrew(jobId, who, hours);
        AdminCore.toast('Logged', 'success');
        await load();
        if (again) {
          await loadDayJobs();
          el('log-job').value = jobId;
          syncJob();
          el('log-person').focus();
        } else closeLog();
      } catch (e) { fail(e.message); }
    });
  }

  // ── CSV ─────────────────────────────────────────────────────────────────

  function exportCsv() {
    if (!data || !data.shifts.length) { AdminCore.toast('Nothing to export', 'error'); return; }
    var lines = data.shifts.filter(function (s) { return matches(s.name); }).map(function (s) {
      return {
        Name: s.name, Date: s.date, Start: s.times ? s.times.start : s.start || '', Finish: s.times ? s.times.finish : s.finish || '',
        Break: s.times ? s.times.breakMins : '', 'Times confirmed': s.source === 'ops' ? (s.times ? 'Yes' : 'No') : '',
        Job: s.title, Reference: s.reference || '', Client: s.client || '', Venue: s.venue || '', Hours: s.hours, Rate: s.rate || '', 'Night pay': s.nightPay || '', Pay: s.pay,
        Status: s.state === 'LOGGED' ? (s.draft ? 'Board (draft job)' : 'Board') : s.state === 'AWAITING' ? 'Awaiting timesheet' : s.state === 'PAID' ? 'Paid' : 'Worked, unpaid',
        'Paid on': s.paidOn || '', 'Payment ref': s.payReference || '',
      };
    });
    AdminCore.exportCSV(lines, 'hours-' + range[0] + '-to-' + range[1]);
  }

  // ── Events ──────────────────────────────────────────────────────────────

  el('h-from').addEventListener('change', function () {
    var f = el('h-from').value;
    if (f) setRange([f, f > range[1] ? f : range[1]]);
  });
  el('h-to').addEventListener('change', function () {
    var t = el('h-to').value;
    if (t) setRange([t < range[0] ? t : range[0], t]);
  });
  el('h-search').addEventListener('input', AdminCore.debounce(function () { if (data) render(); }, 150));
  el('h-only').addEventListener('change', function () {
    var url = new URL(window.location.href);
    if (el('h-only').value) url.searchParams.set('only', el('h-only').value); else url.searchParams.delete('only');
    window.history.replaceState(null, '', url.toString());
    if (data) render();
  });
  (function () { var o = new URLSearchParams(window.location.search).get('only'); if (o) el('h-only').value = o; }());

  // ── Timesheet: dispute, resolve, client approval (Ops shifts) ────────────
  async function timesheetPost(id, path, body, done) {
    await AdminCore.fetchJSON('/api/v1/ops/assignments/' + encodeURIComponent(id) + '/timesheet/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    AdminCore.toast(done, 'success');
    load();
  }
  function shiftById(id) { return data.shifts.filter(function (s) { return s.id === id; })[0]; }
  async function dispute(id) {
    var s = shiftById(id);
    var reason = await AdminCore.ask('What is disputed about ' + s.name + '\'s times on ' + P.day(s.date) + '? It stays unpaid until resolved.', { title: 'Dispute timesheet', label: 'What is disputed', multiline: true, ok: 'Mark disputed', danger: true });
    if (reason == null) return;
    if (!reason.trim()) { AdminCore.toast('Say what is disputed.', 'error'); return; }
    try { await timesheetPost(id, 'dispute', { reason: reason.trim() }, 'Marked disputed'); } catch (e) { AdminCore.toast(e.message, 'error'); }
  }
  async function resolve(id) {
    var s = shiftById(id);
    var how = await AdminCore.ask('How was it settled? Then confirm the times.' + (s.disputeReason ? ' Disputed: ' + s.disputeReason : ''), { title: 'Resolve dispute', label: 'Resolution (optional)', multiline: true, ok: 'Resolve' });
    if (how == null) return;
    try { await timesheetPost(id, 'dispute', { resolve: true, reason: how.trim() || undefined }, 'Dispute resolved'); } catch (e) { AdminCore.toast(e.message, 'error'); }
  }
  async function clientApproved(id) {
    var s = shiftById(id);
    var who = await AdminCore.ask('Who at the client approved ' + s.name + '\'s times on ' + P.day(s.date) + '?', { title: 'Client approved', label: 'Their name', ok: 'Record' });
    if (who == null) return;
    if (who.trim().length < 2) { AdminCore.toast('Give their name.', 'error'); return; }
    try { await timesheetPost(id, 'client-approval', { approvedBy: who.trim() }, 'Client approval recorded'); } catch (e) { AdminCore.toast(e.message, 'error'); }
  }

  function togglePerson(key) {
    if (open.has(key)) open.delete(key); else open.add(key);
    render();
  }

  el('people-body').addEventListener('keydown', function (e) {
    var row = e.target.closest('[data-person]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); togglePerson(row.dataset.person); }
  });

  document.addEventListener('click', function (e) {
    var t = e.target;
    var r = t.closest('[data-range]');
    if (r) { setRange(preset(r.dataset.range)); return; }
    var row = t.closest('[data-person]');
    if (row) { togglePerson(row.dataset.person); return; }
    var a = t.closest('[data-action]');
    if (a && data) {
      if (a.dataset.action === 'export-csv') exportCsv();
      if (a.dataset.action === 'expand') {
        var all = data.people.every(function (p) { return open.has(p.key); });
        open = all ? new Set() : new Set(data.people.map(function (p) { return p.key; }));
        a.textContent = all ? 'Show every shift' : 'Hide shifts';
        render();
      }
      return;
    }
    var g = t.closest('[data-gap]');
    if (g) { openGap(g.dataset.gap); return; }
    var gs = t.closest('[data-gap-save]');
    if (gs) { saveGap(gs); return; }
    var ed = t.closest('[data-edit]');
    if (ed) { editHours(ed.dataset.edit); return; }
    var rm = t.closest('[data-remove]');
    if (rm) { removeShift(rm.dataset.remove); return; }
    var dp = t.closest('[data-dispute]');
    if (dp) { dispute(dp.dataset.dispute); return; }
    var rs = t.closest('[data-resolve]');
    if (rs) { resolve(rs.dataset.resolve); return; }
    var co = t.closest('[data-client-ok]');
    if (co) { clientApproved(co.dataset.clientOk); return; }
    var tm = t.closest('[data-times]');
    if (tm) { openTimes(tm.dataset.times); return; }
    var py = t.closest('[data-pay]');
    if (py) { openPaid(py.dataset.pay); return; }
    var up = t.closest('[data-unpay]');
    if (up) { undoPaid(up.dataset.unpay); return; }
  });

  ['times-start', 'times-finish', 'times-break'].forEach(function (id) { el(id).addEventListener('input', showMakes); });
  el('times-save').addEventListener('click', function () { saveTimes(el('times-save')); });
  el('times-modal').addEventListener('click', function (e) {
    if (e.target === el('times-modal') || e.target.closest('[data-times-close]')) closeTimes();
  });
  el('paid-save').addEventListener('click', function () { savePaid(el('paid-save')); });
  el('paid-modal').addEventListener('click', function (e) {
    if (e.target === el('paid-modal') || e.target.closest('[data-paid-close]')) closePaid();
  });

  el('log-open').addEventListener('click', openLog);
  el('log-date').addEventListener('change', loadDayJobs);
  el('log-job').addEventListener('change', syncJob);
  el('log-start').addEventListener('change', newJobHours);
  el('log-finish').addEventListener('change', newJobHours);
  el('log-save').addEventListener('click', function () { saveLog(false, el('log-save')); });
  el('log-save-more').addEventListener('click', function () { saveLog(true, el('log-save-more')); });
  el('log-modal').addEventListener('click', function (e) {
    if (e.target === el('log-modal') || e.target.closest('[data-log-close]')) closeLog();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!el('log-modal').classList.contains('d-none')) closeLog();
    if (!el('times-modal').classList.contains('d-none')) closeTimes();
    if (!el('paid-modal').classList.contains('d-none')) closePaid();
  });

  load().then(AdminCore.stampUpdated);
  AdminCore.onRefresh(function () { return load(); });
}());
