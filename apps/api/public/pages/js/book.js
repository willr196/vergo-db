/* /book: the booking request. Posts to /api/v1/quotes as a BOOKING; the server
 * holds it to the same rules checked here (routes/quotes.ts bookingSchema).
 * Success is shown only once the server accepts it. */
(function () {
  'use strict';

  var form = document.getElementById('bookForm');
  if (!form) return;

  var sendBtn = document.getElementById('bookSend');
  var statusBox = document.getElementById('bookStatus');
  var rolesBox = document.getElementById('bookRoles');
  var roleInputs = Array.prototype.slice.call(form.querySelectorAll('input[data-role]'));
  var sending = false;

  function value(name) {
    var el = form.elements[name];
    return el && typeof el.value === 'string' ? el.value.trim() : '';
  }

  function staffByRole() {
    return roleInputs
      .map(function (input) {
        var n = Math.floor(Number(input.value));
        return { role: input.dataset.role, count: Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 0 };
      })
      .filter(function (entry) { return entry.count > 0; });
  }

  function clearErrors() {
    Array.prototype.slice.call(form.querySelectorAll('.field-invalid')).forEach(function (el) {
      el.classList.remove('field-invalid');
    });
    Array.prototype.slice.call(form.querySelectorAll('.field-error-message')).forEach(function (el) {
      el.parentNode.removeChild(el);
    });
    Array.prototype.slice.call(form.querySelectorAll('[aria-invalid]')).forEach(function (el) {
      el.removeAttribute('aria-invalid');
    });
  }

  function markInvalid(target, message) {
    var input = typeof target === 'string' ? form.elements[target] : target;
    if (!input) return;
    var wrapper = input.closest ? input.closest('.form-field') : null;
    if (input.setAttribute) input.setAttribute('aria-invalid', 'true');
    if (!wrapper) return;
    wrapper.classList.add('field-invalid');
    var msg = document.createElement('p');
    msg.className = 'field-error-message';
    msg.textContent = message;
    wrapper.appendChild(msg);
  }

  function showStatus(message, state) {
    statusBox.textContent = message;
    statusBox.dataset.state = state;
    statusBox.hidden = false;
  }

  function validate() {
    var problems = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value('eventDate'))) problems.push(['eventDate', 'Pick the date.']);
    if (!value('shiftStart')) problems.push(['shiftStart', 'Add a start time.']);
    if (!value('shiftEnd')) problems.push(['shiftEnd', 'Add a finish time.']);
    if (value('location').length < 3) problems.push(['location', 'Add the venue and postcode.']);
    if (!value('eventType')) problems.push(['eventType', 'Choose the type of event.']);
    if (!staffByRole().length) problems.push([roleInputs[0], 'Put a number next to at least one role.']);
    if (value('name').length < 2) problems.push(['name', 'Add your name.']);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value('email'))) problems.push(['email', 'Add a working email address.']);
    if (!/^[0-9+()\-\s]{7,20}$/.test(value('phone'))) problems.push(['phone', 'Add a phone number.']);
    return problems;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (sending) return;
    if (form.elements.website.value) return; // honeypot: drop it quietly

    clearErrors();
    statusBox.hidden = true;
    var problems = validate();
    if (problems.length) {
      problems.forEach(function (p) {
        if (p[0] === roleInputs[0]) {
          rolesBox.classList.add('field-invalid');
          var msg = document.createElement('p');
          msg.className = 'field-error-message';
          msg.textContent = p[1];
          rolesBox.appendChild(msg);
        } else {
          markInvalid(p[0], p[1]);
        }
      });
      showStatus(problems.length === 1 ? problems[0][1] : 'A few things are missing. They are marked above.', 'error');
      var first = form.querySelector('[aria-invalid="true"]') || (rolesBox.classList.contains('field-invalid') ? roleInputs[0] : null);
      if (first) first.focus();
      return;
    }

    var roles = staffByRole();
    var start = value('shiftStart');
    var end = value('shiftEnd');
    var payload = {
      intent: 'BOOKING',
      name: value('name'),
      email: value('email'),
      phone: value('phone'),
      eventType: value('eventType'),
      eventDate: value('eventDate'),
      location: value('location'),
      shiftStart: start,
      shiftEnd: end,
      // A finish at or before the start runs past midnight.
      shiftEndsNextDay: end <= start || undefined,
      staffNeeded: roles.reduce(function (n, r) { return n + r.count; }, 0),
      roles: roles.map(function (r) { return r.role; }),
      staffByRole: roles,
      honeypot: ''
    };

    sending = true;
    sendBtn.disabled = true;
    sendBtn.setAttribute('aria-busy', 'true');
    var label = sendBtn.textContent;
    sendBtn.textContent = 'Sending…';

    fetch((window.VERGO_CONFIG && window.VERGO_CONFIG.forms && window.VERGO_CONFIG.forms.quoteEndpoint) || '/api/v1/quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          return { ok: res.ok && body.ok !== false, status: res.status, body: body };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          var message = result.status === 429
            ? 'Too many requests from here in a short time. Please call us instead.'
            : (result.body && typeof result.body.error === 'string' && result.status !== 400)
              ? result.body.error
              : result.status === 400
                ? 'Something in the form needs checking. Please look it over and try again.'
                : 'Something went wrong sending that. Please call us instead.';
          showStatus(message, 'error');
          return;
        }
        form.reset();
        showStatus('Booking request sent. We\'ll confirm the team in writing. Nothing is booked or charged until then.', 'success');
        statusBox.setAttribute('tabindex', '-1');
        statusBox.focus();
        if (typeof window.gtag === 'function') {
          window.gtag('event', 'generate_lead', { form_name: 'booking_request' });
        }
      })
      .catch(function () {
        showStatus('Something went wrong sending that. Please call us instead.', 'error');
      })
      .finally(function () {
        sending = false;
        sendBtn.disabled = false;
        sendBtn.removeAttribute('aria-busy');
        sendBtn.textContent = label;
      });
  });
})();
