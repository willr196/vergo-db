/**
 * admin-nav.js - injects VERGO admin sidebar + toast system.
 * Load AFTER admin-core.js, BEFORE page-specific scripts.
 */
(function () {
  'use strict';

  // Five sections, in the order work moves: it comes in (Inbox), is booked on
  // the board and listed in the app (Board), is staffed (People) and run and
  // paid (Ops). Each page is a tab in one section; a section with more than
  // one page shows its tabs under the topbar. The sidebar links to a section's
  // first tab. The Scheduling board is its own app and has a link back.
  var SECTIONS = [
    { label: 'Inbox', icon: '📥', tabs: [
      { href: '/admin-today',            label: 'Today' },
      { href: '/admin-requests',         label: 'Website requests' },
      { href: '/admin-job-applications', label: 'Job applications' },
      // CVs Claude flags to reject, held out of Pipeline until someone decides.
      { href: '/admin-screening',        label: 'Screening' },
      { href: '/admin-quotes',           label: 'App requests' },
      // The team's own checklist; the sidebar shows how many are open.
      { href: '/admin-todo',             label: 'To do' },
    ] },
    { label: 'Board', icon: '🗓️', tabs: [
      { href: '/scheduling/',            label: 'Scheduling board' },
      { href: '/admin-jobs',             label: 'Jobs in the app' },
    ] },
    { label: 'People', icon: '👤', tabs: [
      { href: '/admin',                  label: 'Pipeline' },
      // One staff list (roster, readiness, pay); a row opens the profile. The old
      // directory (groups, search near a postcode) opens from a link on it.
      { href: '/admin-staff-pay',        label: 'Staff', also: ['admin-staff-profile', 'admin-staff'] },
      { href: '/admin-pay-run',          label: 'Pay run' },
      { href: '/admin-payroll-history',  label: 'Payments' },
      // Who worked, when and for how long: the board's crew and Ops shifts in one log.
      { href: '/admin-hours',            label: 'Hours' },
      // Staff courses (My training in the staff area): who has passed what.
      { href: '/admin-training',         label: 'Training' },
    ] },
    // Ops' screens are tabs like any other; on /ops the hash route picks the tab.
    { label: 'Ops', icon: '🧭', tabs: [
      { href: '/ops#/bookings',          label: 'Bookings', routes: ['bookings', 'booking', ''] },
      { href: '/ops#/rota',              label: 'Rota', routes: ['rota'] },
      { href: '/admin-clients',          label: 'Clients', routes: ['client', 'new-client'] },
      { href: '/ops#/rtw',               label: 'Right to work', routes: ['rtw', 'worker'] },
      { href: '/ops#/documents',         label: 'Documents', routes: ['documents'] },
      { href: '/admin-bookings',         label: 'App bookings' },
      { href: '/admin-sheets',           label: 'Google Sheets' },
      { href: '/ops#/more',              label: 'More', routes: ['more', 'dashboard', 'leads', 'import', 'awr', 'direct-hire', 'exports', 'audit'] },
    ] },
    { label: 'Settings', icon: '⚙️', tabs: [
      { href: '/admin-site-content',     label: 'Site content' },
      { href: '/admin-comms',            label: 'Messages' },
      { href: '/admin-settings',         label: 'Settings' },
    ] },
  ];

  function slug(path) { return path.replace(/^\/|\.html$|\/$/g, ''); }
  var currentSlug = slug(window.location.pathname);

  // On /ops the tab is the hash route's: #/booking/<id> is under Bookings.
  function opsRoute() { return window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]; }

  function isCurrent(t) {
    if (currentSlug === 'ops' && t.routes) return t.routes.indexOf(opsRoute()) !== -1;
    if (t.href.indexOf('#') !== -1) return false;
    return slug(t.href) === currentSlug || (t.also || []).indexOf(currentSlug) !== -1;
  }

  var currentSection = SECTIONS.filter(function (s) {
    return currentSlug === 'ops' ? s.label === 'Ops' : s.tabs.some(isCurrent);
  })[0];

  function buildNav() {
    return SECTIONS.map(function (s) {
      var active = s === currentSection;
      return '<a href="' + s.tabs[0].href + '" class="as-nav-link' + (active ? ' active' : '') + '">'
        + '<span class="as-nav-icon">' + s.icon + '</span>'
        + '<span>' + s.label + '</span>'
        + '</a>';
    }).join('');
  }

  function buildTabs() {
    if (!currentSection || currentSection.tabs.length < 2) return '';
    return '<nav class="as-section-tabs" aria-label="' + currentSection.label + '">'
      + currentSection.tabs.map(function (t) {
        var active = isCurrent(t);
        return '<a href="' + t.href + '"' + (active ? ' class="active" aria-current="page"' : '') + '>' + t.label + '</a>';
      }).join('')
      + '</nav>';
  }

  var sidebarHtml = '<div id="admin-sidebar">'
    + '<div class="as-logo-wrap"><a href="/admin-today">VERGO</a><span class="as-logo-sub">Admin Panel</span></div>'
    + '<nav class="as-nav">' + buildNav() + '</nav>'
    + '<div class="as-sidebar-footer">'
    + '<a href="/admin-requests?waiting=1" class="as-todo-link as-waiting-link d-none" id="as-waiting-link">No reply <span class="as-count" id="as-waiting-count"></span></a>'
    + '<a href="/admin-todo" class="as-todo-link d-none" id="as-todo-link">To do <span class="as-count" id="as-todo-count"></span></a>'
    + '<button id="as-logout-btn" class="as-logout-btn">Logout</button>'
    + '</div></div>'
    + '<div id="as-overlay"></div>'
    + '<div id="as-session-warning">You will be logged out soon. '
    + '<button type="button" data-action="extend-session">Stay logged in</button>'
    + '</div>'
    + '<div id="as-toast"></div>';

  document.body.insertAdjacentHTML('afterbegin', sidebarHtml);

  var topbar = document.querySelector('.as-topbar');
  if (topbar) topbar.insertAdjacentHTML('afterend', buildTabs());
  if (currentSlug === 'ops') {
    window.addEventListener('hashchange', function () {
      var old = document.querySelector('.as-section-tabs');
      if (old) old.outerHTML = buildTabs();
    });
  }

  // ── The sidebar's two counts ───────────────────────────
  // One small read per page: open to-dos, and website enquiries still New a day
  // on (src/services/inboxWaiting.ts), so both are in view wherever you are.
  // The To do page calls AdminNav.setTodoCount as it changes.
  function setTodoCount(open) {
    var link = document.getElementById('as-todo-link');
    var count = document.getElementById('as-todo-count');
    if (!link || !count) return;
    count.textContent = open > 0 ? String(open) + ' open' : '';
    link.classList.toggle('d-none', !(open > 0));
  }
  window.AdminNav = window.AdminNav || {};
  window.AdminNav.setTodoCount = setTodoCount;
  AdminCore.fetchJSON('/api/v1/admin/stats/sidebar')
    .then(function (d) {
      setTodoCount(d.openTodos);
      if (!(d.waiting > 0)) return;
      document.getElementById('as-waiting-count').textContent = d.waiting + ' waiting';
      document.getElementById('as-waiting-link').classList.remove('d-none');
    })
    .catch(function () {});

  // ── Mobile menu toggle ─────────────────────────────────
  var sidebar = document.getElementById('admin-sidebar');
  var overlay = document.getElementById('as-overlay');

  // Single delegated click handler that covers data-action buttons, overlay, and menu btn.
  document.addEventListener('click', function (e) {
    // Mobile menu button (no data-action attribute)
    if (e.target.closest('#as-menu-btn')) {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('open');
      return;
    }
    var el = e.target.closest('[data-action]');
    if (!el) {
      // Close sidebar on outside click
      if (e.target === overlay) {
        sidebar.classList.remove('open');
        overlay.classList.remove('open');
      }
      return;
    }
    var action = el.dataset.action;
    if (action === 'open-menu') {
      sidebar.classList.toggle('open');
      overlay.classList.toggle('open');
    }
    if (action === 'close-menu') {
      sidebar.classList.remove('open');
      overlay.classList.remove('open');
    }
    if (action === 'extend-session') {
      fetch('/api/v1/auth/session', { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var data = (d && d.data) || d || {};
          if (!data.authenticated) {
            window.location.assign('/login?timeout=idle&redirect=' + encodeURIComponent(window.location.pathname + window.location.search + window.location.hash));
            return;
          }
          if (window.AdminCore) AdminCore.lastServerContact = Date.now();
          document.getElementById('as-session-warning').style.display = 'none';
        })
        .catch(function () {
          AdminCore.toast('Failed to extend session', 'error');
        });
    }
  });

  // Toasts are read out by screen readers as they appear.
  var toastStack = document.getElementById('as-toast');
  if (toastStack) { toastStack.setAttribute('role', 'status'); toastStack.setAttribute('aria-live', 'polite'); }

  // On a phone the section's tabs scroll sideways: bring the open one into view.
  var activeTab = document.querySelector('.as-section-tabs a.active');
  if (activeTab) {
    var tabs = activeTab.parentNode;
    if (tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft += activeTab.getBoundingClientRect().left - tabs.getBoundingClientRect().left - (tabs.clientWidth - activeTab.offsetWidth) / 2;
  }

  document.querySelectorAll('table.as-cards').forEach(AdminCore.labelCards);

  // Logout button
  var logoutBtn = document.getElementById('as-logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      if (window.AdminCore) AdminCore.logout();
      else window.location.href = '/login';
    });
  }

  // ── Session timeout warning ───────────────────────────
  // The server logs an admin out after 30 minutes without a request
  // (middleware/adminAuth.ts). Five minutes before that, say so, counting from
  // the last time this page heard from the server (admin-core.js notes it).
  var _sessionTimer = (function () {
    var IDLE_LIMIT_MS = 30 * 60 * 1000;
    var WARN_BEFORE_MS = 5 * 60 * 1000;
    var start = Date.now();
    var timer = setInterval(function () {
      var el = document.getElementById('as-session-warning');
      if (!el) return;
      var idle = Date.now() - ((window.AdminCore && AdminCore.lastServerContact) || start);
      var left = IDLE_LIMIT_MS - idle;
      if (left > WARN_BEFORE_MS) { el.style.display = 'none'; return; }
      if (el.firstChild && el.firstChild.nodeType === 3) {
        el.firstChild.nodeValue = left > 60000
          ? 'You will be logged out in ' + Math.ceil(left / 60000) + ' minutes. '
          : 'You will be logged out in under a minute. ';
      }
      el.style.display = 'block';
    }, 15000);
    return timer;
  }());

  // Stop the interval when the page unloads to prevent memory leaks.
  window.addEventListener('beforeunload', function () {
    clearInterval(_sessionTimer);
  });

  // ── Toast notification system ──────────────────────────
  var TOAST_ICONS = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };

  AdminCore.toast = function (message, type, duration) {
    var container = document.getElementById('as-toast');
    if (!container) return;

    var item = document.createElement('div');
    item.className = 'as-toast-item ' + (type || 'info');

    var icon = TOAST_ICONS[type] || TOAST_ICONS.info;

    item.innerHTML = '<span style="font-weight:700">' + icon + '</span>'
      + '<span>' + AdminCore.escapeHtml(message) + '</span>';

    container.appendChild(item);

    var ms = duration || 3500;
    setTimeout(function () {
      item.style.opacity = '0';
      item.style.transform = 'translateX(50px)';
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 300);
    }, ms);
  };

  // ── CSV export utility ─────────────────────────────────
  AdminCore.exportCSV = function (rows, filename) {
    if (!rows || rows.length === 0) return;
    var headers = Object.keys(rows[0]);
    var lines = [headers.join(',')];
    rows.forEach(function (row) {
      var line = headers.map(function (h) {
        var val = row[h] == null ? '' : String(row[h]);
        val = val.replace(/"/g, '""');
        if (val.includes(',') || val.includes('"') || val.includes('\n')) {
          val = '"' + val + '"';
        }
        return val;
      });
      lines.push(line.join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (filename || 'export') + '.csv';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // ── Relative time formatting ───────────────────────────
  AdminCore.relativeTime = function (dateStr) {
    if (!dateStr) return '';
    var diff = Date.now() - new Date(dateStr).getTime();
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    var days = Math.floor(hrs / 24);
    if (days < 7) return days + 'd ago';
    return AdminCore.formatDate(dateStr);
  };

  // ── Zero counts read muted ─────────────────────────────
  // A stat card's colour (green, red, blue) is for a number that needs a look;
  // 0 or £0 never does. Pages fill their cards in whenever they like, so watch
  // and mark them (CSS: .kpi-value.is-zero in admin-shared.css).
  var zeroQueued = false;
  function markZeros() {
    zeroQueued = false;
    document.querySelectorAll('.kpi-value').forEach(function (el) {
      el.classList.toggle('is-zero', /^£?0(\.00)?$/.test(el.textContent.trim()));
    });
  }
  new MutationObserver(function () {
    if (zeroQueued) return;
    zeroQueued = true;
    window.requestAnimationFrame(markZeros);
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
  markZeros();

}());
