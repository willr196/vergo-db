/**
 * admin-hours.js: People > Hours. Who worked in a date range, from the
 * Scheduling board and Ops, with the jobs that ran short of people logged.
 *
 * Reads /api/v1/ops/hours. Writes go through the board's own crew calls
 * (/api/v1/scheduling/...): add someone to a job, change their hours, take
 * them off. Ops shifts are changed in Ops (the person's profile).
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

  function stateBadge(s) {
    if (s.state === 'PAID') return '<span class="badge badge-HIRED">Paid</span>';
    if (s.state === 'WORKED') return '<span class="badge badge-REVIEWING">Worked, unpaid</span>';
    if (s.state === 'AWAITING') return '<span class="badge badge-warning">Awaiting timesheet</span>';
    return '<span class="badge">' + (s.draft ? 'Board · draft job' : 'Board') + '</span>';
  }

  function shiftActions(s, person) {
    if (s.source === 'ops') {
      return person.opsUserId ? '<a class="btn btn-ghost btn-sm" href="/admin-staff-profile?id=' + encodeURIComponent(person.opsUserId) + '">Open in Staff</a>' : '';
    }
    return '<button class="btn btn-ghost btn-sm" data-edit="' + esc(s.id) + '">Change hours</button> '
      + '<button class="btn btn-danger-quiet btn-sm" data-remove="' + esc(s.id) + '">Take off</button>';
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

    var people = data.people.filter(function (p) { return matches(p.name); });
    if (!people.length) {
      el('people-body').innerHTML = '<div class="as-table-wrap"><div class="empty-state">'
        + (data.people.length ? 'Nobody by that name in this range.' : 'No shifts logged in this range.') + '</div></div>';
      return;
    }
    el('people-body').innerHTML = '<div class="as-table-wrap"><table>'
      + '<thead><tr><th>Name</th><th class="num">Shifts</th><th class="num">Hours</th><th class="num">Pay</th></tr></thead><tbody>'
      + people.map(function (p) {
        var isOpen = open.has(p.key);
        var row = '<tr class="pay-row" tabindex="0" data-person="' + esc(p.key) + '" aria-expanded="' + isOpen + '">'
          + '<td><strong>' + esc(p.name) + '</strong>' + (p.noRate ? ' <span class="text-muted fs-sm">(' + p.noRate + ' with no rate)</span>' : '') + '</td>'
          + '<td class="num">' + p.shifts + '</td>'
          + '<td class="num">' + hrs(p.hours) + '</td>'
          + '<td class="num">' + P.money(p.pay) + '</td>'
          + '</tr>';
        if (!isOpen) return row;
        var shifts = data.shifts.filter(function (s) { return s.personKey === p.key; });
        return row + '<tr><td colspan="4" style="padding:0 0 12px 18px"><table>'
          + '<thead><tr><th>Date</th><th>Job</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th><th></th><th></th></tr></thead><tbody>'
          + shifts.map(function (s) {
            return '<tr>'
              + '<td>' + P.day(s.date) + (s.start ? '<div class="text-muted fs-sm">' + esc(s.start) + '–' + esc(s.finish || '') + '</div>' : '') + '</td>'
              + '<td>' + jobLine(s) + '</td>'
              + '<td class="num">' + hrs(s.hours) + '</td>'
              + '<td class="num">' + P.rate(s.rate) + '</td>'
              + '<td class="num">' + P.money(s.pay) + '</td>'
              + '<td>' + stateBadge(s) + '</td>'
              + '<td class="num" style="white-space:nowrap">' + shiftActions(s, p) + '</td>'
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
        Name: s.name, Date: s.date, Start: s.start || '', Finish: s.finish || '', Job: s.title, Reference: s.reference || '',
        Client: s.client || '', Venue: s.venue || '', Hours: s.hours, Rate: s.rate || '', Pay: s.pay,
        Status: s.state === 'LOGGED' ? (s.draft ? 'Board (draft job)' : 'Board') : s.state === 'AWAITING' ? 'Awaiting timesheet' : s.state === 'PAID' ? 'Paid' : 'Worked, unpaid',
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
    if (e.key === 'Escape' && !el('log-modal').classList.contains('d-none')) closeLog();
  });

  AdminCore.checkAuth().then(function (s) { if (s) load().then(AdminCore.stampUpdated); });
  AdminCore.onRefresh(function () { return load(); });
}());
