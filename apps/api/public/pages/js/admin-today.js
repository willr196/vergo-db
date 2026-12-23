/**
 * admin-today.js: Inbox > Today, the morning view and where login lands.
 *
 * One line of cover for the next 48 hours, then what needs a person, most
 * urgent first: each row says what and why, with one button to the page where
 * it is done. A source that couldn't be read says "Unable to check" (never a
 * zero). After a decision on another page, coming back scrolls to the row you
 * opened. Left open, the page says when what it shows is out of date.
 * API: src/routes/adminToday.ts, worked out in src/ops/today.ts.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var API = '/api/v1/admin/today';
  var STALE_MINUTES = 10;
  var LAST_KEY = 'vergo.today.last';
  var LEVEL = { now: ['badge-danger', 'Now'], soon: ['badge-warning', 'Soon'], later: ['badge-muted', 'Later'] };
  var loadedAt = 0;

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  // "in 3h", "tomorrow 18:00", "since Mon 21 Dec".
  function whenText(iso) {
    if (!iso) return '-';
    var at = new Date(iso);
    var now = new Date();
    var mins = Math.round((at - now) / 60000);
    var time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
    var day = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' });
    if (mins >= 0 && mins < 60) return 'in ' + mins + ' min';
    if (mins >= 0 && mins < 12 * 60) return 'in ' + Math.round(mins / 60) + 'h, ' + time;
    var key = function (d) { return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); };
    var tomorrow = new Date(now.getTime() + 86400000);
    if (mins >= 0 && key(at) === key(now)) return 'today ' + time;
    if (mins >= 0 && key(at) === key(tomorrow)) return 'tomorrow ' + time;
    if (mins >= 0) return day + ' ' + time;
    return 'since ' + day;
  }

  function coverText(c, failed) {
    if (!c) return failed ? 'Next 48 hours · Unable to check staffing' : 'Next 48 hours';
    if (!c.bookings) return 'Next 48 hours · No bookings';
    var parts = ['Next 48 hours', plural(c.bookings, 'booking'), plural(c.positions, 'place'), c.filled + ' filled'];
    parts.push(c.open ? '<strong class="ty-open">' + c.open + ' open</strong>' : 'none open');
    if (c.unconfirmed) parts.push(c.unconfirmed + ' not confirmed');
    return parts.join(' · ');
  }

  function rowHtml(item) {
    var lv = LEVEL[item.level] || LEVEL.later;
    return '<tr data-key="' + esc(item.key) + '">'
      + '<td><span class="badge ' + lv[0] + '">' + lv[1] + '</span></td>'
      + '<td class="ty-when">' + esc(whenText(item.at)) + '</td>'
      + '<td><div class="ty-title"><span class="ty-kind">' + esc(item.kind) + '</span> ' + esc(item.title) + '</div>'
      + '<div class="ty-reason">' + esc(item.reason) + '</div></td>'
      + '<td><div class="as-row-actions"><a class="btn btn-ghost btn-sm" href="' + esc(item.href) + '" data-key="' + esc(item.key) + '">' + esc(item.action) + '</a></div></td>'
      + '</tr>';
  }

  function render(d) {
    var failed = d.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.name; });
    document.getElementById('ty-cover').innerHTML = coverText(d.cover, failed.indexOf('Staffing') !== -1);
    document.getElementById('ty-alerts').innerHTML = failed.length
      ? '<div class="alert alert-warning">Unable to check: ' + esc(failed.join(', ')) + '. What is below may be missing things from ' + (failed.length === 1 ? 'it' : 'them') + '. Refresh to try again.</div>'
      : '';
    var body = document.getElementById('ty-body');
    body.innerHTML = d.items.map(rowHtml).join('');
    document.getElementById('ty-wrap').hidden = !d.items.length;
    document.getElementById('ty-empty').hidden = !!d.items.length || !!failed.length;
    returnToRow();
  }

  // Back from the page an action opened: put the row you were on in view.
  function returnToRow() {
    var key;
    try { key = sessionStorage.getItem(LAST_KEY); sessionStorage.removeItem(LAST_KEY); } catch (e) { return; }
    if (!key) return;
    var row = [].filter.call(document.querySelectorAll('#ty-body tr'), function (r) { return r.getAttribute('data-key') === key; })[0];
    if (!row) return;
    row.classList.add('ty-last');
    row.scrollIntoView({ block: 'center' });
  }

  function checkStale() {
    if (!loadedAt) return;
    var mins = Math.floor((Date.now() - loadedAt) / 60000);
    var el = document.getElementById('ty-stale');
    if (mins < STALE_MINUTES) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'ty-stale';
      el.className = 'alert alert-warning';
      document.getElementById('ty-alerts').prepend(el);
    }
    el.innerHTML = 'Checked ' + mins + ' minutes ago, so this may be out of date. <button type="button" class="btn btn-ghost btn-sm" data-action="refresh">Refresh</button>';
  }

  async function load() {
    try {
      var d = await AdminCore.fetchJSON(API);
      loadedAt = Date.now();
      render(d);
      AdminCore.stampUpdated();
    } catch (e) {
      document.getElementById('ty-cover').textContent = 'Next 48 hours';
      document.getElementById('ty-alerts').innerHTML = '<div class="alert alert-error">Unable to check anything: ' + esc(e.message) + '</div>';
      document.getElementById('ty-wrap').hidden = true;
      document.getElementById('ty-empty').hidden = true;
    }
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest('#ty-body a[data-key]');
    if (link) { try { sessionStorage.setItem(LAST_KEY, link.getAttribute('data-key')); } catch (err) { /* private mode */ } }
    if (e.target.closest('[data-action="refresh"]')) load();
  });
  // Coming back to a tab left open: refresh if what it shows is old.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && loadedAt && Date.now() - loadedAt > STALE_MINUTES * 60000) load();
  });
  setInterval(checkStale, 60000);

  AdminCore.onRefresh(load);
  load();
})();
