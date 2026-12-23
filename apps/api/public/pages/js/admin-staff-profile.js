/**
 * admin-staff-profile.js: one person, staff first. Who they are and their
 * documents, what they are owed and have been paid, their upcoming shifts and
 * history, marking shifts paid, and adding a shift.
 *
 * Shifts are Ops assignments: adding one goes through the same checks as
 * booking from the Ops job page, and "Mark worked" is the timesheet approval.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;
  var API = '/api/v1/ops';
  var staffId = new URLSearchParams(window.location.search).get('id');

  var data = null;
  var selected = new Set();
  var editing = null;

  function el(id) { return document.getElementById(id); }
  function words(s) { return String(s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, function (c) { return c.toUpperCase(); }); }
  function allShifts() { return data ? data.upcoming.concat(data.history) : []; }
  function findShift(id) { return allShifts().filter(function (s) { return s.id === id; })[0]; }

  async function load() {
    if (!staffId) {
      el('profile-loading').textContent = 'No staff member chosen. Open someone from Staff.';
      return;
    }
    try {
      data = await AdminCore.fetchJSON(API + '/staff-pay/' + encodeURIComponent(staffId));
      selected = new Set(Array.from(selected).filter(function (id) { var s = findShift(id); return s && s.state === 'WORKED'; }));
      render();
      loadPayments();
      el('profile-loading').classList.add('d-none');
      el('profile').classList.remove('d-none');
    } catch (e) {
      el('profile-loading').textContent = 'Failed to load: ' + e.message;
    }
  }

  // ── Render ──────────────────────────────────────────────

  function render() {
    document.title = data.name + ' | VERGO Admin';
    el('p-name').innerHTML = esc(data.name) + (data.workerRef ? ' <span class="staff-ref" title="Permanent worker ID">' + esc(data.workerRef) + '</span>' : '') + (data.activeStatus !== 'ACTIVE' ? ' <span class="badge badge-muted">' + esc(words(data.activeStatus)) + '</span>' : '');
    var meta = [];
    if (data.email) meta.push('<a href="mailto:' + esc(data.email) + '">' + esc(data.email) + '</a>');
    if (data.phone) meta.push('<a href="tel:' + esc(data.phone.replace(/\s+/g, '')) + '">' + esc(data.phone) + '</a>');
    meta.push('Payroll: ' + esc(words(data.payrollStatus)) + (data.payrollReference ? ' · ref ' + esc(data.payrollReference) : ''));
    el('p-meta').innerHTML = meta.map(function (m) { return '<span>' + m + '</span>'; }).join('');
    el('p-rate').innerHTML = data.payRate ? esc(P.fromPence(P.pence(data.payRate))) + '<span class="text-muted fs-sm">/h</span>' : '<span class="text-muted" style="font-size:1rem">Not set</span>';
    el('p-ops-link').href = '/ops#/worker/' + encodeURIComponent(data.id);
    renderDocs();

    var tracking = el('p-tracking');
    tracking.classList.toggle('d-none', !data.trackingStartsOn);
    if (data.trackingStartsOn) tracking.innerHTML = 'Counting shifts from ' + P.day(data.trackingStartsOn) + '. Earlier shifts are on record in <a class="detail-link" href="/ops#/worker/' + encodeURIComponent(data.id) + '">Ops</a>; change the date on <a class="detail-link" href="/admin-staff-pay">Staff</a>.';

    el('t-owed').textContent = P.fromPence(P.pence(data.totals.owedNow));
    el('t-month').textContent = P.fromPence(P.pence(data.totals.paidThisMonth));
    el('t-total').textContent = P.fromPence(P.pence(data.totals.paidToDate));

    renderUpcoming();
    renderHistory();
    renderAddForm();
  }

  function renderDocs() {
    var docs = data.documents;
    var chips = docs.rightToWork.map(function (c) {
      var label = 'Right to work: ' + words(c.outcome) + ' ' + AdminCore.formatDate(c.checkedAt) + (c.expiresAt ? ', expires ' + AdminCore.formatDate(c.expiresAt) : '');
      return c.documentUrl
        ? '<button type="button" class="pay-doc" data-doc="' + esc(c.documentUrl) + '" title="Open the stored scan">&#128196; ' + esc(label) + '</button>'
        : '<span class="pay-doc" title="No scan stored for this check">' + esc(label) + '</span>';
    }).concat(docs.issued.map(function (d) {
      return '<a class="pay-doc" target="_blank" rel="noopener" href="' + esc(d.printUrl) + '">&#128462; ' + esc(words(d.type)) + ' v' + d.version + ' (' + esc(words(d.status)) + ')</a>';
    }));
    el('p-docs').innerHTML = chips.length ? chips.join('') : '<span class="text-muted fs-sm">No documents on file yet.</span>';
    renderAsks();
  }

  // ── Documents asked for ─────────────────────────────────

  var ASK_STATUS = {
    REQUESTED: '<span class="badge badge-warning">Waiting</span>',
    SUBMITTED: '<span class="badge badge-success">Sent, check it</span>',
    RECEIVED: '<span class="badge badge-muted">Received</span>',
    CANCELLED: '<span class="badge badge-muted">Cancelled</span>',
  };

  function fileSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }

  function renderAsks() {
    var list = data.documents.requests || [];
    var open = list.filter(function (q) { return q.status === 'REQUESTED' || q.status === 'SUBMITTED'; });
    var closed = list.filter(function (q) { return q.status === 'RECEIVED' || q.status === 'CANCELLED'; }).slice(0, 5);
    var toCheck = open.filter(function (q) { return q.status === 'SUBMITTED'; }).length;
    var waiting = open.length - toCheck;

    var bits = [];
    if (toCheck) bits.push('<span class="text-gold">' + toCheck + ' sent back to check</span>');
    if (waiting) bits.push('<span class="text-muted">' + waiting + ' waiting</span>');
    el('p-last-ask').innerHTML = bits.join(' · ');

    el('asks-section').classList.toggle('d-none', !open.length && !closed.length);
    el('remind-btn').classList.toggle('d-none', !waiting);
    el('asks-list').innerHTML = open.concat(closed).map(function (q) {
      var isOpen = q.status === 'REQUESTED' || q.status === 'SUBMITTED';
      var meta = ['Asked ' + AdminCore.formatDate(q.askedAt) + ' by ' + esc(q.requestedBy)];
      if (q.sendCount > 1) meta.push('sent ' + q.sendCount + ' times, last ' + AdminCore.formatDate(q.lastSentAt));
      if (q.submittedAt) meta.push('they sent it ' + AdminCore.formatDate(q.submittedAt));
      if (q.closedAt) meta.push((q.status === 'RECEIVED' ? 'received ' : 'cancelled ') + AdminCore.formatDate(q.closedAt) + (q.closedBy ? ' by ' + esc(q.closedBy) : ''));
      var files = q.files.length
        ? '<div class="pay-ask-files">' + q.files.map(function (f) {
          return '<button type="button" class="pay-doc" data-doc="' + esc(f.url) + '" title="Open (' + esc(fileSize(f.size)) + ')">&#128196; ' + esc(f.fileName) + '</button>';
        }).join('') + '</div>'
        : '';
      var actions = '';
      if (isOpen) {
        if (q.kind === 'RIGHT_TO_WORK' && q.status === 'SUBMITTED') {
          actions += '<a class="btn btn-ghost btn-sm" href="/ops#/worker/' + encodeURIComponent(data.id) + '" title="Do the check and record it in Ops">Record the check</a>';
        }
        actions += '<button type="button" class="btn btn-' + (q.status === 'SUBMITTED' ? 'primary' : 'ghost') + ' btn-sm" data-ask-close="receive" data-ask="' + esc(q.id) + '">Mark received</button>'
          + '<button type="button" class="btn btn-ghost btn-sm" data-ask-close="cancel" data-ask="' + esc(q.id) + '">Cancel</button>';
      }
      return '<div class="pay-ask' + (q.status === 'SUBMITTED' ? ' is-submitted' : '') + (isOpen ? '' : ' is-closed') + '">'
        + '<div><div class="pay-ask-title">' + esc(q.label) + ' ' + (ASK_STATUS[q.status] || '') + '</div>'
        + '<div class="pay-ask-meta">' + meta.join(' · ') + '</div>'
        + (q.responseNote ? '<div class="pay-ask-note">' + esc(q.responseNote) + '</div>' : '')
        + files + '</div>'
        + '<div class="pay-ask-actions">' + actions + '</div>'
        + '</div>';
    }).join('');
  }

  async function closeAsk(id, outcome, btn) {
    if (outcome === 'cancel' && !btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Click again to cancel'; return; }
    btn.disabled = true;
    try {
      await AdminCore.fetchJSON(API + '/document-requests/' + encodeURIComponent(id) + '/' + outcome, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      AdminCore.toast(outcome === 'receive' ? 'Marked received' : 'Request cancelled', 'success');
      await load();
    } catch (err) {
      AdminCore.toast(err.message, 'error');
      btn.disabled = false;
    }
  }

  el('asks-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-ask-close]');
    if (b) closeAsk(b.dataset.ask, b.dataset.askClose, b);
  });

  el('remind-btn').addEventListener('click', async function () {
    var btn = el('remind-btn');
    btn.disabled = true;
    try {
      await AdminCore.fetchJSON(API + '/workers/' + encodeURIComponent(staffId) + '/request-documents/remind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      AdminCore.toast('Reminder sent to ' + data.email, 'success');
      await load();
    } catch (err) {
      AdminCore.toast('Could not send the reminder: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // ── Request documents ───────────────────────────────────

  function openAsk() {
    var docs = data.documents;
    // Asked and still open, or already sent in and received: either way, not asked again by default.
    var openKinds = (docs.requests || []).filter(function (q) { return q.status !== 'CANCELLED'; }).map(function (q) { return q.kind; });
    // Tick what's missing and not already asked for: a passed right-to-work check, a signed agreement.
    var hasRtw = docs.rightToWork.some(function (c) { return c.outcome === 'PASS'; });
    var signed = docs.issued.some(function (d) { return d.type === 'ZERO_HOURS_AGREEMENT' && d.status === 'ACCEPTED'; });
    el('ask-to').innerHTML = 'Emailed to ' + esc(data.email) + '.';
    el('ask-rtw').checked = !hasRtw && openKinds.indexOf('RIGHT_TO_WORK') < 0;
    el('ask-contract').checked = !signed;
    el('ask-other-on').checked = false;
    el('ask-other').value = '';
    el('ask-other-wrap').classList.add('d-none');
    el('ask-send').disabled = false;
    el('ask-modal').classList.remove('d-none');
  }

  function closeAskModal() { el('ask-modal').classList.add('d-none'); }

  async function sendAsk() {
    var body = { rightToWork: el('ask-rtw').checked, contract: el('ask-contract').checked };
    if (el('ask-other-on').checked) {
      var other = el('ask-other').value.trim();
      if (!other) { AdminCore.toast('Say what else you need, or untick "Something else".', 'error'); el('ask-other').focus(); return; }
      body.other = other;
    }
    if (!body.rightToWork && !body.contract && !body.other) { AdminCore.toast('Tick at least one thing to ask for.', 'error'); return; }
    var btn = el('ask-send');
    btn.disabled = true;
    try {
      var out = await AdminCore.fetchJSON(API + '/workers/' + encodeURIComponent(staffId) + '/request-documents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      closeAskModal();
      AdminCore.toast('Sent to ' + out.email + ': ' + out.items.length + ' thing' + (out.items.length === 1 ? '' : 's') + ' to send.' + (out.contractNote ? ' ' + out.contractNote : ''), 'success');
    } catch (err) {
      AdminCore.toast('Not sent: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
      // The contract pack is issued even when the email fails, so refresh either way.
      await load();
    }
  }

  // ── Edit their details ──────────────────────────────────

  var detailsBefore = null;

  function detailValues() {
    var f = el('details-form').elements;
    var rate = f.defaultPayRate.value.trim();
    return {
      firstName: f.firstName.value.trim(),
      lastName: f.lastName.value.trim(),
      email: f.email.value.trim().toLowerCase(),
      phone: f.phone.value.trim() || null,
      dateOfBirth: f.dateOfBirth.value || null,
      emergencyContactName: f.emergencyContactName.value.trim() || null,
      emergencyContactPhone: f.emergencyContactPhone.value.trim() || null,
      defaultPayRate: rate === '' ? null : Number(rate),
      activeStatus: f.activeStatus.value,
      roles: f.roles.value.split(',').map(function (r) { return r.trim(); }).filter(Boolean),
    };
  }

  async function openDetails() {
    var btn = el('details-btn');
    btn.disabled = true;
    try {
      // The full record, as Ops has it.
      var w = await AdminCore.fetchJSON(API + '/workers/' + encodeURIComponent(staffId));
      w = w.worker || w;
      var f = el('details-form').elements;
      f.firstName.value = w.firstName || '';
      f.lastName.value = w.lastName || '';
      f.email.value = w.email || '';
      f.phone.value = w.phone || '';
      f.dateOfBirth.value = w.dateOfBirth || '';
      f.emergencyContactName.value = w.emergencyContactName || '';
      f.emergencyContactPhone.value = w.emergencyContactPhone || '';
      f.defaultPayRate.value = w.defaultPayRate != null ? w.defaultPayRate : '';
      f.activeStatus.value = w.activeStatus || 'ACTIVE';
      f.roles.value = (w.roles || []).join(', ');
      detailsBefore = detailValues();
      el('d-email-note').classList.add('d-none');
      el('details-modal').classList.remove('d-none');
      f.firstName.focus();
    } catch (err) {
      AdminCore.toast('Could not load their details: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function closeDetails() { el('details-modal').classList.add('d-none'); }

  async function saveDetails() {
    var now = detailValues();
    if (!now.firstName || !now.lastName) { AdminCore.toast('First and last name are both needed.', 'error'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(now.email)) { AdminCore.toast('That email address does not look right.', 'error'); el('d-email').focus(); return; }
    if (now.defaultPayRate != null && (isNaN(now.defaultPayRate) || now.defaultPayRate < 0)) { AdminCore.toast('Enter the pay rate as a number, like 13.50.', 'error'); return; }
    var body = {};
    Object.keys(now).forEach(function (k) {
      if (JSON.stringify(now[k]) !== JSON.stringify(detailsBefore[k])) body[k] = now[k];
    });
    if (!Object.keys(body).length) { closeDetails(); return; }
    var btn = el('details-save');
    btn.disabled = true;
    try {
      await AdminCore.fetchJSON(API + '/workers/' + encodeURIComponent(staffId), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      closeDetails();
      AdminCore.toast('Details saved', 'success');
      await load();
    } catch (err) {
      AdminCore.toast(err.message.replace(/^\w+: /, ''), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  el('details-btn').addEventListener('click', openDetails);
  el('details-save').addEventListener('click', saveDetails);
  el('details-form').addEventListener('submit', function (e) { e.preventDefault(); saveDetails(); });
  el('d-email').addEventListener('input', function () {
    el('d-email-note').classList.toggle('d-none', !detailsBefore || el('d-email').value.trim().toLowerCase() === detailsBefore.email);
  });
  el('details-modal').addEventListener('click', function (e) {
    if (e.target === el('details-modal') || e.target.closest('[data-close]')) closeDetails();
  });

  el('ask-docs-btn').addEventListener('click', openAsk);
  el('ask-send').addEventListener('click', sendAsk);
  el('ask-other-on').addEventListener('change', function () {
    var on = el('ask-other-on').checked;
    el('ask-other-wrap').classList.toggle('d-none', !on);
    if (on) el('ask-other').focus();
  });
  el('ask-modal').addEventListener('click', function (e) {
    if (e.target === el('ask-modal') || e.target.closest('[data-close]')) closeAskModal();
  });

  function editButton(s) {
    return '<button class="btn btn-ghost btn-sm" data-edit="' + esc(s.id) + '">' + (s.state === 'BOOKED' ? 'Edit' : 'Details') + '</button>';
  }

  function renderUpcoming() {
    var list = data.upcoming;
    el('upcoming-body').innerHTML = list.length ? list.map(function (s) {
      return '<tr>'
        + '<td>' + P.day(s.date) + '</td>'
        + '<td>' + P.jobCell(s) + '</td>'
        + '<td>' + esc(s.role || '-') + '</td>'
        + '<td>' + esc(s.start + '–' + s.finish) + '</td>'
        + '<td class="num">' + P.hoursCell(s) + '</td>'
        + '<td class="num">' + P.rate(s.payRate) + '</td>'
        + '<td class="num">' + P.money(s.pay) + '</td>'
        + '<td>' + P.stateBadge(s) + '</td>'
        + '<td>' + editButton(s) + '</td>'
        + '</tr>';
    }).join('') : '<tr><td colspan="9" class="empty-state">Nothing booked</td></tr>';
  }

  function renderHistory() {
    var filter = el('history-filter').value;
    var list = data.history.filter(function (s) { return !filter || s.state === filter; });
    var worked = data.history.filter(function (s) { return s.state === 'WORKED'; });
    el('history-count').textContent = list.length + ' shift' + (list.length === 1 ? '' : 's') + (worked.length ? ' · ' + worked.length + ' worked and unpaid' : '');
    el('history-body').innerHTML = list.length ? list.map(function (s) {
      var box = s.state === 'WORKED'
        ? '<input type="checkbox" data-select="' + esc(s.id) + '"' + (selected.has(s.id) ? ' checked' : '') + ' aria-label="Select shift on ' + esc(s.date) + '">'
        : '';
      var paid = s.paidAt
        ? '<div class="as-stack"><span>' + esc(AdminCore.formatDate(s.paidAt)) + '</span>' + (s.payReference ? '<span class="text-muted fs-sm">' + esc(s.payReference) + '</span>' : '') + '</div>'
        : '<span class="text-muted">-</span>';
      return '<tr>'
        + '<td class="checkbox-col">' + box + '</td>'
        + '<td>' + P.day(s.date) + '</td>'
        + '<td>' + P.jobCell(s) + '</td>'
        + '<td>' + esc(s.role || '-') + (s.notes ? '<div class="text-muted fs-sm" title="' + esc(s.notes) + '">&#9998; note</div>' : '') + '</td>'
        + '<td class="num">' + P.hoursCell(s) + '</td>'
        + '<td class="num">' + P.rate(s.payRate) + '</td>'
        + '<td class="num">' + (s.state === 'CANCELLED' ? '<span class="text-muted">-</span>' : P.money(s.pay) + P.nightNote(s)) + (P.pence(s.paidSoFar) > 0 && s.state === 'WORKED' ? '<div class="text-muted fs-sm">' + P.money(s.paidSoFar) + ' paid, ' + P.money(s.owed) + ' owed</div>' : '') + '</td>'
        + '<td>' + P.stateBadge(s) + '</td>'
        + '<td>' + paid + '</td>'
        + '<td>' + editButton(s) + '</td>'
        + '</tr>';
    }).join('') : '<tr><td colspan="10" class="empty-state">' + (filter ? 'No shifts like that' : 'No shifts yet') + '</td></tr>';
    syncSelection();
  }

  function syncSelection() {
    var worked = data.history.filter(function (s) { return s.state === 'WORKED'; });
    var total = 0;
    selected.forEach(function (id) { var s = findShift(id); if (s) total += P.pence(s.owed); });
    var btn = el('mark-paid-btn');
    btn.disabled = selected.size === 0;
    btn.textContent = selected.size ? 'Mark ' + selected.size + ' paid · ' + P.fromPence(total) : 'Mark selected as paid';
    var all = el('select-all');
    all.disabled = worked.length === 0;
    all.checked = worked.length > 0 && worked.every(function (s) { return selected.has(s.id); });
    all.indeterminate = selected.size > 0 && !all.checked;
  }

  // ── Add shift ───────────────────────────────────────────

  function renderAddForm() {
    var jobs = data.jobs;
    var select = el('add-job');
    var previous = select.value;
    if (!jobs.length) {
      select.innerHTML = '<option value="">No open jobs from the last two weeks onward</option>';
      el('add-submit').disabled = true;
      el('add-role').innerHTML = '';
      return;
    }
    el('add-submit').disabled = false;
    select.innerHTML = jobs.map(function (j) {
      var label = P.day(j.date) + ' · ' + esc(j.reference + ' · ' + [j.client, j.venue].filter(Boolean).join(', ') + ' · ' + j.startTime + '–' + j.expectedFinish);
      return '<option value="' + esc(j.id) + '">' + label + '</option>';
    }).join('');
    // Open on the first upcoming job they can still go on (not already on every role).
    var today = P.todayLondon();
    function hasRoom(j) { return j.requirements.some(function (r) { return !r.alreadyOn; }); }
    var first = jobs.filter(function (j) { return j.date >= today && hasRoom(j); })[0]
      || jobs.filter(hasRoom)[0] || jobs[0];
    select.value = jobs.some(function (j) { return j.id === previous; }) ? previous : first.id;
    onJobChange();
  }

  function currentJob() {
    var id = el('add-job').value;
    return (data.jobs || []).filter(function (j) { return j.id === id; })[0];
  }

  function onJobChange() {
    var job = currentJob();
    if (!job) return;
    el('add-role').innerHTML = job.requirements.map(function (r) {
      var label = r.role + ' (' + r.filled + ' of ' + r.quantity + ')' + (r.alreadyOn ? ', already on' : '');
      return '<option value="' + esc(r.id) + '"' + (r.alreadyOn ? ' disabled' : '') + '>' + esc(label) + '</option>';
    }).join('');
    var open = job.requirements.filter(function (r) { return !r.alreadyOn; })[0];
    if (open) el('add-role').value = open.id;
    else el('add-role').insertAdjacentHTML('afterbegin', '<option value="" selected>Already on this job</option>');
    el('add-start').value = job.startTime;
    el('add-finish').value = job.expectedFinish;
    el('add-submit').disabled = !open;
    onRoleChange();
    clearWarnings();
  }

  function onRoleChange() {
    var job = currentJob();
    var req = job && job.requirements.filter(function (r) { return r.id === el('add-role').value; })[0];
    // Their own usual rate first; the role's rate on the job only when they have none.
    el('add-rate').value = data.payRate || (req ? req.workerPayRate : '');
    el('add-rate').title = req ? 'Role rate on this job: £' + req.workerPayRate + '/h' : '';
  }

  function clearWarnings() {
    el('add-warnings').classList.add('d-none');
    el('add-warnings').innerHTML = '';
    el('add-override-wrap').classList.add('d-none');
    el('add-override').value = '';
  }

  async function addShift(e) {
    e.preventDefault();
    var job = currentJob();
    if (!job || !el('add-role').value) return;
    var rateValue = el('add-rate').value;
    if (rateValue === '' || isNaN(Number(rateValue))) { AdminCore.toast('Enter a pay rate.', 'error'); return; }
    var body = {
      bookingId: job.id,
      requirementId: el('add-role').value,
      staffIds: [staffId],
      status: el('add-status').value,
      plannedStart: el('add-start').value || undefined,
      plannedFinish: el('add-finish').value || undefined,
      payRate: Number(rateValue),
    };
    if (el('add-hours').value) body.hours = Number(el('add-hours').value);
    if (el('add-override').value.trim()) body.overrideReason = el('add-override').value.trim();

    var btn = el('add-submit');
    btn.disabled = true;
    try {
      var res = await fetch(API + '/shifts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      var payload = await res.json().catch(function () { return {}; });
      if (res.ok) {
        var r0 = payload.data.results[0];
        AdminCore.toast('Shift added' + (r0.notified ? '. ' + data.firstName + ' has been told.' : ''), 'success');
        clearWarnings();
        el('add-hours').value = '';
        await load();
        return;
      }
      var result = payload.results && payload.results[0];
      var warnings = (result && result.warnings) || [];
      if (warnings.length) {
        var blocking = warnings.some(function (w) { return w.blocking; });
        el('add-warnings').innerHTML = '<div class="alert-' + (blocking ? 'error' : 'warning') + '" style="padding:10px 14px;border-radius:8px">'
          + '<strong>' + (blocking ? 'This shift is blocked:' : 'Check before going ahead:') + '</strong><ul>'
          + warnings.map(function (w) { return '<li>' + esc(w.message) + '</li>'; }).join('') + '</ul>'
          + (blocking ? 'Sort the blocking item in Ops first.' : 'Give a reason below and add the shift again.') + '</div>';
        el('add-warnings').classList.remove('d-none');
        if (!blocking) { el('add-override-wrap').classList.remove('d-none'); el('add-override').focus(); }
      } else {
        AdminCore.toast('Could not add the shift: ' + (payload.error || res.statusText), 'error');
      }
    } catch (err) {
      AdminCore.toast('Could not add the shift: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ── Edit one shift ──────────────────────────────────────

  function openEdit(id) {
    var s = findShift(id);
    if (!s) return;
    editing = s;
    var today = P.todayLondon();
    el('edit-title').textContent = (s.job && s.job.reference ? s.job.reference + ' · ' : '') + s.date;
    el('edit-summary').innerHTML = P.stateBadge(s) + ' ' + esc(s.role || '') + ', ' + esc(s.start + '–' + s.finish) + '. '
      + (s.state === 'CANCELLED' ? '' : 'Pays ' + P.money(s.pay) + ' at ' + P.rate(s.payRate) + '.');
    var hoursEditable = (s.state === 'BOOKED' || s.state === 'WORKED') && !s.invoiced;
    el('edit-hours-wrap').classList.toggle('d-none', !hoursEditable);
    el('edit-hours').value = s.hours != null ? s.hours : '';
    el('edit-notes').value = s.notes || '';
    el('edit-reason').value = '';
    el('edit-worked').classList.toggle('d-none', !(s.state === 'BOOKED' && s.status === 'CONFIRMED' && s.date <= today));
    var cancel = el('edit-cancel-shift');
    cancel.classList.toggle('d-none', s.state !== 'BOOKED');
    cancel.dataset.armed = '';
    cancel.textContent = 'Cancel shift';
    el('edit-modal').classList.remove('d-none');
  }

  function closeEdit() {
    el('edit-modal').classList.add('d-none');
    editing = null;
  }

  async function patchShift(body, message) {
    if (!editing) return;
    var reason = el('edit-reason').value.trim();
    if (reason) body.reason = reason;
    try {
      await AdminCore.fetchJSON(API + '/shifts/' + encodeURIComponent(editing.id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      closeEdit();
      AdminCore.toast(message, 'success');
      await load();
    } catch (e) {
      AdminCore.toast(e.message, 'error');
    }
  }

  function changedFields() {
    var body = {};
    var hours = el('edit-hours').value;
    if (!el('edit-hours-wrap').classList.contains('d-none') && hours !== '' && Number(hours) !== editing.hours) body.hours = Number(hours);
    var notes = el('edit-notes').value.trim();
    if (notes !== (editing.notes || '')) body.notes = notes || null;
    return body;
  }

  el('edit-save').addEventListener('click', function () {
    var body = changedFields();
    if (!Object.keys(body).length) { closeEdit(); return; }
    patchShift(body, 'Shift saved');
  });
  el('edit-worked').addEventListener('click', function () {
    var body = { status: 'WORKED' };
    var changed = changedFields();
    if (changed.hours != null) body.hours = changed.hours;
    if (changed.notes !== undefined) body.notes = changed.notes;
    patchShift(body, 'Marked worked. It now shows as owed.');
  });
  el('edit-cancel-shift').addEventListener('click', function () {
    var btn = el('edit-cancel-shift');
    if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Click again to cancel'; return; }
    patchShift({ status: 'CANCELLED' }, 'Shift cancelled');
  });
  el('edit-modal').addEventListener('click', function (e) {
    if (e.target === el('edit-modal') || e.target.closest('[data-close]')) closeEdit();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !el('edit-modal').classList.contains('d-none')) closeEdit();
    if (e.key === 'Escape' && !el('ask-modal').classList.contains('d-none')) closeAskModal();
    if (e.key === 'Escape' && !el('details-modal').classList.contains('d-none')) closeDetails();
  });

  // ── Events ──────────────────────────────────────────────

  document.addEventListener('click', async function (e) {
    var edit = e.target.closest('[data-edit]');
    if (edit) { openEdit(edit.dataset.edit); return; }
    var doc = e.target.closest('[data-doc]');
    if (doc) {
      // The scan is served through a short-lived signed link.
      var win = window.open('', '_blank');
      try {
        var out = await AdminCore.fetchJSON(doc.dataset.doc);
        if (win) win.location.href = out.signedUrl || out.url; else window.location.href = out.signedUrl || out.url;
      } catch (err) {
        if (win) win.close();
        AdminCore.toast('Could not open the document: ' + err.message, 'error');
      }
      return;
    }
    var a = e.target.closest('[data-action="reload"]');
    if (a) load();
  });

  el('history-body').addEventListener('change', function (e) {
    var box = e.target.closest('[data-select]');
    if (!box) return;
    if (box.checked) selected.add(box.dataset.select); else selected.delete(box.dataset.select);
    syncSelection();
  });
  el('select-all').addEventListener('change', function () {
    var on = el('select-all').checked;
    data.history.forEach(function (s) { if (s.state === 'WORKED') { if (on) selected.add(s.id); else selected.delete(s.id); } });
    renderHistory();
  });
  el('history-filter').addEventListener('change', renderHistory);
  el('mark-paid-btn').addEventListener('click', function () {
    var ids = Array.from(selected);
    var total = ids.reduce(function (sum, id) { var s = findShift(id); return sum + (s ? P.pence(s.owed) : 0); }, 0);
    P.openMarkPaid({ ids: ids, totalPence: total, staffId: data.id, staffName: data.name, onDone: function () { selected.clear(); load(); } });
  });

  // ── Payments: what was recorded as paid, and reversing a mistake ───────

  async function loadPayments() {
    var body = el('payments-body');
    try {
      var list = await AdminCore.fetchJSON(API + '/staff-payments?staffId=' + encodeURIComponent(staffId));
      el('payments-count').textContent = list.length ? list.length + ' entr' + (list.length === 1 ? 'y' : 'ies') : '';
      body.innerHTML = list.length ? list.map(function (p) {
        var rev = p.kind === 'REVERSAL';
        var shifts = p.allocations.map(function (a) { return P.day(a.date) + (a.job ? ' ' + esc(a.job) : '') + ' ' + P.money((a.amountPence / 100).toFixed(2)); }).join('<br>');
        return '<tr' + (p.reversed ? ' class="text-muted"' : '') + '>'
          + '<td>' + P.day(p.paidOn) + '</td>'
          + '<td>' + (rev ? 'Reversal' : 'Payment') + (p.reversed ? ' <span class="as-badge">Reversed</span>' : '') + (p.reason ? '<div class="text-muted fs-sm">' + esc(p.reason) + '</div>' : '') + '</td>'
          + '<td class="num">' + (rev ? '−' : '') + esc(P.fromPence(p.amountPence)) + '</td>'
          + '<td>' + esc(p.method) + (p.reference ? '<div class="text-muted fs-sm">' + esc(p.reference) + '</div>' : '') + '</td>'
          + '<td class="fs-sm">' + (shifts || '-') + '</td>'
          + '<td>' + esc(p.recordedBy) + '<div class="text-muted fs-sm">' + esc(AdminCore.formatDate(p.recordedAt)) + '</div></td>'
          + '<td class="as-row-actions">' + (!rev && !p.reversed ? '<button class="btn btn-danger-quiet btn-sm" data-reverse-pay="' + esc(p.id) + '">Reverse</button>' : '') + '</td>'
          + '</tr>';
      }).join('') : '<tr><td colspan="7" class="empty-state">No payments recorded yet. Shifts marked paid before payments were recorded show their date in History.</td></tr>';
      AdminCore.labelCards(body.closest('table'));
    } catch (e) {
      body.innerHTML = '<tr><td colspan="7" class="empty-state">Could not load payments: ' + esc(e.message) + '</td></tr>';
    }
  }

  el('payments-body').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-reverse-pay]');
    if (!b) return;
    var reason = await AdminCore.ask('Why is this payment being reversed? The shifts it paid will show as owed again. The reason is kept with it.', { title: 'Reverse this payment', label: 'Reason', ok: 'Reverse payment', danger: true, multiline: true });
    if (reason == null) return;
    try {
      await AdminCore.fetchJSON(API + '/staff-payments/' + encodeURIComponent(b.dataset.reversePay) + '/reverse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim(), requestKey: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'k' + Date.now() + Math.random().toString(36).slice(2) }),
      });
      AdminCore.toast('Payment reversed. The invoice is not affected.', 'success');
      load();
    } catch (err) { AdminCore.toast('Could not reverse: ' + err.message, 'error'); }
  });

  el('add-job').addEventListener('change', onJobChange);
  el('add-role').addEventListener('change', function () { onRoleChange(); clearWarnings(); });
  el('add-form').addEventListener('submit', addShift);

  load();
}());
