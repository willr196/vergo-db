/**
 * admin-pay-common.js: shared by the Staff list, a staff profile and the pay run.
 *
 * Money arrives from the API as strings ("87.00") worked out in Decimal on the
 * server. This page never multiplies a rate by hours; when it adds up a
 * selection it does so in whole pence, so a total on screen is exact.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;

  /** "1234.50" -> 123450 */
  function pence(value) {
    if (value == null || value === '') return 0;
    var s = String(value);
    var neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    var parts = s.split('.');
    var p = parseInt(parts[0] || '0', 10) * 100 + parseInt(((parts[1] || '') + '00').slice(0, 2), 10);
    return neg ? -p : p;
  }

  /** 123450 -> "£1,234.50" */
  function fromPence(p) {
    var neg = p < 0;
    p = Math.abs(p);
    var pounds = String(Math.floor(p / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var pp = String(p % 100);
    return (neg ? '-' : '') + '£' + pounds + '.' + (pp.length < 2 ? '0' + pp : pp);
  }

  function money(value) {
    if (value == null || value === '') return '<span class="text-muted">-</span>';
    return esc(fromPence(pence(value)));
  }

  function rate(value) {
    if (value == null || value === '') return '<span class="text-muted">Not set</span>';
    return esc(fromPence(pence(value))) + '<span class="text-muted">/h</span>';
  }

  var WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** "2026-11-27" -> "Fri 27 Nov 2026" (a calendar date, no time zone involved) */
  function day(ymd, withYear) {
    if (!ymd) return '<span class="text-muted">-</span>';
    var p = String(ymd).slice(0, 10).split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return esc(WEEKDAY[d.getUTCDay()] + ' ' + p[2] + ' ' + MONTH[p[1] - 1] + (withYear === false ? '' : ' ' + p[0]));
  }

  /** Today in London as YYYY-MM-DD. */
  function todayLondon() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  }

  function addDays(ymd, n) {
    var p = ymd.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }

  function mondayOf(ymd) {
    var p = ymd.split('-').map(Number);
    var dow = (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7;
    return addDays(ymd, -dow);
  }

  /** The state badge for a shift, with the detail that matters for pay. */
  function stateBadge(s) {
    if (s.state === 'PAID') return '<span class="badge badge-HIRED">Paid</span>';
    if (s.state === 'WORKED') return '<span class="badge badge-REVIEWING">Worked, unpaid</span>';
    if (s.state === 'CANCELLED') {
      var label = s.replaced ? 'Replaced' : s.status === 'NO_SHOW' ? 'No show' : s.status === 'REJECTED' ? 'Declined' : 'Cancelled';
      return '<span class="badge badge-CANCELLED">' + label + '</span>';
    }
    if (s.disputed) return '<span class="badge badge-REJECTED">Timesheet disputed</span>';
    if (s.awaitingTimesheet) return '<span class="badge badge-warning">Awaiting timesheet</span>';
    if (s.offered) return '<span class="badge badge-PENDING">Offered</span>';
    return '<span class="badge badge-UPCOMING">Booked</span>';
  }

  function jobCell(s) {
    var j = s.job || {};
    var line = [j.client, j.venue].filter(Boolean).join(' · ');
    return '<div class="as-stack">'
      + '<a class="detail-link" href="/ops#/booking/' + esc(j.id || '') + '">' + esc(j.reference || 'Job') + '</a>'
      + (line ? '<span class="text-muted fs-sm">' + esc(line) + '</span>' : '')
      + '</div>';
  }

  function hoursCell(s) {
    if (s.hours == null) return '<span class="text-muted">-</span>';
    var paid = s.paidHours != null && s.paidHours !== s.hours && s.state !== 'CANCELLED';
    return esc(String(s.hours)) + (paid ? '<div class="text-muted fs-sm" title="Paid on the minimum hours">paid ' + esc(String(s.paidHours)) + '</div>' : '');
  }

  // ── Mark employee paid dialog ───────────────────────────
  // Records money VERGO has already paid (ops/payments.ts); it never sends any.

  var METHODS = ['Bank transfer', 'Cash', 'Payroll provider', 'Cheque', 'Other'];

  var modalHtml = '<div class="modal-backdrop d-none" id="pay-modal" role="dialog" aria-modal="true" aria-labelledby="pay-modal-title">'
    + '<div class="modal modal-sm">'
    + '<div class="modal-header"><h2 id="pay-modal-title">Mark employee paid</h2><button class="modal-close" data-pay-close aria-label="Close">&times;</button></div>'
    + '<div class="modal-body">'
    + '<p id="pay-modal-summary" class="mb-2"></p>'
    + '<div class="form-group mb-2" id="pay-modal-amount-row"><label class="as-label" for="pay-modal-amount">Amount paid (£)</label><input class="as-input" type="number" step="0.01" min="0.01" id="pay-modal-amount">'
    + '<div class="text-muted fs-sm" id="pay-modal-amount-hint"></div></div>'
    + '<div class="form-group mb-2"><label class="as-label" for="pay-modal-date">Paid on</label><input class="as-input" type="date" id="pay-modal-date"></div>'
    + '<div class="form-group mb-2"><label class="as-label" for="pay-modal-method">Method</label><select class="as-input" id="pay-modal-method">'
    + METHODS.map(function (m) { return '<option>' + m + '</option>'; }).join('') + '</select></div>'
    + '<div class="form-group"><label class="as-label" for="pay-modal-ref">Reference <span class="text-muted">(optional)</span></label><input class="as-input" id="pay-modal-ref" maxlength="120" placeholder="BACS reference, payroll run…"></div>'
    + '<label class="as-check mt-2"><input type="checkbox" id="pay-modal-confirm"> <span>This money has already gone to them. Recording it doesn\'t send anything.</span></label>'
    + '<p class="text-muted fs-sm mt-2">Pay here is before tax and deductions: net pay isn\'t held in VERGO, so check the amount against payroll. Only worked, unpaid shifts are paid; anything else is left alone.</p>'
    + '</div>'
    + '<div class="modal-footer"><button class="btn btn-ghost" data-pay-close>Cancel</button><button class="btn btn-primary" id="pay-modal-go">Record payment</button></div>'
    + '</div></div>';

  var pending = null;

  function ensureModal() {
    if (document.getElementById('pay-modal')) return;
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    var modal = document.getElementById('pay-modal');
    modal.addEventListener('click', function (e) {
      if (e.target === modal || e.target.closest('[data-pay-close]')) closeModal();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.classList.contains('d-none')) closeModal(); });
    document.getElementById('pay-modal-go').addEventListener('click', submit);
  }

  function closeModal() {
    document.getElementById('pay-modal').classList.add('d-none');
    pending = null;
  }

  function newKey() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'k' + Date.now() + Math.random().toString(36).slice(2); }

  /**
   * "Mark employee paid". opts: { ids, totalPence (what the shifts still owe),
   * staffId, staffName, periodStart, periodEnd, defaultReference, onDone(result) }.
   * With staffId it is one person and the amount can be part of what is owed;
   * without, each person's shifts are paid in full.
   */
  function openMarkPaid(opts) {
    ensureModal();
    pending = Object.assign({ key: newKey() }, opts);
    var n = opts.ids.length;
    var one = !!opts.staffId;
    document.getElementById('pay-modal-summary').innerHTML =
      (one && opts.staffName ? '<strong>' + esc(opts.staffName) + '</strong>' + (opts.periodStart ? ', ' + day(opts.periodStart) + ' to ' + day(opts.periodEnd) : '') + '<br>' : '')
      + '<strong>' + n + ' shift' + (n === 1 ? '' : 's') + '</strong>, ' + esc(fromPence(opts.totalPence || 0)) + ' still owed' + (one ? '' : ' in all, each paid in full') + '.';
    document.getElementById('pay-modal-amount-row').classList.toggle('d-none', !one);
    var amount = document.getElementById('pay-modal-amount');
    amount.value = ((opts.totalPence || 0) / 100).toFixed(2);
    amount.max = ((opts.totalPence || 0) / 100).toFixed(2);
    document.getElementById('pay-modal-amount-hint').textContent = 'Less than what is owed is a part payment: the rest stays owed, oldest shift paid first.';
    var date = document.getElementById('pay-modal-date');
    date.value = todayLondon();
    date.max = todayLondon();
    document.getElementById('pay-modal-method').value = 'Bank transfer';
    document.getElementById('pay-modal-ref').value = opts.defaultReference || '';
    document.getElementById('pay-modal-confirm').checked = false;
    document.getElementById('pay-modal').classList.remove('d-none');
    (one ? amount : document.getElementById('pay-modal-ref')).focus();
  }

  async function submit() {
    if (!pending) return;
    var btn = document.getElementById('pay-modal-go');
    var opts = pending;
    if (!document.getElementById('pay-modal-confirm').checked) {
      AdminCore.toast('Tick to confirm the money has already been paid.', 'error');
      return;
    }
    var paidOn = document.getElementById('pay-modal-date').value || todayLondon();
    var method = document.getElementById('pay-modal-method').value;
    var ref = document.getElementById('pay-modal-ref').value.trim();
    btn.disabled = true;
    try {
      var result, msg;
      var post = function (url, body) {
        return AdminCore.fetchJSON(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      };
      if (opts.staffId) {
        var amountPence = Math.round(Number(document.getElementById('pay-modal-amount').value) * 100);
        if (!(amountPence > 0)) throw new Error('Enter the amount paid.');
        if (amountPence > opts.totalPence) throw new Error('That is more than these shifts owe (' + fromPence(opts.totalPence) + ').');
        result = await post('/api/v1/ops/staff-payments', {
          staffId: opts.staffId, shiftIds: opts.ids, amountPence: amountPence, paidOn: paidOn, method: method,
          reference: ref || undefined, requestKey: opts.key, expectedOwedPence: opts.totalPence, confirmed: true,
          periodStart: opts.periodStart || undefined, periodEnd: opts.periodEnd || undefined,
        });
        msg = fromPence(amountPence) + ' recorded' + (amountPence < opts.totalPence ? ', ' + fromPence(opts.totalPence - amountPence) + ' still owed' : '');
      } else {
        result = await post('/api/v1/ops/shifts/mark-paid', { ids: opts.ids, paidAt: paidOn, method: method, reference: ref || undefined, requestKey: opts.key });
        msg = result.paid + ' shift' + (result.paid === 1 ? '' : 's') + ' paid, ' + fromPence(pence(result.total));
        if (result.skipped && result.skipped.length) msg += ' (' + result.skipped.length + ' skipped)';
      }
      closeModal();
      AdminCore.toast(msg, 'success');
      if (opts.onDone) opts.onDone(result);
    } catch (e) {
      AdminCore.toast('Could not record the payment: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  /** "incl. £4.00 night pay" under a shift's pay, when it has hours after midnight. */
  function nightNote(s) {
    return s && pence(s.nightPay) > 0 ? '<div class="text-muted fs-sm" title="Extra pay for the hours after midnight (more on New Year\'s Eve)">incl. ' + esc(fromPence(pence(s.nightPay))) + ' night pay</div>' : '';
  }

  window.AdminPay = {
    nightNote: nightNote,
    pence: pence, fromPence: fromPence, money: money, rate: rate, day: day,
    todayLondon: todayLondon, addDays: addDays, mondayOf: mondayOf,
    stateBadge: stateBadge, jobCell: jobCell, hoursCell: hoursCell,
    openMarkPaid: openMarkPaid,
  };
}());
