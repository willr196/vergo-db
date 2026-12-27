/* /book: the booking request. Posts to /api/v1/quotes as a BOOKING; the server
 * holds it to the same rules checked here (routes/quotes.ts bookingSchema).
 * Success is shown only once the server accepts it.
 *
 * The roles sit in groups (<details>, book.eta). Each group's summary says how
 * many are in it; the recap lists every line with its price, or "Quoted" for
 * a role priced per booking, and a total only when every line has a price.
 * Prices come from quote-calc.js and VERGO_CONFIG.rates: one service level for
 * the whole booking (pricing.ts bookingLevel). Nothing is ever added for them:
 * a suggestion is a button they press. */
(function () {
  'use strict';

  var form = document.getElementById('bookForm');
  if (!form) return;

  var sendBtn = document.getElementById('bookSend');
  var statusBox = document.getElementById('bookStatus');
  var rolesBox = document.getElementById('bookRoles');
  var roleInputs = Array.prototype.slice.call(form.querySelectorAll('input[data-role]'));
  var customCount = document.getElementById('bookCustomCount');
  var customWhat = document.getElementById('bookCustom');
  var groups = Array.prototype.slice.call(form.querySelectorAll('details[data-group]'));
  var recapBox = document.getElementById('bookRecap');
  var recapLine = document.getElementById('bookRecapLine');
  var totalBox = document.getElementById('bookRecapTotal');
  var sending = false;

  /** Today in London, so a phone set to another time zone can't offer yesterday. */
  function today() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return ''; }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(today())) form.elements.eventDate.min = today();

  /** "Sat 26 Dec 2026, 18:00 to 01:00 the next day. 3 waiting staff, 1 bar staff." Says only what they've filled in. */
  function recap() {
    var when = [];
    var date = value('eventDate');
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      var day = new Date(date + 'T00:00:00Z');
      if (!isNaN(day)) when.push(day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
    }
    var start = value('shiftStart');
    var end = value('shiftEnd');
    if (start && end) when.push(start + ' to ' + end + (end <= start ? ' the next day' : ''));
    var who = allLines().map(function (r) { return r.count + ' ' + lineName(r); });
    var guests = guestCount();
    return [when.join(', '), guests ? guests + (guests === 1 ? ' guest' : ' guests') : '', who.join(', ')].filter(Boolean).map(function (s) { return s + '.'; }).join(' ');
  }
  /** Whole guests, or null when they left it blank. */
  function guestCount() {
    var n = Number(value('guestCount'));
    return value('guestCount') && Number.isInteger(n) && n >= 1 && n <= 100000 ? n : null;
  }
  /** "3 waiting staff", "1 waiting staff", "1 cleaner": the role, singular for one where it reads right. */
  function lineName(r) {
    if (r.custom) return r.role.toLowerCase();
    return (r.count === 1 && /s$/.test(r.role) && !/staff$/i.test(r.role) ? r.role.slice(0, -1) : r.role).toLowerCase();
  }
  /** The planner's own entry for the type of event they chose (book.eta data-event), or null. */
  function plannerEvent() {
    var cfg = window.VERGO_CONFIG || {};
    var option = form.elements.eventType.options[form.elements.eventType.selectedIndex];
    var key = option && option.getAttribute('data-event');
    return ((key && cfg.planner && cfg.planner.options.events) || []).filter(function (e) { return e.key === key; })[0] || null;
  }
  /** The occasion's level: a wedding is Premium on the rate card (the planner's own list, planner-rules.ts). */
  function chosenLevel() {
    var event = plannerEvent();
    return event && event.level === 'premium' && window.VERGO_CONFIG.rates.premiumEnabled ? 'premium' : 'standard';
  }
  /** The booking's one level: the occasion's, or Premium when a cocktail specialist is in it (quote-calc.js bookingLevel). */
  function serviceLevel() {
    var rates = window.VERGO_CONFIG && window.VERGO_CONFIG.rates;
    if (!rates || !window.VergoQuoteCalc || !window.VergoQuoteCalc.bookingLevel) return chosenLevel();
    return window.VergoQuoteCalc.bookingLevel(chosenLevel(), staffForCalc(), rates);
  }
  /** The team as the calculator takes it. */
  function staffForCalc() {
    var rates = (window.VERGO_CONFIG && window.VERGO_CONFIG.rates) || {};
    return allLines().map(function (r) {
      var input = r.input;
      var key = input && input.getAttribute('data-rate');
      return { key: input ? input.getAttribute('data-key') : null, label: r.role, count: r.count, senior: r.quoted, rate: key && rates[key] ? rates[key] : undefined, premiumRole: Boolean(input && input.hasAttribute('data-premium-role')) };
    });
  }
  /**
   * The rates this page was drawn with (book.eta data-rates) against the
   * browser's config. A stale cached copy that disagrees gets no estimate,
   * only a word to refresh: never a figure the page can't stand behind.
   */
  function ratesStale() {
    var rates = window.VERGO_CONFIG && window.VERGO_CONFIG.rates;
    var drawn;
    try { drawn = JSON.parse(form.getAttribute('data-rates') || '{}'); } catch (e) { return true; }
    if (!rates) return true;
    return Object.keys(drawn).some(function (k) { return drawn[k] !== null && rates[k] !== undefined && rates[k] !== drawn[k]; });
  }
  var pounds = function (n) { return '£' + n.toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  /**
   * The estimate, line by line: { lines: [{ text, amount | null }], discount, total, complete, why, deposit }.
   * Null until there are times and someone with an hourly rate. A quoted line has amount null,
   * so the total is a known subtotal and the deposit waits for the confirmed total.
   */
  function estimate() {
    var rates = window.VERGO_CONFIG && window.VERGO_CONFIG.rates;
    if (!rates || !window.VergoQuoteCalc || !window.VergoQuoteCalc.priceTeam) return null;
    var start = value('shiftStart');
    var end = value('shiftEnd');
    if (!start || !end) return null;
    if (ratesStale()) return { stale: true };
    var staff = staffForCalc();
    var event = plannerEvent();
    // The same sum as the planner's Call Sheet (quote-calc.js priceTeam), early-booking discount included.
    var sum = window.VergoQuoteCalc.priceTeam({
      event: event && event.key, date: value('eventDate'), today: today(), level: chosenLevel(), start: start, end: end, lines: staff
    }, rates, window.VERGO_CONFIG.terms && window.VERGO_CONFIG.terms.earlyBooking);
    var level = sum.level;
    var q = sum.quote;
    if (!q || !q.pricedPeople) return null;
    var hours = q.billedMinutes / 60;
    var lines = allLines().map(function (r, i) {
      if (r.quoted) return { text: r.count + ' ' + lineName(r), amount: null };
      var line = sum.lines[i];
      return { text: r.count + ' ' + lineName(r) + ' · ' + hours + ' hours at ' + pounds(line.rate) + '/hr', amount: line.amount };
    });
    var complete = !q.seniorPeople;
    var notes = [];
    if (level === 'premium' && chosenLevel() !== 'premium') notes.push('Cocktail specialists put the whole booking at our Premium rate.');
    else if (level === 'premium' && staff.some(function (s) { return !s.senior && !s.rate; })) notes.push('Weddings are at our Premium rate.');
    if (q.workedMinutes < rates.minimumHours * 60) notes.push('Each person is booked for the ' + rates.minimumHours + '-hour minimum.');
    if (q.newYearsEveMinutes) notes.push('Includes ' + pounds(q.uplift) + ' for New Year\'s Eve from ' + (rates.newYearsEveFromHour % 12 || 12) + 'pm.');
    else if (q.afterMidnightMinutes) notes.push('Includes ' + pounds(q.uplift) + ' for the hours after midnight.');
    // A big booking has its own payment and cancellation terms (config/pricing.ts LARGE_BOOKINGS, when on).
    var big = window.VERGO_CONFIG.terms && window.VERGO_CONFIG.terms.largeBookings;
    if (big && q.total >= big.fromGBP) notes.push(big.payment + ' ' + big.cancellation);
    var deposit = null;
    if (rates.depositPct && window.VergoQuoteCalc.depositFor) {
      var note = (window.VERGO_CONFIG.terms && window.VERGO_CONFIG.terms.depositNote) || '';
      var days = window.VERGO_CONFIG.terms && window.VERGO_CONFIG.terms.balanceDaysBefore;
      var schedule = window.VergoQuoteCalc.paymentSchedule ? window.VergoQuoteCalc.paymentSchedule(value('eventDate'), today(), days) : null;
      // Too close for a deposit: the whole amount confirms it.
      if (schedule && schedule.full) deposit = 'Full amount due to confirm, as the event is ' + days + ' days away or less.';
      else if (!complete) deposit = rates.depositPct + '% deposit, worked out on the confirmed total once the quoted lines are priced. ' + note;
      else {
        var d = window.VergoQuoteCalc.depositFor(q.total, rates.depositPct);
        deposit = rates.depositPct + '% deposit ' + pounds(d.deposit) + ', balance ' + pounds(d.balance) + ' due ' + (schedule ? schedule.dueLabel : days + ' days before your event') + '. ' + note;
      }
    }
    return {
      lines: lines,
      discount: sum.discount && { text: 'Early booking: ' + sum.discount.pct + '% off ' + sum.discount.roles.join(' and ').toLowerCase(), amount: sum.discount.amount },
      label: complete ? 'Estimated total' : 'Known so far',
      price: pounds(q.total) + (rates.vatRegistered ? ' + VAT' : ''),
      why: notes.concat(complete ? [] : ['The quoted lines come on top.']).join(' '),
      deposit: deposit,
      level: level
    };
  }
  /** The hourly rate beside each role at the booking's level: £26 for the standard roles at Premium. Own rates never change. */
  function refreshRates() {
    var rates = window.VERGO_CONFIG && window.VERGO_CONFIG.rates;
    if (!rates || ratesStale()) return;
    var rate = serviceLevel() === 'premium' && rates.premiumRate ? rates.premiumRate : rates.standardRate;
    Array.prototype.forEach.call(form.querySelectorAll('[data-level-rate]'), function (el) { el.textContent = pounds(rate) + '/hr'; });
  }
  /** Each group's summary: how many people are in it, so a closed group still shows what's chosen. */
  function refreshGroups() {
    groups.forEach(function (g) {
      var n = 0;
      Array.prototype.forEach.call(g.querySelectorAll('input[data-role], input[data-custom-count]'), function (i) { n += count(i); });
      var badge = g.querySelector('[data-group-count]');
      badge.hidden = !n;
      badge.textContent = n ? n + (n === 1 ? ' person' : ' people') : '';
    });
  }
  /**
   * "We suggest": only from a verified rule (planner-rules.ts ratios with fromGuests, e.g. an event
   * manager from 100 guests at a wedding or corporate event), and only as a button: never added for them.
   */
  var suggestion = null;
  function refreshSuggestion() {
    var cfg = window.VERGO_CONFIG || {};
    var box = document.getElementById('bookSuggest');
    suggestion = null;
    var p = cfg.planner;
    var event = plannerEvent();
    var guests = guestCount();
    var lines = allLines();
    var leads = lines.some(function (r) { return r.input && /^(supervisor|manager)$/.test(r.input.getAttribute('data-key') || ''); });
    var rule = event && p.rules && p.rules.approved && p.rules.ratios[event.key] && p.rules.ratios[event.key].manager;
    if (rule && guests && rule.fromGuests && guests >= rule.fromGuests && lines.length && !leads) {
      var input = form.querySelector('input[data-key="manager"]');
      var rate = cfg.rates && cfg.rates.eventManagerRate;
      if (input) suggestion = { input: input, text: 'For ' + guests + ' guests at ' + event.phrase.replace(/^an? /, 'a ') + ', we usually suggest an event manager to run the team on the day' + (rate ? ' (' + pounds(rate) + '/hr)' : '') + '. It\'s your choice.', button: 'Add an event manager' };
    }
    box.hidden = !suggestion;
    if (suggestion) {
      document.getElementById('bookSuggestText').textContent = suggestion.text;
      document.getElementById('bookSuggestAdd').textContent = suggestion.button;
    }
  }
  document.getElementById('bookSuggestAdd').addEventListener('click', function () {
    if (!suggestion) return;
    var input = suggestion.input;
    input.value = String(count(input) + 1);
    var group = input.closest('details');
    if (group) group.open = true;
    refreshRecap();
    input.focus();
  });

  /** The − and + either side of each count: − stops at none, + at the most a line takes. */
  function refreshSteppers() {
    Array.prototype.forEach.call(form.querySelectorAll('[data-step]'), function (b) {
      var n = count(b.parentNode.querySelector('input'));
      b.disabled = b.getAttribute('data-step') === '-1' ? n <= 0 : n >= 500;
    });
  }
  form.addEventListener('click', function (event) {
    var b = event.target.closest ? event.target.closest('[data-step]') : null;
    if (!b) return;
    var input = b.parentNode.querySelector('input');
    var n = Math.min(500, Math.max(0, count(input) + Number(b.getAttribute('data-step'))));
    input.value = n ? String(n) : '';
    refreshRecap();
    // − just reached none and switched itself off: focus stays with this role.
    if (b.disabled) input.focus({ preventScroll: true });
  });

  function refreshRecap() {
    refreshGroups();
    refreshSteppers();
    refreshRates();
    // Shown once there's a team to read back: before that it would only repeat the date.
    var lines = allLines();
    recapBox.hidden = !lines.length;
    recapLine.textContent = recapBox.hidden ? '' : recap();
    var est = recapBox.hidden ? null : estimate();
    var list = document.getElementById('bookLines');
    list.textContent = '';
    lines.forEach(function (r, i) {
      var li = document.createElement('li');
      var what = document.createElement('span');
      var price = document.createElement('span');
      price.className = 'book-line-price';
      var line = est && est.lines ? est.lines[i] : null;
      what.textContent = line ? line.text : r.count + ' ' + lineName(r);
      // A quoted line says so: never £0, never left blank to look free.
      price.textContent = r.quoted ? 'Quoted' : line && line.amount !== null ? pounds(line.amount) : '';
      li.appendChild(what);
      li.appendChild(price);
      list.appendChild(li);
    });
    if (est && est.discount) {
      var off = document.createElement('li');
      off.className = 'book-line-discount';
      off.innerHTML = '<span></span><span class="book-line-price"></span>';
      off.firstChild.textContent = est.discount.text;
      off.lastChild.textContent = '−' + pounds(est.discount.amount);
      list.appendChild(off);
    }
    var priced = Boolean(est && !est.stale);
    totalBox.hidden = !priced;
    document.getElementById('bookTotalLabel').textContent = priced ? est.label : '';
    document.getElementById('bookRecapPrice').textContent = priced ? est.price : '';
    document.getElementById('bookRecapWhy').textContent = est && est.stale
      ? 'Our prices have changed since this page loaded. Refresh the page to see the estimate.'
      : priced ? est.why : value('shiftStart') && value('shiftEnd') ? '' : 'Add the start and finish times to see the price.';
    var dep = document.getElementById('bookDeposit');
    dep.hidden = !(priced && est.deposit);
    dep.textContent = priced && est.deposit ? est.deposit : '';
    refreshSuggestion();
    refreshRunning(priced ? est : null);
  }

  /**
   * Phones: the total in a slim bar at the foot of the screen, once there's a date, times and
   * someone priced. It sits in the form just above the summary (position: sticky), so it is
   * never over the summary or the send button, and it goes while the summary is on screen.
   */
  var running = document.getElementById('bookRunning');
  var lastUsed = null;
  function refreshRunning(est) {
    var was = running.hidden;
    running.hidden = !(est && /^\d{4}-\d{2}-\d{2}$/.test(value('eventDate')));
    document.getElementById('bookRunningLabel').textContent = running.hidden ? '' : est.label;
    document.getElementById('bookRunningPrice').textContent = running.hidden ? '' : est.price;
    if (was && !running.hidden) keepClear(lastUsed || document.activeElement);
  }
  /** Moves the page up if the bar has landed on what they're using. */
  function keepClear(el) {
    if (!el || el === running || !form.contains(el)) return;
    requestAnimationFrame(function () {
      if (running.hidden || running.classList.contains('is-away') || getComputedStyle(running).display === 'none') return;
      var bar = running.getBoundingClientRect();
      var box = el.getBoundingClientRect();
      if (box.bottom > bar.top - 8 && box.top < bar.bottom && bar.bottom >= window.innerHeight - 2) window.scrollBy(0, box.bottom - bar.top + 16);
    });
  }
  form.addEventListener('focusin', function (event) { lastUsed = event.target; keepClear(event.target); });
  form.addEventListener('pointerdown', function (event) { lastUsed = event.target.closest('button, input, select, textarea, summary') || lastUsed; });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      running.classList.toggle('is-away', entries[entries.length - 1].isIntersecting);
    }).observe(recapBox);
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

  /** A whole number from 0 to 500 from a count box; anything else is 0. */
  function count(input) {
    var n = Math.floor(Number(input && input.value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 0;
  }
  /** "Something else: a magician", from the custom line, or null. */
  function customRole() {
    var what = customWhat ? customWhat.value.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    return what ? 'Something else: ' + what : null;
  }
  /** Every line they've counted, in the page's order, the custom line last. */
  function allLines() {
    var lines = roleInputs
      .map(function (input) { return { role: input.dataset.role, count: count(input), quoted: input.hasAttribute('data-quoted'), input: input }; })
      .filter(function (entry) { return entry.count > 0; });
    if (customCount && count(customCount) && customRole()) lines.push({ role: customRole(), count: count(customCount), quoted: true, custom: true, input: null });
    return lines;
  }
  /** What the server takes: role names and counts, nothing else (no rates, no prices). */
  function staffByRole() {
    return allLines().map(function (r) { return { role: r.role, count: r.count }; });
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
    var wrapper = input.closest ? (input.closest('.book-role') || input.closest('.form-field')) : null;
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
    if (customCount && count(customCount) && !customRole()) problems.push([customWhat, 'Say what the something else is.']);
    else if (customRole() && !count(customCount)) problems.push([customCount, 'Say how many you need.']);
    else if (!staffByRole().length) problems.push([roleInputs[0], 'Put a number next to at least one role.']);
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
        // A problem inside a closed group opens it; nothing typed is lost (a closed group keeps its numbers).
        var inGroup = p[0] && p[0].closest ? p[0].closest('details') : null;
        if (inGroup) inGroup.open = true;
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
