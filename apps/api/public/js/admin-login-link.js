/**
 * admin-login-link.js: a staff member's login link, from any admin page.
 *
 *   AdminLoginLink.open()                         asks for the address they log in with
 *   AdminLoginLink.open({ userId, email, name })  starts from a known person
 *                                                 (their Ops page, their People > Staff row)
 *
 * Then: email them the link, or make one to copy. A link made to copy can then
 * be emailed from VERGO as well (the same link, so the copy keeps working) or
 * put into the admin's own email. The link signs them in to their staff
 * profile once they choose a password, or keep the one they have
 * (/staff/set-password). It works once, for 7 days, and a new one replaces it.
 *
 * Server: POST /api/v1/ops/login-links and /login-links/send
 * (src/routes/ops/workers.ts). Needs admin-core.js and admin-shared.css.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var API = '/api/v1/ops';
  var MODAL_ID = 'login-link-modal';
  var modal = null;

  function byId(id) { return document.getElementById(id); }

  function longDate(iso) {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  }

  function ensureModal() {
    if (modal) return;
    modal = document.createElement('div');
    modal.id = MODAL_ID;
    modal.className = 'modal-backdrop d-none';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'login-link-title');
    modal.innerHTML =
      '<div class="modal">' +
        '<div class="modal-header"><h2 id="login-link-title">Login link</h2>' +
          '<button class="modal-close" type="button" data-login-link-close aria-label="Close">&times;</button></div>' +
        '<div class="modal-body" id="login-link-body"></div>' +
        '<div class="modal-footer" id="login-link-footer"></div>' +
      '</div>';
    document.body.appendChild(modal);
    modal.querySelector('[data-login-link-close]').addEventListener('click', close);
    AdminCore.initModalBehavior(MODAL_ID);
  }

  function close() {
    if (!modal) return;
    modal.classList.add('d-none');
    byId('login-link-body').innerHTML = '';
  }

  /** Footer actions, left to right. An entry with href is a link styled as a button. */
  function setActions(list) {
    var footer = byId('login-link-footer');
    footer.innerHTML = '';
    list.forEach(function (a) {
      var el = document.createElement(a.href ? 'a' : 'button');
      el.className = 'btn ' + (a.kind || 'btn-primary');
      el.textContent = a.label;
      if (a.href) el.href = a.href; else el.type = 'button';
      if (a.onClick) el.addEventListener('click', function () { a.onClick(el); });
      footer.appendChild(el);
    });
  }

  function showError(html) {
    byId('login-link-error').innerHTML = html ? '<div class="alert alert-error login-link-alert" role="alert">' + html + '</div>' : '';
  }

  /** Posts JSON with the admin session (admin-core.js adds the CSRF header); never throws on a 4xx. */
  async function post(path, body) {
    var res = await fetch(API + path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.status === 401) {
      location.href = '/login?redirect=' + encodeURIComponent(location.pathname + location.hash);
      throw new Error('Session expired');
    }
    var payload = await res.json().catch(function () { return {}; });
    return { ok: res.ok, status: res.status, body: payload };
  }

  // ── Step 1: who, and how ────────────────────────────────────────────────

  function showAsk(person) {
    var known = Boolean(person.userId);
    byId('login-link-title').textContent = person.name ? 'Login link: ' + person.name : 'Login link';
    byId('login-link-body').innerHTML =
      '<p class="fs-sm mb-2">A link that signs ' + (person.name ? esc(person.name) : 'them') + ' in to their staff profile on the website, ' +
        'where they keep their details up to date. They choose a password on the way in, or keep the one they have.</p>' +
      '<label class="as-label" for="login-link-email">' + (known ? 'They log in with' : 'The email address they log in with') + '</label>' +
      '<input class="as-input" type="email" id="login-link-email" autocomplete="off" spellcheck="false"' +
        (known ? ' readonly' : ' placeholder="name@example.com"') + ' value="' + esc(person.email || '') + '">' +
      '<div id="login-link-error"></div>' +
      '<p class="login-link-note">It works once, for 7 days. Making a new link stops any earlier one working.</p>';
    setActions([
      { label: 'Cancel', kind: 'btn-ghost', onClick: close },
      { label: 'Make a link to copy', kind: 'btn-ghost', onClick: function (btn) { make(btn, person, 'copy'); } },
      { label: 'Email them the link', onClick: function (btn) { make(btn, person, 'email'); } }
    ]);
  }

  async function make(btn, person, send) {
    var body = { send: send };
    if (person.userId) {
      body.userId = person.userId;
    } else {
      var email = byId('login-link-email').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showError('Type the email address they log in with.');
      body.email = email;
    }
    showError('');
    try {
      var r = await AdminCore.withLoading(btn, function () { return post('/login-links', body); });
      if (r.status === 404 && body.email) {
        return showError('No staff login uses ' + esc(body.email) + '. Check the spelling, or ' +
          '<a href="/ops#/workers?add=' + encodeURIComponent(body.email) + '" data-login-link-add>add them as a worker in Ops</a> first.');
      }
      if (!r.ok) return showError(esc(r.body.error || 'Something went wrong. Try again.'));
      var d = r.body.data;
      if (d.emailSent) {
        close();
        AdminCore.toast('Login link emailed to ' + d.sentTo, 'success');
        return;
      }
      showLink(d, send === 'email'
        ? 'Email not sent: ' + (d.emailError || 'unknown error') + '. Copy the link and send it to them yourself.'
        : null);
    } catch (err) {
      showError(esc(err.message || 'Could not reach VERGO. Try again.'));
    }
  }

  // ── Step 2: the link, to pass on ────────────────────────────────────────

  /** A draft in the admin's own email app, to them, with the link in it. */
  function mailtoFor(d, url) {
    var lines = [
      'Hi ' + (d.firstName || '') + ',',
      '',
      d.hasPassword
        ? 'Here is a link to your VERGO staff profile. It logs you in, and you can choose a new password on the way or keep the one you have. Then check your details are up to date.'
        : 'Here is a link to set up your VERGO staff login. Choose a password and you are logged in to your profile, where you can keep your details up to date.',
      '',
      url,
      '',
      'It works once, until ' + longDate(d.expiresAt) + '. You log in with ' + d.sentTo + '.',
      '',
      'Thanks'
    ];
    // The address as typed (some mail apps don't decode %40); anything else odd is escaped.
    return 'mailto:' + encodeURIComponent(d.sentTo).replace('%40', '@') +
      '?subject=' + encodeURIComponent('Your VERGO staff login') +
      '&body=' + encodeURIComponent(lines.join('\r\n'));
  }

  function showLink(d, warning) {
    var url = location.origin + d.path;
    var token = new URL(url).searchParams.get('token');
    byId('login-link-title').textContent = 'Login link: ' + d.name;
    byId('login-link-body').innerHTML =
      (warning ? '<div class="alert alert-warning login-link-alert" role="alert">' + esc(warning) + '</div>' : '') +
      '<p class="fs-sm mb-2">For ' + esc(d.name) + ', who logs in with <strong>' + esc(d.sentTo) + '</strong>. ' +
        'It opens their profile once they ' + (d.hasPassword ? 'log in (they can keep their password or choose a new one)' : 'choose a password') +
        '. It works once, until ' + esc(longDate(d.expiresAt)) + ', and is shown only now.</p>' +
      '<input class="as-input" id="login-link-url" readonly value="' + esc(url) + '">' +
      '<div id="login-link-error"></div>';
    setActions([
      { label: 'Close', kind: 'btn-ghost', onClick: close },
      { label: 'Write my own email', kind: 'btn-ghost', href: mailtoFor(d, url) },
      { label: 'Email this link to them', kind: 'btn-ghost', onClick: function (btn) { sendSame(btn, d, token); } },
      { label: 'Copy link', onClick: function () { copy(url); } }
    ]);
  }

  async function copy(url) {
    var input = byId('login-link-url');
    input.select();
    try { await navigator.clipboard.writeText(url); } catch (_e) { document.execCommand('copy'); }
    AdminCore.toast('Link copied', 'success');
  }

  /** Emails the link already made, so a copy already passed on keeps working. */
  async function sendSame(btn, d, token) {
    showError('');
    try {
      var r = await AdminCore.withLoading(btn, function () { return post('/login-links/send', { userId: d.userId, token: token }); });
      if (!r.ok) return showError(esc(r.body.error || 'Something went wrong. Try again.'));
      if (!r.body.data.emailSent) return showError('Email not sent: ' + esc(r.body.data.emailError || 'unknown error') + '. Copy the link and send it yourself.');
      AdminCore.toast('Login link emailed to ' + r.body.data.sentTo, 'success');
      btn.textContent = 'Emailed';
      btn.disabled = true;
    } catch (err) {
      showError(esc(err.message || 'Could not reach VERGO. Try again.'));
    }
  }

  window.AdminLoginLink = {
    open: function (person) {
      ensureModal();
      person = person || {};
      showAsk(person);
      modal.classList.remove('d-none');
      // Once it shows: a hidden box can't take the cursor.
      if (!person.userId) byId('login-link-email').focus();
    }
  };

  // "Add them as a worker" leaves for Ops > Workers with the address filled in.
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-login-link-add]')) close();
  });
})();
