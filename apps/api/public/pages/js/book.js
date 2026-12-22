/* /book: the booking request. Posts to /api/v1/quotes as a BOOKING; the server
 * holds it to the same rules checked here (routes/quotes.ts bookingSchema).
 * Success is shown only once the server accepts it. */
(function () {
  'use strict';

  // The curtains (partials/curtains.eta) part by themselves; any tap, key or
  // scroll hurries them, and they go once they're done.
  var root = document.documentElement;
  var curtains = document.querySelector('[data-curtains]');
  if (curtains && root.classList.contains('curtains-arrive')) {
    var done = function () { root.classList.remove('curtains-arrive'); };
    var hurry = function () {
      if (!curtains.getAnimations) { done(); return; }
      document.getAnimations().forEach(function (a) { a.playbackRate = 4; });
    };
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { window.addEventListener(t, hurry, { once: true, passive: true }); });
    curtains.addEventListener('animationend', function (e) { if (e.animationName === 'curtains-gone') done(); });
  }

  var form = document.getElementById('bookForm');
  if (!form) return;

  var sendBtn = document.getElementById('bookSend');
  var statusBox = document.getElementById('bookStatus');
  var rolesBox = document.getElementById('bookRoles');
  var roleInputs = Array.prototype.slice.call(form.querySelectorAll('input[data-role]'));
  var recapBox = document.getElementById('bookRecap');
  var recapLine = document.getElementById('bookRecapLine');
  var totalBox = document.getElementById('bookRecapTotal');
  var sending = false;

  /** Today in London, so a phone set to another time zone can't offer yesterday. */
  function today() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return ''; }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(today())) form.elements.eventDate.min = today();

  /** "Sat 26 Dec, 18:00 to 01:00 the next day. 3 waiting staff, 1 bar staff." Says only what they've filled in. */
  function recap() {
    var when = [];
    var date = value('eventDate');
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      var day = new Date(date + 'T00:00:00Z');
      if (!isNaN(day)) when.push(day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }));
    }
    var start = value('shiftStart');
    var end = value('shiftEnd');
    if (start && end) when.push(start + ' to ' + end + (end <= start ? ' the next day' : ''));
    var who = staffByRole().map(function (r) { return r.count + ' ' + (r.count === 1 && /s$/.test(r.role) ? r.role.slice(0, -1) : r.role).toLowerCase(); });
    var guests = guestCount();
    return [when.join(', '), guests ? guests + (guests === 1 ? ' guest' : ' guests') : '', who.join(', ')].filter(Boolean).map(function (s) { return s + '.'; }).join(' ');
  }
  /** Whole guests, or null when they left it blank. */
  function guestCount() {
    var n = Number(value('guestCount'));
    return value('guestCount') && Number.isInteger(n) && n >= 1 && n <= 100000 ? n : null;
  }
  /** A wedding is Premium on the rate card, so it's priced that way here too (the planner's own list, planner-rules.ts). */
  function serviceLevel() {
    var cfg = window.VERGO_CONFIG || {};
    var events = (cfg.planner && cfg.planner.options.events) || [];
    var premium = events.some(function (e) { return e.label === value('eventType') && e.level === 'premium'; });
    return premium && cfg.rates.premiumEnabled ? 'premium' : 'standard';
  }
  /** The estimate at the event's rate, in whole sentences: the figure, then what's in it. Null until there are times and someone with an hourly rate. */
  function estimate() {
    var rates = window.VERGO_CONFIG && window.VERGO_CONFIG.rates;
    if (!rates || !window.VergoQuoteCalc) return null;
    var start = value('shiftStart');
    var end = value('shiftEnd');
    if (!start || !end) return null;
    // Event managers and cocktail specialists have a rate of their own (data-rate).
    var ownRate = {};
    roleInputs.forEach(function (i) { var key = i.getAttribute('data-rate'); if (key && rates[key]) ownRate[i.dataset.role] = rates[key]; });
    var quoted = roleInputs.filter(function (i) { return i.hasAttribute('data-quoted'); }).map(function (i) { return i.dataset.role; });
    var q = window.VergoQuoteCalc.quoteShift({
      start: start,
      end: end,
      finishesNextDay: end <= start,
      date: value('eventDate'),
      level: serviceLevel(),
      staff: staffByRole().map(function (r) { return { role: r.role, count: r.count, senior: quoted.indexOf(r.role) !== -1, rate: ownRate[r.role] }; })
    }, rates);
    if (!q || !q.pricedPeople) return null;
    var pounds = function (n) { return '£' + n.toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
    var hours = q.billedMinutes / 60;
    // "4 x 5 hours at £21/hr and 1 x 5 hours at £27/hr": one part for each rate in the team.
    var byRate = [];
    staffByRole().forEach(function (r) {
      if (quoted.indexOf(r.role) !== -1) return;
      var rate = ownRate[r.role] || q.rate;
      var line = byRate.filter(function (l) { return l.rate === rate; })[0];
      if (line) line.count += r.count; else byRate.push({ rate: rate, count: r.count });
    });
    var why = byRate.map(function (l) { return l.count + ' x ' + hours + ' hours at ' + pounds(l.rate) + '/hr'; }).join(' and ');
    if (serviceLevel() === 'premium') why += ' (weddings are at our Premium rate)';
    if (q.workedMinutes < rates.minimumHours * 60) why += ' (the ' + rates.minimumHours + '-hour minimum)';
    if (q.newYearsEveMinutes) why += ', with ' + pounds(q.uplift) + ' for New Year\'s Eve from ' + (rates.newYearsEveFromHour % 12 || 12) + 'pm';
    else if (q.afterMidnightMinutes) why += ', with ' + pounds(q.uplift) + ' for the hours after midnight';
    why += '.';
    if (q.seniorPeople) why += ' ' + staffByRole().filter(function (r) { return quoted.indexOf(r.role) !== -1; }).map(function (r) { return r.role; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + ' quoted on top.';
    // A big booking has its own payment and cancellation terms (config/pricing.ts LARGE_BOOKINGS, when on).
    var big = window.VERGO_CONFIG.terms && window.VERGO_CONFIG.terms.largeBookings;
    if (big && q.total >= big.fromGBP) why += ' ' + big.payment + ' ' + big.cancellation;
    // The deposit (25% of the total, counting towards it), only on a total with nothing quoted on top.
    if (rates.depositPct && window.VergoQuoteCalc.depositFor) {
      if (q.seniorPeople) why += ' ' + rates.depositPct + '% deposit, worked out on the confirmed total.';
      else {
        var d = window.VergoQuoteCalc.depositFor(q.total, rates.depositPct);
        why += ' ' + rates.depositPct + '% deposit ' + pounds(d.deposit) + ', balance after deposit ' + pounds(d.balance) + '. Your deposit goes towards the total.';
      }
    }
    return { price: 'About ' + pounds(q.total) + (rates.vatRegistered ? ' + VAT' : ''), why: why + ' We confirm the final price in writing.' };
  }
  function refreshRecap() {
    // Shown once there's a team to read back: before that it would only repeat the date.
    recapBox.hidden = !staffByRole().length;
    recapLine.textContent = recapBox.hidden ? '' : recap();
    var est = recapBox.hidden ? null : estimate();
    totalBox.hidden = !est;
    document.getElementById('bookRecapPrice').textContent = est ? est.price : '';
    document.getElementById('bookRecapWhy').textContent = est ? est.why : '';
  }
  form.addEventListener('input', refreshRecap);
  form.addEventListener('change', refreshRecap);

  /** The form gives way to what happens next. */
  function showDone(name, line) {
    var terms = (window.VERGO_CONFIG && window.VERGO_CONFIG.terms) || {};
    document.getElementById('bookDoneTitle').textContent = 'Thanks, ' + name.split(/\s+/)[0] + '. It\'s with us.';
    document.getElementById('bookDoneRecap').textContent = line;
    document.getElementById('bookDoneReply').textContent = terms.replyTime ? 'We reply ' + terms.replyTime + '.' : 'We reply to you.';
    var done = document.getElementById('bookDone');
    form.hidden = true;
    document.getElementById('bookAsk').hidden = true;
    done.hidden = false;
    done.focus({ preventScroll: true });
    done.scrollIntoView({ block: 'center' });
  }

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
    else if (today() && value('eventDate') < today()) problems.push(['eventDate', 'That date has passed. Pick another.']);
    if (!value('shiftStart')) problems.push(['shiftStart', 'Add a start time.']);
    if (!value('shiftEnd')) problems.push(['shiftEnd', 'Add a finish time.']);
    if (value('location').length < 3) problems.push(['location', 'Add the venue and postcode.']);
    if (!value('eventType')) problems.push(['eventType', 'Choose the type of event.']);
    if ((value('guestCount') || form.elements.guestCount.validity.badInput) && !guestCount()) problems.push(['guestCount', 'Put a whole number, or leave it blank.']);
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
      guestCount: guestCount() || undefined,
      serviceLevel: serviceLevel() === 'premium' ? 'PREMIUM' : undefined,
      message: value('notes') || undefined,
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
      body: JSON.stringify(Object.assign(payload, { /* where they came from: no cookie, see src/services/enquirySource.ts */ sentFrom: { page: location.pathname + location.search, referrer: document.referrer || '' } }))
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
        showDone(payload.name, recap());
        form.reset();
        refreshRecap();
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
