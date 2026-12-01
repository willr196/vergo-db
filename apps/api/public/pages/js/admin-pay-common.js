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

  // ── Mark paid dialog ────────────────────────────────────

  var modalHtml = '<div class="modal-backdrop d-none" id="pay-modal" role="dialog" aria-modal="true" aria-labelledby="pay-modal-title">'
    + '<div class="modal modal-sm">'
    + '<div class="modal-header"><h2 id="pay-modal-title">Mark as paid</h2><button class="modal-close" data-pay-close aria-label="Close">&times;</button></div>'
    + '<div class="modal-body">'
    + '<p id="pay-modal-summary" class="mb-2"></p>'
    + '<div class="form-group mb-2"><label class="as-label" for="pay-modal-date">Paid on</label><input class="as-input" type="date" id="pay-modal-date"></div>'
    + '<div class="form-group"><label class="as-label" for="pay-modal-ref">Reference <span class="text-muted">(optional)</span></label><input class="as-input" id="pay-modal-ref" maxlength="120" placeholder="BACS reference, payroll run…"></div>'
    + '<p class="text-muted fs-sm mt-2">Only worked, unpaid shifts are marked. Anything else is left alone.</p>'
    + '</div>'
    + '<div class="modal-footer"><button class="btn btn-ghost" data-pay-close>Cancel</button><button class="btn btn-primary" id="pay-modal-go">Mark paid</button></div>'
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

  /**
   * Ask for the payment date and reference, then mark the shifts paid.
   * opts: { ids, totalPence, defaultReference, onDone(result) }
   */
  function openMarkPaid(opts) {
    ensureModal();
    pending = opts;
    var n = opts.ids.length;
    document.getElementById('pay-modal-summary').innerHTML =
      '<strong>' + n + ' shift' + (n === 1 ? '' : 's') + '</strong>, ' + esc(fromPence(opts.totalPence || 0)) + ' in all.';
    var date = document.getElementById('pay-modal-date');
    date.value = todayLondon();
    date.max = todayLondon();
    document.getElementById('pay-modal-ref').value = opts.defaultReference || '';
    document.getElementById('pay-modal').classList.remove('d-none');
    document.getElementById('pay-modal-ref').focus();
  }

  async function submit() {
    if (!pending) return;
    var btn = document.getElementById('pay-modal-go');
    var opts = pending;
    btn.disabled = true;
    try {
      var body = { ids: opts.ids, paidAt: document.getElementById('pay-modal-date').value || undefined };
      var ref = document.getElementById('pay-modal-ref').value.trim();
      if (ref) body.reference = ref;
      var result = await AdminCore.fetchJSON('/api/v1/ops/shifts/mark-paid', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      closeModal();
      var msg = result.paid + ' shift' + (result.paid === 1 ? '' : 's') + ' marked paid, ' + fromPence(pence(result.total));
      if (result.skipped && result.skipped.length) msg += ' (' + result.skipped.length + ' skipped)';
      AdminCore.notify(msg, 'success');
      if (opts.onDone) opts.onDone(result);
    } catch (e) {
      AdminCore.notify('Could not mark paid: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  window.AdminPay = {
    pence: pence, fromPence: fromPence, money: money, rate: rate, day: day,
    todayLondon: todayLondon, addDays: addDays, mondayOf: mondayOf,
    stateBadge: stateBadge, jobCell: jobCell, hoursCell: hoursCell,
    openMarkPaid: openMarkPaid,
  };
}());
