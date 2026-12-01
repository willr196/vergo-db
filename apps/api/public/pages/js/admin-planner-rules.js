/**
 * Admin > Site content > Planner: the homepage planner's rules, read-only,
 * from the same /vergo-site-config.js the public pages get (built from
 * src/config/planner-rules.ts). Says plainly which rules are still missing.
 */
(function () {
  'use strict';
  var box = document.getElementById('planner-rules');
  var cfg = window.VERGO_CONFIG && window.VERGO_CONFIG.planner;
  if (!box) return;
  if (!cfg) { box.textContent = 'The planner config did not load.'; return; }

  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function row(label, value, missing) {
    return '<div class="sc-item"><div class="sc-item-main"><strong>' + esc(label) + '</strong><div class="fs-sm ' + (missing ? 'text-error' : 'text-muted') + '">' + value + '</div></div></div>';
  }

  var r = cfg.rules;
  var roleName = {};
  cfg.roles.forEach(function (x) { roleName[x.key] = x.label; });
  var eventName = { '*': 'Every event' };
  cfg.options.events.forEach(function (e) { eventName[e.key] = e.label; });

  var ratios = [];
  Object.keys(r.ratios || {}).forEach(function (ev) {
    Object.keys(r.ratios[ev]).forEach(function (role) {
      var n = r.ratios[ev][role] && r.ratios[ev][role].guestsPerStaff;
      ratios.push(esc(eventName[ev] || ev) + ', ' + esc(roleName[role] || role) + ': ' + (n ? 'one per ' + n + ' guests' : '<em>not set</em>'));
    });
  });

  var html = '';
  html += row('Approved', r.approved ? 'Yes. Suggested team sizes show on the Call Sheet.' : 'No. Every team size reads "VERGO to confirm" until this is true.', !r.approved);
  html += row('Staff per guest', ratios.length ? ratios.join('<br>') : 'None yet. Team size is "VERGO to confirm" on every sheet.', !ratios.length);
  html += row('Setup before the call time', r.setupMinutesBeforeStart != null ? r.setupMinutesBeforeStart + ' minutes' : 'Not set: "VERGO to confirm".', r.setupMinutesBeforeStart == null);
  html += row('Breakdown after the finish', r.breakdownMinutesAfterEnd != null ? r.breakdownMinutesAfterEnd + ' minutes' : 'Not set: "VERGO to confirm".', r.breakdownMinutesAfterEnd == null);
  html += row('Extras on request', (r.extras || []).length ? r.extras.map(function (x) { return esc(x.label) + (x.rateKey ? ' (rate: ' + esc(x.rateKey) + ')' : ' (priced on request)'); }).join('<br>') : 'None listed, so the sheet offers no extras.', !(r.extras || []).length);
  html += row('Said as not provided', esc((r.notIncluded || []).join(', ')), false);
  html += row('Roles a visitor can add', cfg.roles.map(function (x) {
    return esc(x.label) + ' <span class="text-muted">(' + (x.pricing === 'standard' ? 'priced from the rate card' : x.pricing === 'by_vergo' ? 'priced by VERGO' : 'needs assessment') + ')</span>';
  }).join('<br>'), false);
  box.innerHTML = html;
})();
