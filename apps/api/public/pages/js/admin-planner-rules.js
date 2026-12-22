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
  var eventName = { '*': 'Anything not listed' };
  cfg.options.events.forEach(function (e) { eventName[e.key] = e.label; });

  var ratios = [];
  Object.keys(r.ratios || {}).forEach(function (ev) {
    Object.keys(r.ratios[ev]).forEach(function (role) {
      var rule = r.ratios[ev][role] || {};
      var n = rule.guestsPerStaff;
      var alt = rule.seated ? '; seated meal, one per ' + rule.seated : rule.buffet ? '; buffet, one per ' + rule.buffet : '';
      ratios.push(esc(eventName[ev] || ev) + ', ' + esc(roleName[role] || role) + ': ' + (n ? 'one per ' + n + ' guests' + alt : '<em>not set</em>'));
    });
  });

  var html = '';
  html += row('Team sizes', r.approved ? 'Suggested from the rules below.' : 'Off. Every sheet says "VERGO to confirm" and we size the team when we reply.', false);
  if (ratios.length) html += row('Staff per guest', ratios.join('<br>'), false);
  if (r.approved && r.maxGuests) html += row('Sized by hand', 'Above ' + r.maxGuests + ' guests.', false);
  if (r.approved && r.typicalShift) html += row('Hours priced until they set times', Object.keys(r.typicalShift).map(function (ev) {
    return esc(ev === '*' ? 'Everything else' : eventName[ev] || ev) + ': ' + esc(r.typicalShift[ev].start) + ' to ' + esc(r.typicalShift[ev].end);
  }).join('<br>'), false);
  html += row('Starts at Premium', cfg.options.events.filter(function (e) { return e.level === 'premium'; }).map(function (e) { return esc(e.label); }).join(', ') || 'None.', false);
  html += row('Setup before the call time', r.setupMinutesBeforeStart != null ? r.setupMinutesBeforeStart + ' minutes' : 'Per booking: "VERGO to confirm".', false);
  html += row('Breakdown after the finish', r.breakdownMinutesAfterEnd != null ? r.breakdownMinutesAfterEnd + ' minutes' : 'Per booking: "VERGO to confirm".', false);
  html += row('Extras on request', (r.extras || []).length ? r.extras.map(function (x) { return esc(x.label) + (x.rateKey ? ' (rate: ' + esc(x.rateKey) + ')' : ' (priced on request)'); }).join('<br>') : 'None listed, so the sheet offers no extras.', false);
  html += row('Said as not provided', esc((r.notIncluded || []).join(', ')), false);
  html += row('Roles a visitor can add', cfg.roles.map(function (x) {
    return esc(x.label) + ' <span class="text-muted">(' + (x.pricing === 'standard' ? 'priced from the rate card' : x.pricing === 'by_vergo' ? 'priced by VERGO' : 'needs assessment') + ')</span>';
  }).join('<br>'), false);
  box.innerHTML = html;
})();
