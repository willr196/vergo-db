/**
 * admin-payroll-history.js: People > Payments. Every payment to staff in one
 * dated list: those recorded through Pay run (StaffPayment, with reversals)
 * and past payments entered for the payroll record (HistoricPayment, which
 * Ops > Payroll history used to hold; /ops#/payroll lands here). Past ones
 * are added, edited and imported here; a Pay run payment is reversed on the
 * person's profile. Records only: nothing here moves money or works out tax.
 * APIs: /api/v1/ops/staff-payments, /api/v1/ops/payroll-history.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;
  var OPS = '/api/v1/ops';
  var rows = [];
  var past = {};
  var people = [];
  var editing = null;
  var seq = 0;

  function el(id) { return document.getElementById(id); }
  function gbp(n) { return P.fromPence(Math.round(Number(n || 0) * 100)); }

  // The UK tax year so far: from 6 April.
  function taxYearStart(today) {
    var y = Number(today.slice(0, 4));
    var start = y + '-04-06';
    return today >= start ? start : (y - 1) + '-04-06';
  }

  function query() {
    var q = new URLSearchParams();
    q.set('from', el('f-from').value);
    q.set('to', el('f-to').value);
    return q;
  }

  function syncUrl() {
    var u = new URLSearchParams();
    ['person', 'from', 'to', 'kind'].forEach(function (k) { var v = el('f-' + k).value; if (v) u.set(k, v); });
    history.replaceState(null, '', location.pathname + '?' + u.toString());
  }

  async function loadPeople() {
    try {
      var d = await AdminCore.fetchJSON(OPS + '/staff-pay?show=all');
      people = (d.staff || []).map(function (s) { return { id: s.id, name: s.name }; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      var opts = people.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
      var keep = el('f-person').value || new URLSearchParams(location.search).get('person') || '';
      el('f-person').innerHTML = '<option value="">Everyone</option>' + opts;
      el('f-person').value = keep;
      el('pp-user').innerHTML = '<option value="">Not matched</option>' + opts;
    } catch (e) { /* the list still loads; the person filter stays at Everyone */ }
  }

  async function load() {
    var mine = ++seq;
    syncUrl();
    var q = query();
    var person = el('f-person').value;
    var runQ = new URLSearchParams(q); if (person) runQ.set('staffId', person);
    var pastQ = new URLSearchParams(q); if (person) pastQ.set('userId', person);
    try {
      var both = await Promise.all([
        AdminCore.fetchJSON(OPS + '/staff-payments?' + runQ.toString()),
        AdminCore.fetchJSON(OPS + '/payroll-history?' + pastQ.toString()),
      ]);
      if (mine !== seq) return;
      past = {};
      var run = both[0].map(function (p) {
        return { source: 'run', id: p.id, date: p.paidOn, person: p.staffName, staffId: p.staffId, pence: p.kind === 'REVERSAL' ? -p.amountPence : p.amountPence, p: p };
      });
      var hist = both[1].rows.map(function (h) {
        past[h.id] = h;
        return { source: 'past', id: h.id, date: h.paymentDate, person: h.workerName, staffId: h.userId, pence: Math.round((h.grossTransferred || 0) * 100), h: h };
      });
      rows = run.concat(hist).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
      var runTotal = run.reduce(function (t, r) { return t + r.pence; }, 0);
      var pastTotal = hist.reduce(function (t, r) { return t + r.pence; }, 0);
      var checks = hist.filter(needsChecks);
      el('k-run').textContent = P.fromPence(runTotal);
      el('k-run-sub').textContent = run.filter(function (r) { return r.p.kind === 'PAYMENT'; }).length + ' payments, after reversals';
      el('k-past').textContent = P.fromPence(pastTotal);
      el('k-past-sub').textContent = hist.length + ' entered, gross transferred';
      el('k-checks').textContent = checks.length;
      render();
      AdminCore.stampUpdated();
    } catch (e) {
      el('pp-body').innerHTML = '<tr><td colspan="6" class="empty-state">Failed to load: ' + esc(e.message) + '</td></tr>';
    }
  }

  function needsChecks(r) { return !(r.h.payrollCorrected && r.h.fpsSubmitted && r.h.hmrcReconciled); }

  function shown() {
    var kind = el('f-kind').value;
    return rows.filter(function (r) {
      if (kind === 'run') return r.source === 'run';
      if (kind === 'past') return r.source === 'past';
      if (kind === 'checks') return r.source === 'past' && needsChecks(r);
      return true;
    });
  }

  function check(on, done, todo) { return '<span class="badge ' + (on ? 'badge-success' : 'badge-warning') + '">' + (on ? '&#10003; ' + esc(done) : esc(todo)) + '</span>'; }

  function rowHtml(r) {
    var who = r.staffId ? '<a class="detail-link" href="/admin-staff-profile?id=' + encodeURIComponent(r.staffId) + '">' + esc(r.person) + '</a>' : esc(r.person) + ' <span class="badge badge-muted">not matched</span>';
    if (r.source === 'run') {
      var p = r.p;
      var shifts = p.allocations.map(function (a) { return a.job || a.role || ''; }).filter(Boolean);
      var what = p.kind === 'REVERSAL'
        ? '<strong>Reversal</strong><div class="text-muted fs-sm">' + esc(p.reason || '') + '</div>'
        : '<strong>Pay run</strong>' + (p.reversed ? ' <span class="badge badge-muted">Reversed</span>' : '')
          + '<div class="text-muted fs-sm">' + esc([p.method, p.reference].filter(Boolean).join(' · '))
          + (p.allocations.length ? ' · ' + p.allocations.length + ' shift' + (p.allocations.length === 1 ? '' : 's') + (shifts.length ? ' (' + esc(Array.from(new Set(shifts)).slice(0, 3).join(', ')) + ')' : '') : '') + '</div>';
      return '<tr><td>' + P.day(r.date) + '</td><td>' + who + '</td><td>' + what + '</td>'
        + '<td class="num">' + P.fromPence(r.pence) + '</td><td>-</td>'
        + '<td><div class="as-row-actions">' + (r.staffId ? '<a class="btn btn-ghost btn-sm" href="/admin-staff-profile?id=' + encodeURIComponent(r.staffId) + '#payments">Open</a>' : '') + '</div></td></tr>';
    }
    var h = r.h;
    var bits = [];
    if (h.hours != null) bits.push(h.hours + 'h');
    if (h.basePay != null) bits.push('base ' + gbp(h.basePay));
    if (h.holidayPay != null) bits.push('holiday ' + gbp(h.holidayPay));
    if (h.notes) bits.push(h.notes);
    return '<tr><td>' + P.day(r.date) + '</td><td>' + who + '</td>'
      + '<td><strong>Past payment</strong>' + (bits.length ? '<div class="text-muted fs-sm">' + esc(bits.join(' · ')) + '</div>' : '') + '</td>'
      + '<td class="num">' + P.fromPence(r.pence) + '</td>'
      + '<td>' + check(h.payrollCorrected, 'Corrected', 'Not corrected') + ' ' + check(h.fpsSubmitted, 'FPS filed', 'FPS not filed') + ' ' + check(h.hmrcReconciled, 'Reconciled', 'Not reconciled') + '</td>'
      + '<td><div class="as-row-actions"><button class="btn btn-ghost btn-sm" data-edit="' + esc(h.id) + '">Edit</button></div></td></tr>';
  }

  function render() {
    var list = shown();
    el('pp-count').textContent = list.length + ' payment' + (list.length === 1 ? '' : 's');
    el('pp-body').innerHTML = list.length ? list.map(rowHtml).join('')
      : '<tr><td colspan="6" class="empty-state">No payments in this range.</td></tr>';
  }

  // ── Add or edit a past payment ────────────────────────────────────────
  function openForm(h) {
    editing = h ? h.id : null;
    var f = el('pp-form');
    f.reset();
    el('pp-title').textContent = h ? 'Edit past payment' : 'Add past payment';
    if (h) {
      ['userId', 'workerName', 'paymentDate', 'grossTransferred', 'hours', 'basePay', 'holidayPay', 'notes'].forEach(function (k) {
        f.elements[k].value = h[k] == null ? '' : h[k];
      });
      ['payrollCorrected', 'fpsSubmitted', 'hmrcReconciled'].forEach(function (k) { f.elements[k].checked = !!h[k]; });
    } else {
      f.elements.userId.value = el('f-person').value;
      syncName();
    }
    el('pp-modal').classList.remove('d-none');
    el('pp-name').focus();
  }
  function closeForm() { el('pp-modal').classList.add('d-none'); }
  function syncName() {
    var id = el('pp-user').value;
    var p = people.filter(function (x) { return x.id === id; })[0];
    if (p && !el('pp-name').value) el('pp-name').value = p.name;
  }
  el('pp-user').addEventListener('change', syncName);
  el('pp-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = el('pp-form');
    var num = function (k) { var v = f.elements[k].value.trim(); return v === '' ? null : Number(v); };
    var body = {
      userId: f.elements.userId.value || null,
      workerName: f.elements.workerName.value.trim(),
      paymentDate: f.elements.paymentDate.value,
      grossTransferred: num('grossTransferred'),
      hours: num('hours'), basePay: num('basePay'), holidayPay: num('holidayPay'),
      notes: f.elements.notes.value.trim() || undefined,
      payrollCorrected: f.elements.payrollCorrected.checked,
      fpsSubmitted: f.elements.fpsSubmitted.checked,
      hmrcReconciled: f.elements.hmrcReconciled.checked,
    };
    AdminCore.withLoading(el('pp-save'), async function () {
      await AdminCore.fetchJSON(OPS + '/payroll-history' + (editing ? '/' + encodeURIComponent(editing) : ''), {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      closeForm();
      AdminCore.toast(editing ? 'Payment updated' : 'Payment added', 'success');
      load();
    }).catch(function (err) { AdminCore.toast(err.message, 'error'); });
  });
  el('pp-modal').addEventListener('click', function (e) {
    if (e.target === el('pp-modal') || e.target.closest('[data-pp-close]')) closeForm();
  });

  // ── Import past payments (CSV): check, then import ────────────────────
  function openImport() { el('imp-preview').innerHTML = ''; el('imp-go').disabled = true; el('imp-modal').classList.remove('d-none'); el('imp-csv').focus(); }
  function closeImport() { el('imp-modal').classList.add('d-none'); }
  async function sendImport(commit) {
    var btn = el(commit ? 'imp-go' : 'imp-check');
    try {
      var d = await AdminCore.withLoading(btn, function () {
        return AdminCore.fetchJSON(OPS + '/payroll-history/import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv: el('imp-csv').value, commit: commit }),
        });
      });
      var bad = d.rows.filter(function (r) { return r.errors.length; }).length;
      el('imp-preview').innerHTML = '<p class="fs-sm"><strong>' + (commit ? 'Imported ' + d.created : d.rows.length + ' line' + (d.rows.length === 1 ? '' : 's') + ' read') + '</strong>'
        + (bad ? ' · <span class="text-error">' + bad + ' with problems: fix ' + (bad === 1 ? 'it' : 'them') + ' and check again</span>' : '') + '</p>'
        + '<div class="as-table-wrap"><table><thead><tr><th>Line</th><th>Name</th><th>Paid on</th><th class="num">Gross</th><th>Matched</th><th>Result</th></tr></thead><tbody>'
        + d.rows.map(function (r) {
          var result = r.errors.length ? '<span class="text-error">' + esc(r.errors.join('; ')) + '</span>' : r.duplicate ? 'Already on file, skipped' : commit ? 'Imported' : 'Will import';
          return '<tr><td>' + r.line + '</td><td>' + esc(r.data.workerName || '') + '</td><td>' + esc(r.data.paymentDate || '') + '</td><td class="num">' + gbp(r.data.grossTransferred) + '</td><td>' + (r.matched ? 'Yes' : 'No') + '</td><td>' + result + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      el('imp-go').disabled = commit || bad > 0 || d.rows.every(function (r) { return r.duplicate; });
      if (commit) { AdminCore.toast('Imported ' + d.created + ' payment' + (d.created === 1 ? '' : 's'), 'success'); load(); }
    } catch (e) {
      el('imp-preview').innerHTML = '<p class="text-error fs-sm">' + esc(e.message) + '</p>';
    }
  }
  el('imp-file').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (file) file.text().then(function (t) { el('imp-csv').value = t; sendImport(false); });
  });
  el('imp-csv').addEventListener('input', function () { el('imp-go').disabled = true; });
  el('imp-check').addEventListener('click', function () { sendImport(false); });
  el('imp-go').addEventListener('click', function () { sendImport(true); });
  el('imp-modal').addEventListener('click', function (e) {
    if (e.target === el('imp-modal') || e.target.closest('[data-imp-close]')) closeImport();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!el('pp-modal').classList.contains('d-none')) closeForm();
    if (!el('imp-modal').classList.contains('d-none')) closeImport();
  });

  // ── Wiring ────────────────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-action]');
    if (a && a.dataset.action === 'add') openForm(null);
    if (a && a.dataset.action === 'import') openImport();
    if (a && a.dataset.action === 'export-csv') {
      var lines = shown().map(function (r) {
        var h = r.h || {};
        return {
          'Paid on': r.date, Name: r.person, Kind: r.source === 'run' ? (r.p.kind === 'REVERSAL' ? 'Reversal' : 'Pay run') : 'Past payment',
          Amount: (r.pence / 100).toFixed(2), Method: r.p ? r.p.method || '' : '', Reference: r.p ? r.p.reference || '' : '',
          Hours: h.hours == null ? '' : h.hours, 'Base pay': h.basePay == null ? '' : h.basePay, 'Holiday pay': h.holidayPay == null ? '' : h.holidayPay,
          'Payroll corrected': r.source === 'past' ? (h.payrollCorrected ? 'Yes' : 'No') : '', 'FPS submitted': r.source === 'past' ? (h.fpsSubmitted ? 'Yes' : 'No') : '',
          'HMRC reconciled': r.source === 'past' ? (h.hmrcReconciled ? 'Yes' : 'No') : '', Notes: r.source === 'past' ? h.notes || '' : (r.p.reason || ''),
        };
      });
      if (lines.length) AdminCore.exportCSV(lines, 'staff-payments-' + el('f-from').value + '-to-' + el('f-to').value);
    }
    var ed = e.target.closest('[data-edit]');
    if (ed) openForm(past[ed.dataset.edit]);
  });
  el('f-person').addEventListener('change', load);
  el('f-from').addEventListener('change', function () { if (el('f-from').value) load(); });
  el('f-to').addEventListener('change', function () { if (el('f-to').value) load(); });
  el('f-kind').addEventListener('change', function () { syncUrl(); render(); });

  // Filters from the address (a link from Ops, a bookmark); else this tax year.
  (function () {
    var q = new URLSearchParams(location.search);
    var today = P.todayLondon();
    var ok = /^\d{4}-\d{2}-\d{2}$/;
    el('f-from').value = ok.test(q.get('from') || '') ? q.get('from') : taxYearStart(today);
    el('f-to').value = ok.test(q.get('to') || '') ? q.get('to') : today;
    if (q.get('kind')) el('f-kind').value = q.get('kind');
    if (q.get('person')) el('f-person').innerHTML = '<option value="' + esc(q.get('person')) + '" selected>Loading…</option>';
  }());

  AdminCore.onRefresh(load);
  loadPeople().then(load);
}());
