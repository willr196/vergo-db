/**
 * Staff sign-in pages: /staff/login, /staff/forgot-password and
 * /staff/set-password. Each form says which it is in data-staff-form.
 *
 * Session auth: the API sets the vergo.sid cookie (SameSite=Strict) on login,
 * so nothing is kept in the browser's storage here.
 */
(function () {
  'use strict';

  var form = document.querySelector('[data-staff-form]');
  if (!form) return;
  var kind = form.getAttribute('data-staff-form');
  var statusBox = document.getElementById('staffStatus');
  var button = form.querySelector('button[type="submit"]');

  function show(message, state) {
    statusBox.textContent = message;
    statusBox.dataset.state = state;
    statusBox.hidden = false;
  }

  /** Posts JSON and hands back { status, body }, never throwing on a 4xx. */
  function post(url, payload) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { status: res.status, body: body };
      });
    });
  }

  function busy(on, label) {
    button.disabled = on;
    // A message from the last try would read as the answer to this one.
    if (on) statusBox.hidden = true;
    if (label) button.textContent = label;
  }

  function looksLikeEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  /** Where to go after logging in: the staff page they were sent away from, or /staff. */
  function nextPage() {
    var next = new URLSearchParams(window.location.search).get('next') || '';
    return /^\/staff(\/[a-z-]+)?(\?[\w=&%-]*)?$/.test(next) && !/^\/staff\/(login|forgot-password|set-password)/.test(next) ? next : '/staff';
  }

  // ── Log in ────────────────────────────────────────────────────────────
  if (kind === 'login') {
    // Already signed in: straight to the account.
    fetch('/api/v1/user/session', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (body) { if (body && body.authenticated) window.location.replace(nextPage()); })
      .catch(function () {});

    var params = new URLSearchParams(window.location.search);
    if (params.get('set') === '1') show('Password saved. Log in with it now.', 'success');
    if (params.get('verified') === 'true') show('Email address confirmed. You can log in.', 'success');
    if (params.get('expired') === '1') show('You were logged out. Log in again to carry on.', 'info');

    // No password needed: a one-tap link by email.
    var linkButton = document.getElementById('emailLinkButton');
    if (linkButton) linkButton.addEventListener('click', function () {
      var email = form.elements.email.value.trim();
      if (!looksLikeEmail(email)) { form.elements.email.focus(); return show('Enter your email address first, then tap this again.', 'error'); }
      var linkLabel = linkButton.textContent;
      linkButton.disabled = true;
      linkButton.textContent = 'Sending…';
      statusBox.hidden = true;
      post('/api/v1/user/login-link', { email: email }).then(function (r) {
        if (r.status === 429) { show(r.body.error || 'Too many links asked for. Wait a while, or use your password.', 'error'); linkButton.disabled = false; linkButton.textContent = linkLabel; return; }
        show(r.body.message || 'If that address has a VERGO login, a link is on its way. Check your junk folder too.', 'success');
        linkButton.textContent = 'Send another link';
        linkButton.disabled = false;
      }).catch(function () {
        show('Could not reach VERGO. Check your connection and try again.', 'error');
        linkButton.disabled = false;
        linkButton.textContent = linkLabel;
      });
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var email = form.elements.email.value.trim();
      var password = form.elements.password.value;
      if (!looksLikeEmail(email)) return show('Enter the email address you sign in with.', 'error');
      if (password.length < 8) return show('Passwords are at least 8 characters.', 'error');

      var label = button.textContent;
      busy(true, 'Logging in…');
      post('/api/v1/user/login', { email: email, password: password, remember: !!(form.elements.remember && form.elements.remember.checked) })
        .then(function (r) {
          if (r.status === 200 && r.body.ok) {
            // replace: Back from the account should not land on the login form again.
            window.location.replace(nextPage());
            return;
          }
          var code = r.body.code;
          if (code === 'MUST_CHANGE_PASSWORD' && r.body.token) {
            // A temporary password: choose a real one before going any further.
            window.location.assign('/staff/set-password?token=' + encodeURIComponent(r.body.token) + '&invite=1');
            return;
          }
          if (code === 'EMAIL_NOT_VERIFIED') {
            show('Your login is not set up yet. Use the link in the email we sent you, or choose "Forgot your password?" to get a new one.', 'error');
          } else if (r.status === 423 || r.status === 401 || r.status === 400) {
            show(r.body.error || 'That email and password do not match.', 'error');
          } else if (r.status === 429) {
            show('Too many tries. Wait a few minutes and try again.', 'error');
          } else {
            show('Something went wrong. Try again in a moment.', 'error');
          }
          busy(false, label);
        })
        .catch(function () {
          show('Could not reach VERGO. Check your connection and try again.', 'error');
          busy(false, label);
        });
    });
    return;
  }

  // ── Login link (from the email) ─────────────────────────────────────
  if (kind === 'login-link') {
    var linkToken = new URLSearchParams(window.location.search).get('token') || '';
    // The token is a key to the account: keep it out of the address bar and history.
    if (linkToken && window.history && window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
    if (!/^[a-f0-9]{64}$/i.test(linkToken)) {
      busy(true);
      show('This link is missing its code or has been cut short. Open it straight from the email, or ask for a new one on the login page.', 'error');
      return;
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var label = button.textContent;
      busy(true, 'Logging in…');
      post('/api/v1/user/login-link/verify', { token: linkToken, remember: !!(form.elements.remember && form.elements.remember.checked) })
        .then(function (r) {
          if (r.status === 200 && r.body.ok) { window.location.assign('/staff'); return; }
          show(r.status === 429 ? 'Too many tries. Wait a few minutes and try again.' : (r.body.error || 'That link did not work. Ask for a new one on the login page.'), 'error');
          busy(r.status !== 429, r.status === 429 ? label : undefined);
        })
        .catch(function () {
          show('Could not reach VERGO. Check your connection and try again.', 'error');
          busy(false, label);
        });
    });
    return;
  }

  // ── Forgot password ──────────────────────────────────────────────────
  if (kind === 'forgot') {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var email = form.elements.email.value.trim();
      if (!looksLikeEmail(email)) return show('Enter the email address you sign in with.', 'error');
      var label = button.textContent;
      busy(true, 'Sending…');
      post('/api/v1/user/forgot-password', { email: email })
        .then(function (r) {
          if (r.status === 429) {
            show('Too many requests. Wait a few minutes and try again.', 'error');
            busy(false, label);
            return;
          }
          // Same answer whether or not the address has an account.
          show('If that address has a VERGO login, a link is on its way. It works for an hour. Check your junk folder too.', 'success');
          busy(false, 'Send again');
        })
        .catch(function () {
          show('Could not reach VERGO. Check your connection and try again.', 'error');
          busy(false, label);
        });
    });
    return;
  }

  // ── Set password (invite, login link from Ops, reset or forced change) ─
  if (kind === 'set-password') {
    var query = new URLSearchParams(window.location.search);
    var token = query.get('token') || '';
    var invite = query.get('invite') === '1';
    // A link from Ops or the roster welcome opens their profile; a forgotten
    // password goes back to the account's front page.
    var landing = invite ? '/staff/profile' : '/staff';
    var heading = document.getElementById('setPasswordHeading');
    var lede = document.getElementById('setPasswordLede');
    var expiredMessage = 'This link has expired or has already been used. Get a new one from "Forgot your password?" on the login page, or ask us to send another.';
    // The token is a key to the account: keep it out of the address bar, the
    // history and any Referer once it has been read.
    if (token && window.history && window.history.replaceState) {
      window.history.replaceState(null, '', window.location.pathname + (invite ? '?invite=1' : ''));
    }
    if (invite) {
      heading.textContent = 'Set up your login';
      lede.textContent = 'Choose a password for your VERGO staff account. At least 8 characters, and something you don\'t use anywhere else.';
    }
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      busy(true);
      show('This link is missing its code or has been cut short. Open it straight from the message, or ask for a new one from "Forgot your password?".', 'error');
      return;
    }

    var remember = function () { return Boolean(form.elements.remember && form.elements.remember.checked); };
    var keepButton = null;
    var working = false;

    function signedIn(r) {
      if (r.status === 200 && r.body.ok) {
        window.location.assign(r.body.signedIn ? landing : '/staff/login?set=1');
        return true;
      }
      if (r.status === 400 && r.body && r.body.code === 'PASSWORD_NEEDED') show('Choose a password above to log in.', 'error');
      else if (r.status === 400) show(expiredMessage, 'error');
      else if (r.status === 429) show('Too many tries. Wait a few minutes and try again.', 'error');
      else show('Something went wrong. Try again in a moment.', 'error');
      return false;
    }

    function offline(label) {
      show('Could not reach VERGO. Check your connection and try again.', 'error');
      busy(false, label);
      if (keepButton) keepButton.disabled = false;
      working = false;
    }

    // Check the link before they type anything, greet them by name and show
    // the address they log in with (a link sent by WhatsApp may be the only
    // place they see it, and password managers save it with the password).
    post('/api/v1/user/set-password/check', { token: token })
      .then(function (r) {
        if (r.status === 400) { busy(true); show(expiredMessage, 'error'); return; }
        if (!(r.status === 200 && r.body.ok)) return;
        var name = r.body.firstName ? String(r.body.firstName).trim() : '';
        if (r.body.email) {
          document.getElementById('loginEmail').value = r.body.email;
          document.getElementById('loginEmailField').hidden = false;
        }
        // Only a link from Ops or the roster welcome offers to keep a password:
        // someone who asked to reset theirs came for a new one.
        if (invite && r.body.hasPassword) {
          heading.textContent = name ? 'Hi ' + name + ', log in to VERGO' : 'Log in to VERGO';
          lede.textContent = 'Choose a new password if you\'d like one, or keep the one you have.';
          keepButton = document.createElement('button');
          keepButton.type = 'button';
          keepButton.className = 'btn btn-quiet btn-block';
          keepButton.textContent = 'Keep my password and log in';
          button.parentNode.appendChild(keepButton);
          keepButton.addEventListener('click', function () {
            if (working) return;
            working = true;
            var label = keepButton.textContent;
            keepButton.disabled = true;
            keepButton.textContent = 'Logging in…';
            busy(true);
            post('/api/v1/user/set-password/sign-in', { token: token, remember: remember() })
              .then(function (res) {
                if (signedIn(res)) return;
                keepButton.textContent = label;
                keepButton.disabled = false;
                busy(false);
                working = false;
              })
              .catch(function () { keepButton.textContent = label; offline(); });
          });
        } else if (name) {
          heading.textContent = invite ? 'Hi ' + name + ', set up your login' : 'Hi ' + name + ', choose a new password';
        }
      })
      // The check only shapes the page; saving still works without it.
      .catch(function () {});

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (working) return;
      var password = form.elements.password.value;
      var confirm = form.elements.confirm.value;
      if (password.length < 8) return show('Use at least 8 characters.', 'error');
      if (password.length > 72) return show('Use 72 characters or fewer.', 'error');
      if (password !== confirm) return show('The two passwords are different. Type them again.', 'error');

      working = true;
      var label = button.textContent;
      busy(true, 'Saving…');
      if (keepButton) keepButton.disabled = true;
      post('/api/v1/user/reset-password', { token: token, password: password, signIn: true, remember: remember() })
        .then(function (r) {
          if (signedIn(r)) return;
          busy(false, label);
          if (keepButton) keepButton.disabled = false;
          working = false;
        })
        .catch(function () { offline(label); });
    });
  }
})();
