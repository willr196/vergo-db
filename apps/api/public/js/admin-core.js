/**
 * AdminCore - shared utilities for VERGO admin pages.
 * Include via <script src="/js/admin-core.js"></script> before the page script.
 */
(function () {
  'use strict';

  const AdminCore = {};

  // Real implementation is installed by admin-nav.js once the toast stack
  // exists in the DOM; until then, feedback goes to the console rather than
  // throwing at a caller that fired early.
  AdminCore.toast = function (message, type) {
    console.log('[admin] ' + (type || 'info') + ': ' + message);
  };

  // ── Escaping ──────────────────────────────────────────────────────────
  AdminCore.escapeHtml = function (str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // ── Auth ──────────────────────────────────────────────────────────────
  AdminCore.checkAuth = async function () {
    try {
      const res = await fetch('/api/v1/auth/session', { credentials: 'include' });
      const payload = await res.json();
      const data = payload.data ?? payload;
      if (!data.authenticated) {
        window.location.href = '/login';
        return null;
      }
      return data;
    } catch (err) {
      window.location.href = '/login';
      return null;
    }
  };

  AdminCore.logout = async function () {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' });
    } catch (_) { /* best-effort */ }
    window.location.href = '/login';
  };

  // ── CSRF ──────────────────────────────────────────────────────────────
  // Every admin write goes through window.fetch (patched below), so this is the
  // one place that needs to know about CSRF tokens — individual page scripts don't.
  var _nativeFetch = window.fetch.bind(window);
  var _csrfToken = null;
  var _csrfTokenPromise = null;
  var MUTATING_METHODS = { POST: true, PUT: true, PATCH: true, DELETE: true };

  function fetchCsrfToken() {
    if (_csrfTokenPromise) return _csrfTokenPromise;
    _csrfTokenPromise = _nativeFetch('/api/v1/auth/csrf-token', { credentials: 'include' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (payload) {
        var data = payload && (payload.data || payload);
        _csrfToken = data ? data.csrfToken : null;
        return _csrfToken;
      })
      .catch(function () { return null; })
      .finally(function () { _csrfTokenPromise = null; });
    return _csrfTokenPromise;
  }

  function isSameOriginApiRequest(input) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    return url.indexOf('/api/') === 0 || url.indexOf(window.location.origin + '/api/') === 0;
  }

  // The server logs an admin out after 30 minutes without a request
  // (middleware/adminAuth.ts). Each API answer is noted here, for the warning
  // in admin-nav.js, and a 401 means the session has gone: rather than every
  // button failing with "Unauthorized", go to the login page, which brings
  // them back to this page.
  AdminCore.lastServerContact = Date.now();
  var _leaving = false;
  function noteApiAnswer(input, response) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (response.status === 401 && !/\/api\/v1\/auth\//.test(url) && !_leaving) {
      _leaving = true;
      var here = window.location.pathname + window.location.search + window.location.hash;
      window.location.assign('/login?timeout=idle&redirect=' + encodeURIComponent(here));
    } else if (response.status !== 401) {
      AdminCore.lastServerContact = Date.now();
    }
    return response;
  }

  // Transparently attaches the CSRF token to every mutating same-origin API call,
  // including raw fetch() calls in page scripts that don't go through fetchJSON below.
  window.fetch = async function (input, init) {
    init = init || {};
    var method = (init.method || 'GET').toUpperCase();

    if (!isSameOriginApiRequest(input)) return _nativeFetch(input, init);
    if (!MUTATING_METHODS[method]) return noteApiAnswer(input, await _nativeFetch(input, init));

    if (!_csrfToken) await fetchCsrfToken();
    init.headers = Object.assign({}, init.headers, _csrfToken ? { 'x-csrf-token': _csrfToken } : {});

    var response = await _nativeFetch(input, init);

    // Token missing/stale (first load, or the session rotated it) — refresh once and retry.
    if (response.status === 403 && !init._csrfRetried) {
      var body = await response.clone().json().catch(function () { return null; });
      if (body && body.code === 'CSRF_TOKEN_INVALID') {
        _csrfToken = null;
        await fetchCsrfToken();
        if (_csrfToken) {
          init.headers = Object.assign({}, init.headers, { 'x-csrf-token': _csrfToken });
          init._csrfRetried = true;
          return noteApiAnswer(input, await _nativeFetch(input, init));
        }
      }
    }

    return noteApiAnswer(input, response);
  };

  // ── Fetch helper ──────────────────────────────────────────────────────
  AdminCore.fetchJSON = async function (url, opts) {
    const res = await fetch(url, { credentials: 'include', ...opts });
    if (!res.ok) {
      const err = await res.json().catch(function () { return { error: res.statusText }; });
      throw new Error(err.error || res.statusText);
    }
    const payload = await res.json();
    return payload && payload.data !== undefined ? payload.data : payload;
  };

  // ── Notifications ─────────────────────────────────────────────────────
  var _alertTimers = {};

  /**
   * Feedback about something the admin just did.
   *
   * There is one place transient feedback appears — the toast stack — and that
   * is what you get when no container is named. Passing a containerId is for
   * validation that has to sit next to the field it is about, inside a modal:
   * a toast for "email is required" would be read after the eye has already
   * moved back to the form.
   *
   * @param {string} message
   * @param {'success'|'error'} type
   * @param {string} [containerId] - an in-modal alert slot; omit for a toast
   * @param {number} [timeout=5000]
   */
  AdminCore.showAlert = function (message, type, containerId, timeout) {
    if (!containerId) return AdminCore.toast(message, type, timeout);
    var key = containerId;
    var container = document.getElementById(key);
    if (!container) return;
    clearTimeout(_alertTimers[key]);
    container.innerHTML =
      '<div class="alert alert-' + type + '">' + AdminCore.escapeHtml(message) + '</div>';
    _alertTimers[key] = setTimeout(function () { container.innerHTML = ''; }, timeout || 5000);
  };

  /**
   * Legacy alias kept so older page scripts keep working. Everything transient
   * goes through the toast stack.
   */
  AdminCore.notify = function (message, type, timeout) {
    AdminCore.toast(message, type, timeout);
  };

  // ── Date formatting ───────────────────────────────────────────────────
  AdminCore.formatDate = function (dateStr) {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  AdminCore.formatDateTime = function (dateStr) {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  // ── Modal helpers ─────────────────────────────────────────────────────
  AdminCore.openModal = function (id) {
    var el = document.getElementById(id);
    if (el) el.classList.remove('d-none');
  };

  AdminCore.closeModal = function (id) {
    var el = document.getElementById(id);
    if (el) el.classList.add('d-none');
  };

  // Single Escape handler for all registered modals, avoids N listeners on document.
  var _modals = [];
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    _modals.forEach(function (id) { AdminCore.closeModal(id); });
  });

  /**
   * Wire up backdrop-click and Escape-key to close the modal.
   * Call once per modal id after the DOM is ready.
   */
  AdminCore.initModalBehavior = function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    _modals.push(id);
    el.addEventListener('click', function (e) {
      if (e.target.classList.contains('modal-backdrop')) {
        AdminCore.closeModal(id);
      }
    });
  };

  // ── Confirm and ask ───────────────────────────────────────────────────
  // One dialog for every "are you sure?" and every short typed answer in the
  // admin, in the panel's own modal style, instead of the browser's
  // confirm() / prompt() boxes. Both return a promise: confirm resolves true or
  // false; ask resolves the text typed (trimmed, may be '') or null if cancelled.
  // Ops uses the same look through its own modal (admin-ops.js confirmDialog).

  function dialog(opts) {
    return new Promise(function (resolve) {
      var back = document.createElement('div');
      back.className = 'modal-backdrop';
      back.setAttribute('role', 'dialog');
      back.setAttribute('aria-modal', 'true');
      back.setAttribute('aria-labelledby', 'as-dialog-title');
      var paragraphs = String(opts.message || '').split(/\n{2,}/).filter(function (p) { return p.trim(); }).map(function (p) {
        return '<p class="mb-2">' + AdminCore.escapeHtml(p).replace(/\n/g, '<br>') + '</p>';
      }).join('');
      var field = opts.input
        ? (opts.input.multiline
          ? '<textarea class="as-input" id="as-dialog-input" rows="3" maxlength="' + (opts.input.max || 1000) + '"></textarea>'
          : '<input class="as-input" id="as-dialog-input" maxlength="' + (opts.input.max || 200) + '"' + (opts.input.type ? ' type="' + opts.input.type + '"' : '') + (opts.input.step ? ' step="' + opts.input.step + '"' : '') + '>')
        : '';
      back.innerHTML = '<div class="modal modal-sm"><div class="modal-header"><h2 id="as-dialog-title">' + AdminCore.escapeHtml(opts.title || 'Please confirm') + '</h2>'
        + '<button class="modal-close" type="button" data-dialog="cancel" aria-label="Close">&times;</button></div>'
        + '<div class="modal-body">' + paragraphs
        + (field ? '<label class="as-label" for="as-dialog-input">' + AdminCore.escapeHtml(opts.input.label || 'Answer') + '</label>' + field : '') + '</div>'
        + '<div class="modal-footer"><button class="btn btn-ghost" type="button" data-dialog="cancel">' + AdminCore.escapeHtml(opts.cancel || 'Cancel') + '</button>'
        + '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" type="button" data-dialog="ok">' + AdminCore.escapeHtml(opts.ok || 'Confirm') + '</button></div></div>';
      var input = back.querySelector('#as-dialog-input');
      if (input && opts.input.value != null) input.value = opts.input.value;
      if (input && opts.input.placeholder) input.placeholder = opts.input.placeholder;
      var before = document.activeElement;
      function done(ok) {
        document.removeEventListener('keydown', onKey, true);
        back.remove();
        if (before && before.focus) before.focus();
        resolve(opts.input ? (ok ? input.value.trim() : null) : ok);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); done(false); }
        else if (e.key === 'Enter' && input && !opts.input.multiline && document.activeElement === input) { e.preventDefault(); done(true); }
      }
      back.addEventListener('click', function (e) {
        var b = e.target.closest('[data-dialog]');
        if (b) done(b.dataset.dialog === 'ok');
        else if (e.target === back) done(false);
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      (input || back.querySelector('[data-dialog="ok"]')).focus();
    });
  }

  /** AdminCore.confirm('Delete this?', { ok: 'Delete', danger: true }) -> Promise<boolean> */
  AdminCore.confirm = function (message, opts) {
    opts = opts || {};
    return dialog({ title: opts.title, message: message, ok: opts.ok, cancel: opts.cancel, danger: opts.danger });
  };

  /** AdminCore.ask('Reason?', { label, placeholder, value, ok, multiline, type }) -> Promise<string|null> */
  AdminCore.ask = function (message, opts) {
    opts = opts || {};
    return dialog({
      title: opts.title || 'One more thing', message: message, ok: opts.ok || 'OK', danger: opts.danger,
      input: { label: opts.label, placeholder: opts.placeholder, value: opts.value, multiline: opts.multiline, type: opts.type, step: opts.step, max: opts.max },
    });
  };

  // ── Refresh ───────────────────────────────────────────────────────────
  // Every list page has the same refresh in the top bar: "Updated 14:05 ↻".
  // The page registers its loader once; the button runs it and stamps the time.
  // A page that loads by itself (first load, after a save) calls stampUpdated().

  AdminCore.stampUpdated = function () {
    var el = document.getElementById('as-refresh-label');
    if (el) el.textContent = 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  };

  AdminCore.onRefresh = function (loader) {
    function wire() {
      var right = document.querySelector('.as-topbar .as-topbar-right');
      if (!right) {
        var bar = document.querySelector('.as-topbar');
        if (!bar) return;
        right = document.createElement('div');
        right.className = 'as-topbar-right';
        bar.appendChild(right);
      }
      if (!document.getElementById('as-refresh-label')) {
        var label = document.createElement('span');
        label.id = 'as-refresh-label';
        label.className = 'text-muted fs-sm';
        right.insertBefore(label, right.firstChild);
      }
      var btn = right.querySelector('[data-as-refresh]');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-ghost btn-sm';
        btn.setAttribute('data-as-refresh', '');
        btn.setAttribute('aria-label', 'Refresh');
        btn.innerHTML = '&#8635;';
        // Refresh sits after the label and before the page's own add button.
        var label2 = document.getElementById('as-refresh-label');
        right.insertBefore(btn, label2.nextSibling);
      }
      btn.addEventListener('click', function () {
        AdminCore.withLoading(btn, async function () { await loader(); AdminCore.stampUpdated(); })
          .catch(function (e) { AdminCore.toast('Could not refresh: ' + e.message, 'error'); });
      });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  };

  // ── Pagination ────────────────────────────────────────────────────────
  /** The one pager: "Page 2 of 5 · 93 total" and Prev / Next. Empty when there is one page. */
  AdminCore.paginationHtml = function (page, totalPages, total, action) {
    totalPages = totalPages || 1;
    if (totalPages <= 1) return '';
    var a = action || 'paginate';
    return '<span class="as-pagination-info">Page ' + page + ' of ' + totalPages + (total != null ? ' · ' + total + ' total' : '') + '</span>'
      + '<div class="as-pagination-controls">'
      + '<button type="button" data-action="' + a + '" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>&larr; Prev</button>'
      + '<button type="button" data-action="' + a + '" data-page="' + (page + 1) + '"' + (page >= totalPages ? ' disabled' : '') + '>Next &rarr;</button>'
      + '</div>';
  };

  // ── Debounce ──────────────────────────────────────────────────────────
  AdminCore.debounce = function (fn, wait) {
    var timer;
    return function () {
      var ctx = this, args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, wait || 300);
    };
  };

  // ── Loading wrapper ───────────────────────────────────────────────────
  /**
   * Disables btn, shows '…', runs asyncFn, then restores btn state.
   * Errors propagate to the caller and always restore the button in finally.
   */
  AdminCore.withLoading = async function (btn, asyncFn) {
    var orig = btn.textContent, origDisabled = btn.disabled;
    btn.disabled = true; btn.textContent = '…';
    try { return await asyncFn(); }
    finally { btn.disabled = origDisabled; btn.textContent = orig; }
  };

  // ── Tab initialiser ───────────────────────────────────────────────────
  /**
   * Wire up .as-tab buttons inside containerSelector to show .tab-content panels.
   * @param {string} [containerSelector] - defaults to entire document
   */
  AdminCore.initTabs = function (containerSelector) {
    var container = containerSelector ? document.querySelector(containerSelector) : document;
    if (!container) return;
    var tabs = container.querySelectorAll('.as-tab');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var target = tab.dataset.tab;
        tabs.forEach(function (t) { t.classList.remove('active'); });
        document.querySelectorAll('.tab-content').forEach(function (c) { c.classList.remove('active'); });
        tab.classList.add('active');
        var panel = document.getElementById(target + '-tab');
        if (panel) panel.classList.add('active');
      });
    });
  };

  // ── One-shot listener ─────────────────────────────────────────────────
  /** Adds an event listener that removes itself after the first fire. */
  AdminCore.once = function (el, event, fn) {
    var handler = function () {
      el.removeEventListener(event, handler);
      fn.apply(this, arguments);
    };
    el.addEventListener(event, handler);
  };

  // ── Status badge HTML ─────────────────────────────────────────────────
  /**
   * Returns HTML for a status badge.
   * @param {string} status - e.g. 'PENDING', 'APPROVED'
   * @param {'badge'|'pill'} [style='badge'] - CSS class prefix
   */
  AdminCore.statusBadge = function (status, style) {
    var cls = (style === 'pill') ? 'status-pill' : 'status-badge';
    var safe = AdminCore.escapeHtml(status);
    return '<span class="' + cls + ' status-' + safe + '">' + safe + '</span>';
  };

  // ── Table empty / loading states ──────────────────────────────────────
  AdminCore.renderLoadingState = function (colspan, message) {
    return '<tr><td colspan="' + (colspan || 5) + '" class="loading">' +
      AdminCore.escapeHtml(message || 'Loading...') + '</td></tr>';
  };

  AdminCore.renderEmptyState = function (colspan, message) {
    return '<tr><td colspan="' + (colspan || 5) + '" class="empty-state">' +
      AdminCore.escapeHtml(message || 'No results found') + '</td></tr>';
  };

  // ── Application status labels ─────────────────────────────────────────
  // The words the pipeline uses, not the database enum ("RECEIVED" is "New").
  var APPLICATION_STATUS_LABELS = { RECEIVED: 'New', REVIEWING: 'Reviewing', SHORTLISTED: 'Selected', HIRED: 'Hired', REJECTED: 'Rejected' };
  AdminCore.applicationStatusLabel = function (status) {
    return APPLICATION_STATUS_LABELS[status] || status;
  };

  // ── Role filter options ───────────────────────────────────────────────
  /**
   * Fills a role <select> from the roles people actually applied for, grouped
   * under the apply form's labels, so the filter follows the form's wording.
   * Keeps the first ("All roles") option and the current choice.
   * @param {HTMLSelectElement} select
   * @param {'pipeline'|'staff'} [group]
   */
  AdminCore.loadRoleOptions = async function (select, group) {
    if (!select) return;
    try {
      var data = await AdminCore.fetchJSON('/api/v1/applications/roles' + (group ? '?group=' + group : ''));
      var current = select.value;
      var first = select.options[0] ? select.options[0].outerHTML : '';
      select.innerHTML = first + (data.roles || []).map(function (r) {
        var label = AdminCore.escapeHtml(r.label);
        return '<option value="' + label + '">' + label + ' (' + r.count + ')</option>';
      }).join('');
      select.value = current;
    } catch (e) {
      console.error('Role options failed to load', e);
    }
  };

  // ── Expose globally ───────────────────────────────────────────────────
  window.AdminCore = AdminCore;
})();
