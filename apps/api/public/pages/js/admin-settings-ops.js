/**
 * admin-settings-ops.js: Settings > Pay and pension, and Settings > Client
 * terms. What Ops > Settings held, moved into the one Settings page
 * (/ops#/settings lands here). The same Ops routes and the same rules:
 * pension settings drive review alerts only (nothing here enrols anyone);
 * saving the KID pay example makes a new KID version; saving commercial
 * terms makes a new Terms version that clients must accept and the owner
 * must review again. ?tab=pay or ?tab=terms opens a tab.
 * APIs: GET/PUT /api/v1/ops/settings, /api/v1/ops/commercial-terms.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var OPS = '/api/v1/ops';
  var FREQ = [['weekly', 'Weekly'], ['fortnightly', 'Fortnightly'], ['four_weekly', 'Four-weekly'], ['monthly', 'Monthly']];

  function el(id) { return document.getElementById(id); }
  function put(key, value) {
    return AdminCore.fetchJSON(OPS + '/settings/' + key, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: value }) });
  }
  function input(id, label, value, type, extra) {
    extra = extra || {};
    var v = value == null ? '' : value;
    var control = type === 'checkbox'
      ? '<label class="fs-sm"><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '> ' + esc(label) + '</label>'
      : type === 'select'
        ? '<select class="as-input" id="' + id + '">' + extra.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(v) === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'
        : '<input class="as-input" id="' + id + '" type="' + type + '" value="' + esc(String(v)) + '"' + (extra.attrs || '') + '>';
    return '<div class="form-group' + (extra.wide ? ' st-wide' : '') + '">'
      + (type === 'checkbox' ? '' : '<label class="as-label" for="' + id + '">' + esc(label) + '</label>')
      + control + (extra.hint ? '<p class="text-muted fs-sm" style="margin:4px 0 0">' + esc(extra.hint) + '</p>' : '') + '</div>';
  }
  function num(id) { var v = el(id).value.trim(); return v === '' ? null : Number(v); }
  function failed(box, e) { AdminCore.toast(e.message || String(e), 'error'); }

  // ── Pay and pension ───────────────────────────────────────────────────
  async function loadPay() {
    var box = el('pay-body');
    try {
      var d = await AdminCore.fetchJSON(OPS + '/settings');
      var s = d.settings;
      var k = s.kidPayExample;
      var years = Object.keys(s.pensionThresholds).sort().reverse();
      box.innerHTML =
        '<p class="text-muted fs-sm">Current tax year ' + esc(d.currentTaxYear) + '. These drive the pension review alerts and what staff see about pay day. Nothing here enrols anyone or makes a declaration.</p>'
        + '<section class="st-card"><h2>Pay and workplace pension</h2><div class="st-grid">'
        + input('st-duties', 'Pension duties start date', s.pensionDutiesStartDate, 'date', { hint: "VERGO's duties start (staging) date from The Pensions Regulator." })
        + input('st-freq', 'Pay frequency', s.payFrequency, 'select', { options: FREQ })
        + input('st-payday', 'Pay day (date of the month)', s.payDayOfMonth, 'number', { attrs: ' min="1" max="31" step="1"', hint: 'Monthly pay only. Shown to staff on their Earnings page; 29 to 31 mean the last day in shorter months.' })
        + input('st-spa', 'State Pension age', s.statePensionAge, 'number', { attrs: ' min="60" max="75" step="1"' })
        + '</div><button class="btn btn-primary btn-sm" id="st-save-pay">Save</button></section>'
        + '<section class="st-card"><h2>Pension thresholds by tax year</h2><p class="text-muted fs-sm">Annual figures in pounds. Tick verified once checked against The Pensions Regulator.</p>'
        + '<div class="as-table-wrap"><table id="st-thresholds"><thead><tr><th>Tax year</th><th>Lower qualifying earnings</th><th>Earnings trigger</th><th>Upper qualifying earnings</th><th>Verified</th></tr></thead><tbody>'
        + years.map(function (y) {
          var t = s.pensionThresholds[y];
          return '<tr data-year="' + esc(y) + '"><td>' + esc(y) + '</td>'
            + ['lowerQualifyingAnnual', 'earningsTriggerAnnual', 'upperQualifyingAnnual'].map(function (key) {
              return '<td><input class="as-input" type="number" min="0" step="1" data-k="' + key + '" value="' + esc(String(t[key])) + '" aria-label="' + esc(y + ' ' + key) + '"></td>';
            }).join('')
            + '<td><input type="checkbox" data-k="verified"' + (t.verified ? ' checked' : '') + ' aria-label="' + esc(y) + ' verified"></td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<div class="st-actions">' + (s.pensionThresholds[d.currentTaxYear] ? '' : '<button class="btn btn-ghost btn-sm" id="st-add-year">Add ' + esc(d.currentTaxYear) + '</button>')
        + '<button class="btn btn-primary btn-sm" id="st-save-thresholds">Save thresholds</button></div></section>'
        + '<section class="st-card"><h2>Key Information Document: pay example</h2><p class="text-muted fs-sm">The representative payslip in the KID; every figure is shown as illustrative. Leave a deduction empty to show it as not applicable. Saving makes a new KID version.</p><div class="st-grid">'
        + input('st-k-hours', 'Hours in the pay period', k.hours, 'number', { attrs: ' min="0" step="0.25"' })
        + input('st-k-rate', 'Hourly base pay £', k.hourlyRate, 'number', { attrs: ' min="0" step="0.01"', hint: 'Never below the legal minimum that applies.' })
        + input('st-k-hol', 'Holiday pay %', k.holidayPayPercent, 'number', { attrs: ' min="0" step="0.01"' })
        + input('st-k-tax', 'Income Tax £ (illustrative)', k.incomeTax, 'number', { attrs: ' min="0" step="0.01"' })
        + input('st-k-ni', 'Employee NI £ (illustrative)', k.employeeNi, 'number', { attrs: ' min="0" step="0.01"' })
        + input('st-k-pen', 'Pension £ (illustrative)', k.pension, 'number', { attrs: ' min="0" step="0.01"' })
        + input('st-k-other', 'Other deductions £', k.otherDeductions, 'number', { attrs: ' min="0" step="0.01"' })
        + input('st-k-note', 'Note shown under the example', k.note, 'text', { wide: true })
        + '</div><button class="btn btn-primary btn-sm" id="st-save-kid">Save and make a new KID version</button></section>';

      el('st-save-pay').addEventListener('click', function () {
        AdminCore.withLoading(el('st-save-pay'), async function () {
          await put('pensionDutiesStartDate', el('st-duties').value || null);
          await put('payFrequency', el('st-freq').value);
          await put('payDayOfMonth', num('st-payday') == null ? null : Math.round(num('st-payday')));
          await put('statePensionAge', num('st-spa'));
          AdminCore.toast('Saved', 'success');
        }).catch(failed);
      });
      var add = el('st-add-year');
      if (add) add.addEventListener('click', function () {
        var latest = s.pensionThresholds[years[0]] || { lowerQualifyingAnnual: 0, earningsTriggerAnnual: 0, upperQualifyingAnnual: 0 };
        var next = Object.assign({}, s.pensionThresholds);
        next[d.currentTaxYear] = Object.assign({}, latest, { verified: false });
        AdminCore.withLoading(add, async function () {
          await put('pensionThresholds', next);
          AdminCore.toast('Added ' + d.currentTaxYear + ', copied and unverified: check the figures', 'success');
          loadPay();
        }).catch(failed);
      });
      el('st-save-thresholds').addEventListener('click', function () {
        var value = {};
        box.querySelectorAll('#st-thresholds tr[data-year]').forEach(function (tr) {
          var row = {};
          tr.querySelectorAll('[data-k]').forEach(function (i) { row[i.dataset.k] = i.type === 'checkbox' ? i.checked : Number(i.value); });
          value[tr.dataset.year] = row;
        });
        AdminCore.withLoading(el('st-save-thresholds'), async function () { await put('pensionThresholds', value); AdminCore.toast('Saved', 'success'); }).catch(failed);
      });
      el('st-save-kid').addEventListener('click', function () {
        var value = {
          hours: num('st-k-hours'), hourlyRate: num('st-k-rate'), holidayPayPercent: num('st-k-hol'),
          incomeTax: num('st-k-tax'), employeeNi: num('st-k-ni'), pension: num('st-k-pen'), otherDeductions: num('st-k-other'),
          note: el('st-k-note').value.trim(),
        };
        AdminCore.withLoading(el('st-save-kid'), async function () {
          var r = await put('kidPayExample', value);
          AdminCore.toast('Saved' + (r && r.newVersion ? '; the KID is now v' + r.newVersion.version : ''), 'success');
        }).catch(failed);
      });
    } catch (e) {
      box.innerHTML = '<div class="alert alert-error">Could not load pay settings: ' + esc(e.message) + '</div>';
    }
  }

  // ── Client terms ──────────────────────────────────────────────────────
  async function loadTerms() {
    var box = el('terms-body');
    try {
      var ct = await AdminCore.fetchJSON(OPS + '/commercial-terms');
      var t = ct.terms;
      var status = ct.reviewed
        ? '<span class="badge badge-success">Reviewed by ' + esc(ct.review.reviewedBy) + ', ' + esc(AdminCore.formatDate(ct.review.reviewedAt)) + '</span>'
        : '<span class="badge badge-danger">' + esc(ct.label || 'Owner review needed') + '</span>';
      box.innerHTML =
        '<section class="st-card"><h2>Commercial terms <span style="font-size:0.8rem">' + status + '</span></h2>'
        + '<p class="text-muted fs-sm">The business Terms of Business values, frozen into each Terms version. Saving a change makes a new version marked as a material change, so clients must accept it, and the owner must review it again before Terms can be issued.</p><div class="st-grid">'
        + input('ct-days', 'Regular staffing: payment days after invoice', t.paymentTermsDays, 'number', { attrs: ' min="0" step="1"' })
        + input('ct-cancel', 'Cancellation charges', t.cancellation.map(function (c) { return c.withinHours + 'h:' + c.percent + '%'; }).join(', '), 'text', { wide: true, hint: 'Within N hours of the start : % of the cancelled charges, e.g. 336h:25%, 168h:50%, 48h:100% (336h is 14 days)' })
        + input('ct-window', 'No-show replacement window (minutes)', t.replacementWindowMinutes, 'number', { attrs: ' min="0" step="1"' })
        + input('ct-fee', 'Transfer fee (% of anticipated gross pay)', t.transferFeePercent, 'number', { attrs: ' min="0" step="0.1"' })
        + input('ct-months', 'Transfer fee basis (months of pay)', t.transferFeeRemunerationMonths, 'number', { attrs: ' min="0" step="1"' })
        + input('ct-weeks', 'Extended hire option (weeks)', t.extendedHireWeeks, 'number', { attrs: ' min="0" step="1"' })
        + input('ct-advance', 'First booking paid in advance', t.firstBookingAdvancePayment, 'checkbox')
        + '</div><div class="st-actions"><button class="btn btn-primary btn-sm" id="ct-save">Save and make a new Terms version</button>'
        + (ct.reviewed ? '' : '<button class="btn btn-ghost btn-sm" id="ct-review">I am the owner and have reviewed these terms</button>') + '</div></section>';

      el('ct-save').addEventListener('click', async function () {
        var cancellation;
        try {
          cancellation = el('ct-cancel').value.split(',').map(function (part) {
            var m = part.trim().match(/^(\d+)\s*h?\s*:\s*(\d+(?:\.\d+)?)\s*%?$/i);
            if (!m) throw new Error('Cancellation charges should look like "48h:50%, 24h:100%".');
            return { withinHours: Number(m[1]), percent: Number(m[2]) };
          });
        } catch (e) { AdminCore.toast(e.message, 'error'); return; }
        if (!(await AdminCore.confirm('Saving makes a new Terms of Business version. Clients will need to accept it, and the owner must review the terms again. Continue?', { title: 'New Terms version', ok: 'Save' }))) return;
        var value = Object.assign({}, t, {
          paymentTermsDays: num('ct-days'), cancellation: cancellation, replacementWindowMinutes: num('ct-window'),
          transferFeePercent: num('ct-fee'), transferFeeRemunerationMonths: num('ct-months'), extendedHireWeeks: num('ct-weeks'),
          firstBookingAdvancePayment: el('ct-advance').checked,
        });
        AdminCore.withLoading(el('ct-save'), async function () {
          var r = await put('clientCommercialTerms', value);
          AdminCore.toast('Saved' + (r && r.newVersion ? '; Terms are now v' + r.newVersion.version : ''), 'success');
          loadTerms();
        }).catch(failed);
      });
      var review = el('ct-review');
      if (review) review.addEventListener('click', async function () {
        if (!(await AdminCore.confirm('Confirm you are the owner and have reviewed the payment, cancellation, no-show, transfer fee and extended hire terms shown. This is recorded in the audit log.', { title: 'Owner review', ok: 'Confirm review' }))) return;
        AdminCore.withLoading(review, async function () {
          await AdminCore.fetchJSON(OPS + '/commercial-terms/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
          AdminCore.toast('Review recorded', 'success');
          loadTerms();
        }).catch(failed);
      });
    } catch (e) {
      box.innerHTML = '<div class="alert alert-error">Could not load the terms: ' + esc(e.message) + '</div>';
    }
  }

  // Load a tab the first time it opens; ?tab= opens one, and opening a tab keeps it in the address.
  var loaded = {};
  function opened(tab) {
    if (tab === 'pay' && !loaded.pay) { loaded.pay = true; loadPay(); }
    if (tab === 'terms' && !loaded.terms) { loaded.terms = true; loadTerms(); }
  }
  document.querySelectorAll('#settings-tabs .as-tab').forEach(function (b) {
    b.addEventListener('click', function () {
      history.replaceState(null, '', location.pathname + '?tab=' + b.dataset.tab);
      opened(b.dataset.tab);
    });
  });
  var want = new URLSearchParams(location.search).get('tab');
  var btn = want && document.querySelector('#settings-tabs .as-tab[data-tab="' + want.replace(/[^a-z]/g, '') + '"]');
  if (btn) btn.click();
}());
