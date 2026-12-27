/**
 * The planner on the homepage and /plan: the sentence's blanks, the curtains,
 * the Call Sheet and everything done on it (edit, share, print, WhatsApp,
 * send). The logic (what goes on the sheet, prices, the link, the enquiry)
 * is pages/js/planner-engine.js; this file only draws it and listens.
 *
 * Needs, in order: /vergo-site-config.js, quote-calc.js, planner-engine.js.
 * Without them, or without JavaScript, the sentence stays a plain form.
 */
(function () {
  'use strict';

  var root = document.querySelector('[data-planner]');
  var cfg = window.VERGO_CONFIG;
  var E = window.VergoPlanner;
  var calc = window.VergoQuoteCalc;
  if (!root || !cfg || !cfg.planner || !E || !calc) return;

  var P = cfg.planner;
  var O = P.options;
  var LIMITS = O.limits;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var isPlanPage = root.hasAttribute('data-plan-page');
  var form = root.querySelector('[data-planner-form]');
  // Today's examples. The page names the occasion (it knows the season); the
  // date is worked out here, so a copy cached over midnight never shows a past one.
  (function () {
    var ex = {};
    for (var k in O.examples) if (Object.prototype.hasOwnProperty.call(O.examples, k)) ex[k] = O.examples[k];
    var event = form && find(O.events, form.getAttribute('data-example-event'));
    if (event) ex.event = event.phrase;
    var now = E.londonToday();
    ex.dateIso = E.exampleDate(now);
    ex.date = E.dateLabel(ex.dateIso, now);
    var options = {};
    for (var o in O) if (Object.prototype.hasOwnProperty.call(O, o)) options[o] = O[o];
    options.examples = ex;
    O = options;
  })();
  var hero = root.querySelector('[data-planner-hero]');
  // The green opening fills the first screen under the header (and the season
  // banner while it shows), so the white only comes in as you scroll
  // (planner.css, --stage-top). Measured again when either changes size.
  function measureTop() {
    var top = Math.max(0, Math.round(root.getBoundingClientRect().top + window.scrollY));
    document.documentElement.style.setProperty('--stage-top', top + 'px');
  }
  measureTop();
  window.addEventListener('resize', measureTop);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(measureTop);
    document.querySelectorAll('.site-header, .season-banner').forEach(function (el) { ro.observe(el); });
  }
  var stage = root.querySelector('[data-sheet]');
  var live = root.querySelector('[data-planner-live]');
  var ticket = root.querySelector('[data-ticket]');
  var bar = document.querySelector('[data-contact-bar]');
  var whatsappBase = (cfg.contact && cfg.contact.whatsappUrl) || '';
  var generalWhatsapp = whatsappBase && whatsappBase + '?text=' + encodeURIComponent("Hi, I'd like to enquire about staff for an event."); // vergo-whatsapp.js

  var state = E.emptyState();
  // Roles whose "Different hours" is open but not yet filled in: kept out of the plan until both times are set.
  var hoursOpen = {};
  var sheetOpen = false;
  var started = false;
  var printedOnce = false;
  var recalcNote = false;
  var sharedCustom = false;
  var sendOpen = false;
  var sending = false;
  var sentTo = null;
  var sendError = '';
  var contact = { name: '', email: '', phone: '', venue: '', dressCode: '', message: '', honeypot: '' };

  /* ------------------------------------------------------------ helpers */

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function find(list, key) { for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i]; return null; }
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function announce(text) {
    if (!live) return;
    live.textContent = '';
    window.setTimeout(function () { live.textContent = text; }, 60);
  }
  function phoneSized() { return window.matchMedia('(max-width: 768px)').matches; }

  /* ---------------------------------------------------------- analytics */

  /** Consent-gated (gtag only exists after consent). Never the fragment, free text or contact details. */
  function track(name, params) {
    if (typeof window.gtag !== 'function') return;
    try {
      var p = { page_location: window.location.origin + window.location.pathname };
      for (var k in params) if (Object.prototype.hasOwnProperty.call(params, k)) p[k] = params[k];
      window.gtag('event', name, p);
    } catch (e) { /* ignore */ }
  }
  function startOnce() {
    if (started) return;
    started = true;
    track('planner_started', {});
  }

  /* -------------------------------------------------------------- draft */

  // Free text stays on this device only, never with contact details.
  var DRAFT = 'vergo-plan-draft';
  function saveDraft() {
    try {
      window.localStorage.setItem(DRAFT, JSON.stringify({
        link: E.encodeState(state),
        text: { eventText: state.eventText, needText: state.needText, idea: state.idea, followUps: state.followUps }
      }));
    } catch (e) { /* storage blocked: the link still holds the plan */ }
  }
  function readDraft() {
    try { return JSON.parse(window.localStorage.getItem(DRAFT) || 'null'); } catch (e) { return null; }
  }
  function clearDraft() {
    try { window.localStorage.removeItem(DRAFT); } catch (e) { /* ignore */ }
  }
  function applyDraftText(draft) {
    if (!draft || !draft.text) return;
    var t = draft.text;
    if (state.event === 'custom') state.eventText = String(t.eventText || '').slice(0, LIMITS.customEvent);
    if (state.need === 'custom') state.needText = String(t.needText || '').slice(0, LIMITS.customNeed);
    state.idea = String(t.idea || '').slice(0, LIMITS.idea);
    var f = t.followUps || {};
    state.followUps = { when: String(f.when || '').slice(0, 120), people: String(f.people || '').slice(0, 120), budget: String(f.budget || ''), where: String(f.where || '').slice(0, 120) };
  }

  /* ---------------------------------------------------------- the link */

  function fragment() { return E.encodeState(state); }
  function planUrl() { return window.location.origin + '/plan#' + fragment(); }
  function syncUrl() {
    if (!sheetOpen) return;
    try { history.replaceState({ plan: true }, '', '/plan#' + fragment()); } catch (e) { /* ignore */ }
  }
  /** "VG-4K7Q": a short reference from the link, the same for the same plan. */
  function reference() {
    var s = fragment();
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 'VG-' + h.toString(36).toUpperCase().slice(-4).padStart(4, '0');
  }

  /* ------------------------------------------------------- the sentence */

  var BLANKS = ['event', 'guests', 'date', 'city', 'need'];
  var blanks = {};

  function blankText(name) {
    var ex = O.examples;
    if (name === 'event') {
      if (state.event === 'custom') return { text: state.eventText || 'something different', set: true };
      var e = find(O.events, state.event);
      return e ? { text: e.phrase, set: true } : { text: ex.event, set: false };
    }
    if (name === 'guests') {
      if (state.guests && state.guests.exact) return { text: String(state.guests.exact), set: true };
      var g = state.guests && find(O.guests, state.guests.band);
      return g ? { text: g.phrase, set: true } : { text: ex.guests, set: false };
    }
    if (name === 'date') {
      if (state.date === 'tbc') return { text: 'a date still to fix', set: true };
      if (state.date) return { text: E.dateLabel(state.date, today()), set: true };
      return { text: ex.date, set: false };
    }
    if (name === 'city') {
      var c = find(O.cities, state.city);
      return c ? { text: c.phrase, set: true } : { text: ex.city, set: false };
    }
    if (state.need === 'custom') return { text: state.needText || 'something different', set: true };
    var n = find(O.needs, state.need);
    if (!n) return { text: ex.need, set: false };
    // Only counts they set: a need's own 1 reads as "bar staff", as the sheet may suggest another number.
    var counted = state.roles.filter(function (r) { return r.count > 0 && !r.auto; });
    if (counted.length && n.key !== 'right_team') {
      return { text: counted.map(function (r) { var role = find(P.roles, r.key); return r.count + ' ' + (r.count === 1 ? role.one : role.label.toLowerCase()); }).join(', '), set: true };
    }
    return { text: n.phrase, set: true };
  }

  var BLANK_NAMES = { event: 'What you\'re planning', guests: 'How many guests', date: 'The date', city: 'Where', need: 'Who you need' };

  function setupBlanks() {
    form.classList.add('is-enhanced');
    BLANKS.forEach(function (name) {
      var wrap = $('[data-blank="' + name + '"]', form);
      if (!wrap) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'blank-btn';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('data-blank-btn', name);
      // The example drawn before this ran (planner.eta, .blank-ph) gives way to the
      // real button in its exact place: appended after the whitespace that follows
      // it, the line would break in a different spot and count as a layout shift.
      var ph = wrap.querySelector('.blank-ph');
      if (ph) wrap.replaceChild(btn, ph);
      else wrap.appendChild(btn);
      blanks[name] = { wrap: wrap, btn: btn };
      btn.addEventListener('click', function () { openPop(name); });
      btn.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); openPop(name); }
      });
    });
    refreshBlanks();
  }

  function refreshBlanks() {
    BLANKS.forEach(function (name) {
      var b = blanks[name];
      if (!b) return;
      var t = blankText(name);
      b.btn.textContent = t.text;
      b.btn.classList.toggle('is-set', t.set);
      b.btn.setAttribute('aria-label', BLANK_NAMES[name] + ': ' + (t.set ? t.text : 'not chosen yet, for example ' + t.text));
    });
    refreshTicket();
  }

  function refreshTicket() {
    if (!ticket) return;
    ticket.hidden = false;
    var sheet = E.buildSheet(state, cfg, calc, today());
    var lines = sheet.summary.map(function (s) { return '<li><span>' + esc(s.label) + '</span> ' + esc(s.value) + '</li>'; });
    if (!lines.length) lines = ['<li class="is-empty">Fill in the sentence.</li>', '<li class="is-empty">We\'ll draw up the plan.</li>'];
    $('[data-ticket-lines]', ticket).innerHTML = lines.join('');
    var call = $('[data-ticket-call]', ticket);
    call.textContent = state.start || '--:--';
    call.classList.toggle('is-empty', !state.start);
  }

  /* ---------------------------------------------------- the blank popover */

  var pop = null;
  var popBackdrop = null;
  var popFor = null;

  function makePop() {
    pop = document.createElement('div');
    pop.className = 'blank-pop';
    pop.setAttribute('role', 'dialog');
    pop.hidden = true;
    popBackdrop = document.createElement('div');
    popBackdrop.className = 'blank-pop-backdrop';
    popBackdrop.hidden = true;
    popBackdrop.addEventListener('click', function () { closePop(true); });
    document.body.appendChild(popBackdrop);
    document.body.appendChild(pop);
    pop.addEventListener('keydown', onPopKey);
    document.addEventListener('mousedown', function (e) {
      if (!popFor || pop.contains(e.target) || (blanks[popFor] && blanks[popFor].btn.contains(e.target))) return;
      closePop(false);
    });
  }

  function optionButton(value, label, pressed, extra) {
    return '<button type="button" class="pop-option' + (pressed ? ' is-on' : '') + '" data-value="' + esc(value) + '" aria-pressed="' + (pressed ? 'true' : 'false') + '"' + (extra || '') + '>' + esc(label) + '</button>';
  }

  /**
   * A count with − and +. The buttons carry the count they start from, and a focus key so a redraw keeps focus.
   * `text` is what to show instead of the count: a suggested range ("21–42"), stepped from its lower end.
   */
  function stepperHtml(key, count, label, min, text) {
    var k = esc(key);
    var base = ' data-role="' + k + '" data-count="' + count + '"';
    return '<div class="stepper" role="group" aria-label="' + esc(label) + '">' +
      '<button type="button" class="step-btn" data-step="-1" data-fk="st-' + k + '-down"' + base + ' aria-label="One fewer: ' + esc(label.toLowerCase()) + '"' + (count <= (min || 0) ? ' disabled' : '') + '>−</button>' +
      '<output class="step-count">' + esc(text || count) + '</output>' +
      '<button type="button" class="step-btn" data-step="1" data-fk="st-' + k + '-up"' + base + ' aria-label="One more: ' + esc(label.toLowerCase()) + '"' + (count >= LIMITS.roleCountMax ? ' disabled' : '') + '>+</button>' +
      '</div>';
  }

  function popContent(name) {
    var h = '<p class="pop-title" id="pop-title">' + esc(BLANK_NAMES[name]) + '</p>';
    if (name === 'event') {
      h += '<div class="pop-options">' + O.events.map(function (e) { return optionButton(e.key, e.label, state.event === e.key); }).join('') +
        optionButton('custom', 'Something different…', state.event === 'custom') + '</div>';
      h += '<div class="pop-more" data-more="custom"' + (state.event === 'custom' ? '' : ' hidden') + '>' +
        '<label class="pop-label" for="pop-event-text">In a few words</label>' +
        '<input id="pop-event-text" class="pop-input" type="text" maxlength="' + LIMITS.customEvent + '" value="' + esc(state.eventText) + '" placeholder="A murder-mystery dinner">' +
        '<button type="button" class="btn btn-primary pop-done" data-done>Done</button></div>';
    } else if (name === 'guests') {
      // The exact number first: it gives the closest team and price. Ranges below it.
      h += '<div class="pop-more pop-exact" data-more="exact">' +
        '<label class="pop-label" for="pop-guests-n">Know the number? Type it</label>' +
        '<input id="pop-guests-n" class="pop-input" type="number" inputmode="numeric" min="1" max="' + LIMITS.exactGuestsMax + '" value="' + (state.guests && state.guests.exact ? state.guests.exact : '') + '" placeholder="e.g. 140">' +
        '<button type="button" class="btn btn-primary pop-done" data-done>Done</button></div>';
      h += '<p class="pop-label pop-or" id="pop-guests-or">Or pick a range</p><div class="pop-options" role="group" aria-labelledby="pop-guests-or">' + O.guests.filter(function (g) { return !g.retired || (state.guests && state.guests.band === g.key); }).map(function (g) { return optionButton(g.key, g.label, state.guests && state.guests.band === g.key); }).join('') + '</div>';
    } else if (name === 'date') {
      h += '<div class="pop-more">' +
        '<label class="pop-label" for="pop-date">Pick the day</label>' +
        '<input id="pop-date" class="pop-input" type="date" min="' + today() + '" value="' + (state.date && state.date !== 'tbc' ? state.date : '') + '">' +
        '<button type="button" class="btn btn-primary pop-done" data-done>Done</button></div>' +
        '<div class="pop-options">' + optionButton('tbc', 'Not fixed yet', state.date === 'tbc') + '</div>';
    } else if (name === 'city') {
      h += '<div class="pop-options">' + O.cities.map(function (c) { return optionButton(c.key, c.label, state.city === c.key); }).join('') + '</div>';
      h += '<p class="pop-note">We staff London and Birmingham. Somewhere else? Choose it and we\'ll check.</p>';
    } else {
      h += '<div class="pop-options">' + O.needs.map(function (n) { return optionButton(n.key, n.label, state.need === n.key); }).join('') +
        optionButton('custom', 'Something different…', state.need === 'custom') + '</div>';
      var group = find(O.needs, state.need);
      if (group && group.roles.length) {
        // As the sheet will have them: their own counts, and ours where the guest numbers give one.
        var onSheet = E.teamFor(state, cfg);
        h += '<div class="pop-more pop-roles"><p class="pop-label">How many? Set them now, or on your call sheet.</p>' +
          group.roles.map(function (key) {
            var role = find(P.roles, key);
            var r = find(onSheet, key);
            return '<div class="pop-role"><span>' + esc(role.label) + '</span>' + stepperHtml(key, r ? r.count : 0, role.label, 0, r ? E.countText(r) : '') + '</div>';
          }).join('') +
          '<button type="button" class="btn btn-primary pop-done" data-done>Done</button></div>';
      }
      h += '<div class="pop-more" data-more="custom"' + (state.need === 'custom' ? '' : ' hidden') + '>' +
        '<label class="pop-label" for="pop-need-text">Tell us in your words</label>' +
        '<textarea id="pop-need-text" class="pop-input" rows="3" maxlength="' + LIMITS.customNeed + '" placeholder="Two cocktail bartenders and someone to run the cloakroom">' + esc(state.needText) + '</textarea>' +
        '<button type="button" class="btn btn-primary pop-done" data-done>Done</button></div>';
    }
    h += '<button type="button" class="pop-close" data-close aria-label="Close">×</button>';
    return h;
  }

  function placePop(name) {
    var btn = blanks[name].btn;
    if (phoneSized()) {
      pop.classList.add('is-sheet');
      pop.style.left = '';
      pop.style.top = '';
      popBackdrop.hidden = false;
      return;
    }
    pop.classList.remove('is-sheet');
    popBackdrop.hidden = true;
    var r = btn.getBoundingClientRect();
    var width = Math.min(380, window.innerWidth - 32);
    var left = Math.max(16, Math.min(r.left + window.scrollX, window.scrollX + window.innerWidth - width - 16));
    pop.style.width = width + 'px';
    pop.style.left = left + 'px';
    pop.style.top = (r.bottom + window.scrollY + 10) + 'px';
  }

  function openPop(name, keepFocusOn) {
    if (!pop) makePop();
    if (popFor && popFor !== name) closePop(false);
    startOnce();
    popFor = name;
    pop.innerHTML = popContent(name);
    pop.setAttribute('aria-labelledby', 'pop-title');
    pop.setAttribute('aria-modal', phoneSized() ? 'true' : 'false');
    pop.hidden = false;
    placePop(name);
    blanks[name].btn.setAttribute('aria-expanded', 'true');
    if (!reduced) {
      pop.animate(phoneSized()
        ? [{ transform: 'translateY(24px)', opacity: 0 }, { transform: 'none', opacity: 1 }]
        : [{ transform: 'translateY(-6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 150, easing: 'ease-out' });
    }
    var target = keepFocusOn ? $(keepFocusOn, pop) : null;
    target = target || $('.pop-option.is-on', pop) || $('.pop-option', pop) || $('.pop-input', pop);
    if (target) target.focus();
    wirePop(name);
  }

  function closePop(returnFocus) {
    if (!popFor || !pop) return;
    var name = popFor;
    popFor = null;
    pop.hidden = true;
    popBackdrop.hidden = true;
    blanks[name].btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) blanks[name].btn.focus();
  }

  function nextBlank(name) {
    var i = BLANKS.indexOf(name);
    return BLANKS[i + 1] || null;
  }

  function changed(name) {
    track('planner_blank_changed', { blank: name });
    refreshBlanks();
    saveDraft();
    if (sheetOpen) renderSheet();
  }

  function finishBlank(name) {
    closePop(false);
    var next = nextBlank(name);
    // Move on to the next empty blank, or to See my plan.
    var target = next && !blankText(next).set ? blanks[next].btn : $('[data-planner-go]', form);
    if (target) target.focus();
  }

  function wirePop(name) {
    $$('.pop-option', pop).forEach(function (b) {
      b.addEventListener('click', function () { choose(name, b.getAttribute('data-value')); });
    });
    var done = $$('[data-done]', pop);
    done.forEach(function (d) { d.addEventListener('click', function () { commitMore(name); }); });
    var close = $('[data-close]', pop);
    if (close) close.addEventListener('click', function () { closePop(true); });
    $$('.pop-input', pop).forEach(function (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && input.tagName !== 'TEXTAREA') { e.preventDefault(); commitMore(name); }
      });
    });
    $$('.step-btn', pop).forEach(function (b) {
      b.addEventListener('click', function () {
        stepRole(b.getAttribute('data-role'), Number(b.getAttribute('data-step')), b.getAttribute('data-count'));
        refreshBlanks();
        saveDraft();
        openPop(name, '[data-fk="' + b.getAttribute('data-fk') + '"]');
      });
    });
  }

  function choose(name, value) {
    if (name === 'event') {
      if (value === 'custom') { state.event = 'custom'; showMore('custom', '#pop-event-text'); refreshBlanks(); return; }
      state.event = value; state.eventText = '';
    } else if (name === 'guests') {
      if (value === 'exact') { showMore('exact', '#pop-guests-n'); return; }
      state.guests = { band: value };
    } else if (name === 'date') {
      state.date = 'tbc';
    } else if (name === 'city') {
      state.city = value;
    } else if (name === 'need') {
      if (value === 'custom') { E.chooseNeed(state, 'custom', cfg); showMore('custom', '#pop-need-text'); refreshBlanks(); return; }
      // Bar staff, waiting or kitchen puts that role on as 1; the rest keep their counts (planner-engine.js).
      E.chooseNeed(state, value, cfg);
      var group = find(O.needs, value);
      if (group && group.roles.length) { changed(name); openPop('need', '.pop-roles .step-btn[data-step="1"]'); return; }
    }
    changed(name);
    finishBlank(name);
  }

  function showMore(which, focusSel) {
    $$('.pop-option', pop).forEach(function (b) {
      var on = b.getAttribute('data-value') === which;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var more = $('[data-more="' + which + '"]', pop);
    if (more) { more.hidden = false; var f = $(focusSel, pop); if (f) f.focus(); }
  }

  function commitMore(name) {
    if (name === 'event') {
      var t = $('#pop-event-text', pop);
      if (t) { state.event = 'custom'; state.eventText = t.value.trim().slice(0, LIMITS.customEvent); }
    } else if (name === 'guests') {
      var n = Number(($('#pop-guests-n', pop) || {}).value);
      if (!Number.isInteger(n) || n < 1 || n > LIMITS.exactGuestsMax) {
        var input = $('#pop-guests-n', pop);
        if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
        return;
      }
      state.guests = { exact: n };
    } else if (name === 'date') {
      var d = ($('#pop-date', pop) || {}).value;
      if (!d) { var di = $('#pop-date', pop); if (di) di.focus(); return; }
      state.date = d;
    } else if (name === 'need') {
      var nt = $('#pop-need-text', pop);
      if (nt && state.need === 'custom') state.needText = nt.value.trim().slice(0, LIMITS.customNeed);
    }
    changed(name);
    finishBlank(name);
  }

  function onPopKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closePop(true); return; }
    var opts = $$('.pop-option', pop);
    var i = opts.indexOf(document.activeElement);
    if (i === -1) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
    if (e.key === 'Home') { e.preventDefault(); opts[0].focus(); }
    if (e.key === 'End') { e.preventDefault(); opts[opts.length - 1].focus(); }
  }

  /* --------------------------------------------------------- the roles */

  /** base: the count the visitor saw, for a suggestion that isn't in state.roles yet. */
  function stepRole(key, delta, base) {
    var r = find(state.roles, key);
    if (!r) {
      var from = Number(base) || 0;
      if (from + delta < 0) return;
      r = { key: key, count: from, source: 'you_asked' };
      state.roles.push(r);
      state.dismissed = state.dismissed.filter(function (k) { return k !== key; });
    }
    // A need's own 1 may be showing as a suggested number: step from what they saw.
    if (r.auto) { r.count = Number(base) || r.count; r.auto = false; }
    r.count = Math.max(0, Math.min(LIMITS.roleCountMax, r.count + delta));
    r.source = 'you_asked'; // anything the visitor touches is theirs
    if (r.count === 0) removeRole(key);
  }

  function removeRole(key) {
    state.roles = state.roles.filter(function (x) { return x.key !== key; });
    delete state.hours[key];
    delete hoursOpen[key];
    // Whoever put it there, it stays off: we don't suggest it again.
    if (state.dismissed.indexOf(key) === -1) state.dismissed.push(key);
  }

  /* ---------------------------------------------------------- the sheet */

  var TYPE_LABEL = { provided: 'We provide', on_request: 'On request', assessment: 'Needs assessment', not_provided: 'Not provided', to_confirm: 'Still open' };
  var SOURCE_LABEL = { you_asked: 'You asked', we_suggest: 'We suggest', vergo_to_confirm: 'VERGO to confirm' };

  var TEAM_NEEDS = {
    guests: 'Add your guest numbers and we\'ll suggest a team and a price.',
    roles: 'Add the roles you want below.',
    vergo: 'We plan this one with you. We\'ll recommend a team once we\'ve seen your brief.'
  };

  function tags(type, source) {
    return '<span class="cs-tags"><span class="cs-tag cs-tag--' + type + '">' + TYPE_LABEL[type] + '</span><span class="cs-tag cs-tag--src cs-tag--' + source + '">' + SOURCE_LABEL[source] + '</span></span>';
  }

  function rowPrice(t, sheet) {
    if (sheet.kind === 'custom') return '<span class="cs-price cs-price--quiet">We\'ll come back with a price</span>';
    if (t.pricing === 'by_vergo') return '<span class="cs-price cs-price--quiet">Priced by VERGO</span>';
    if (t.pricing === 'assessment') return '<span class="cs-price cs-price--quiet">We\'ll look at this with you</span>';
    if (t.amount != null) return '<span class="cs-price">' + esc(E.moneyRange(t.amount, t.amountMax)) + '</span>';
    return '<span class="cs-price cs-price--quiet">' + (sheet.times.set ? '' : 'Add times to price') + '</span>';
  }

  function timeSelect(id, value, label, attrs) {
    // Quarter hours: easier with one thumb than a native time picker, and every value is valid.
    var opts = ['<option value="">--:--</option>'];
    for (var m = 0; m < 1440; m += 15) {
      var v = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      opts.push('<option value="' + v + '"' + (v === value ? ' selected' : '') + '>' + v + '</option>');
    }
    return '<label class="sr-only" for="' + id + '">' + label + '</label><select class="cs-time' + (value ? '' : ' is-empty') + '" id="' + id + '" data-fk="' + id + '"' + (attrs || '') + '>' + opts.join('') + '</select>';
  }

  /** A role's own hours: a link to open them, then its call and finish. */
  function hoursHtml(t, sheet) {
    if (sheet.kind === 'custom') return '';
    var own = state.hours[t.key] || {};
    var open = hoursOpen[t.key] || own.start || own.end;
    var label = t.label.toLowerCase();
    var h = '<div class="cs-row-hours">';
    if (open) {
      h += '<span class="cs-label" id="hl-' + t.key + '">Hours for ' + esc(label) + '</span>' +
        timeSelect('cs-h-' + t.key + '-s', own.start, 'Call time for ' + label, ' data-hours-key="' + t.key + '" data-hours-field="start"') +
        '<span class="cs-arrow" aria-hidden="true">→</span>' +
        timeSelect('cs-h-' + t.key + '-e', own.end, 'Finish time for ' + label, ' data-hours-key="' + t.key + '" data-hours-field="end"');
    }
    h += '<button type="button" class="cs-remove cs-hours-toggle" data-hours-toggle="' + t.key + '" data-fk="ht-' + t.key + '" aria-expanded="' + Boolean(open) + '">' +
      (open ? 'Same hours as the team' : 'Different hours') + '<span class="sr-only"> for ' + esc(label) + '</span></button></div>';
    return h;
  }

  function renderSheet() {
    var sheet = E.buildSheet(state, cfg, calc, today());
    var focusKey = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-fk');
    var custom = sheet.kind === 'custom';
    var i = 0;
    function row(cls, inner) { i++; return '<div class="' + cls + '" style="--i:' + i + '">' + inner + '</div>'; }

    var h = '<article class="sheet' + (custom ? ' sheet--custom' : '') + (sentTo ? ' is-sent' : '') + (!printedOnce && !reduced ? ' is-printing' : '') + '" aria-labelledby="sheet-title">';
    h += '<div class="shell sheet-shell">';

    // Head
    h += row('sheet-head',
      '<div class="sheet-head-top"><p class="cs-label">VERGO · Call sheet</p><p class="cs-label sheet-ref">' + reference() + '</p></div>' +
      '<h2 id="sheet-title" class="sheet-title" tabindex="-1">Your <em>call sheet</em></h2>' +
      (sheet.headline ? '<p class="sheet-strip">' + esc(sheet.headline) + '</p>' : '') +
      (custom ? '<p class="sheet-custom-badge">Custom: we\'ll shape this with you.</p>' : '') +
      (recalcNote && !custom ? '<p class="sheet-note">Prices recalculated at today\'s rates and may have changed.</p>' : '') +
      (sharedCustom ? '<p class="sheet-note">Custom brief: the details stay private and aren\'t in this link.</p>' : '') +
      '<div class="sheet-head-actions"><button type="button" class="btn btn-ghost" data-edit data-fk="edit">← Edit request</button></div>');

    if (sentTo) {
      h += row('sheet-sent', '<p class="sent-stamp" aria-hidden="true">Sent</p><p class="sent-thanks">Request received. Thanks, ' + esc(sentTo) + '.</p>' +
        '<p class="sent-when">We\'ll check availability and confirm the price in writing. ' + esc(cfg.terms && cfg.terms.replyTime ? 'We\'ll reply ' + cfg.terms.replyTime + '.' : 'We\'ll be in touch soon.') + '</p>');
    }

    // Summary: what they told us, first and biggest.
    if (sheet.summary.length) {
      h += row('sheet-summary', '<dl class="sum-grid">' + sheet.summary.map(function (s) {
        return '<div class="sum-item sum-item--' + s.key + (s.big ? ' is-big' : '') + '"><dt class="cs-label">' + esc(s.label) + '</dt><dd>' + esc(s.value) + '</dd></div>';
      }).join('') + '</dl>');
    } else {
      h += row('sheet-summary sheet-summary--empty', '<p class="sum-empty">A blank sheet is a fine place to start. Fill in what you know and we\'ll do the rest.</p>' +
        '<button type="button" class="btn btn-secondary" data-edit>Fill in the sentence</button>');
    }

    // Times and the rule.
    h += row('sheet-times',
      '<div class="cs-call"><span class="cs-label">Call</span>' + timeSelect('cs-start', state.start, 'Call time') + '</div>' +
      '<span class="cs-arrow" aria-hidden="true">→</span>' +
      '<div class="cs-call"><span class="cs-label">Finish</span>' + timeSelect('cs-end', state.end, 'Finish time') + '</div>' +
      (sheet.times.endsNextDay ? '<p class="cs-nextday">Finishes the next day</p>' : '') +
      '<div class="cs-rule" aria-hidden="true"></div>');

    // The team.
    var team = '<h3 class="cs-section-title">The team</h3>';
    // How the food is served sizes the waiting staff: asked only when it changes the team.
    if (sheet.style) {
      team += '<div class="cs-style"><p class="cs-label" id="cs-style-label">How is the food served?</p><div class="cs-level" role="group" aria-labelledby="cs-style-label">' +
        O.styles.map(function (s) { return '<button type="button" class="cs-level-btn" data-style="' + s.key + '" data-fk="sty-' + s.key + '" aria-pressed="' + (sheet.style.value === s.key) + '">' + esc(s.label) + '</button>'; }).join('') +
        '</div></div>';
    }
    team += '<ul class="cs-team">';
    sheet.team.forEach(function (t) {
      var count = E.countText(t);
      var isRange = t.max !== t.count;
      team += '<li class="cs-row"><span class="cs-count' + (isRange ? ' cs-count--range' : '') + '">' + esc(count) + '</span><span class="cs-role">' + esc(t.label) + tags(t.type, t.source) + '</span>' +
        '<span class="cs-controls">' + stepperHtml(t.key, t.count, t.label, 1, count) +
        '<button type="button" class="cs-remove" data-remove="' + esc(t.key) + '" data-fk="rm-' + esc(t.key) + '" aria-label="Remove ' + esc(t.label.toLowerCase()) + '">Remove</button></span>' +
        rowPrice(t, sheet) + hoursHtml(t, sheet) + '</li>';
    });
    sheet.pending.forEach(function (t) {
      team += '<li class="cs-row cs-row--pending"><span class="cs-count cs-count--q" aria-hidden="true">?</span><span class="cs-role">' + esc(t.label) + tags(t.type, 'vergo_to_confirm') + '</span>' +
        '<span class="cs-controls">' + stepperHtml(t.key, 0, t.label) + '</span>' +
        '<span class="cs-price cs-price--quiet">How many?</span></li>';
    });
    if (sheet.teamToConfirm) {
      team += '<li class="cs-row cs-row--confirm"><span class="cs-count cs-count--q" aria-hidden="true">?</span><span class="cs-role">Team size' + tags('to_confirm', 'vergo_to_confirm') +
        '<span class="cs-row-note">' + TEAM_NEEDS[sheet.teamNeeds] + '</span></span></li>';
    }
    team += '</ul>';
    var onSheet = sheet.team.map(function (t) { return t.key; }).concat(sheet.pending.map(function (t) { return t.key; }));
    var addable = P.roles.filter(function (r) { return onSheet.indexOf(r.key) === -1; });
    if (addable.length) {
      team += '<div class="cs-add"><label class="cs-label" for="cs-add-role">Add a role</label><select id="cs-add-role" data-fk="add-role"><option value="">Choose…</option>' +
        addable.map(function (r) { return '<option value="' + r.key + '">' + esc(r.label) + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-add data-fk="add">Add</button></div>';
    }
    h += row('sheet-team', team);

    // The figure, third: after what they told us and the team, before what is still open.
    var est = '';
    if (sheet.premiumEnabled && !custom && !sheet.levelFixed) {
      est += '<div class="cs-level" role="group" aria-label="Service level">' +
        '<button type="button" class="cs-level-btn" data-level="standard" data-fk="lv-s" aria-pressed="' + (sheet.level === 'standard') + '">Standard</button>' +
        '<button type="button" class="cs-level-btn" data-level="premium" data-fk="lv-p" aria-pressed="' + (sheet.level === 'premium') + '">Premium</button></div>';
    }
    var e = sheet.estimate;
    // The deposit, by the figure: deposit and balance on a complete total, otherwise a line saying when.
    function depositHtml(d) {
      if (!d) return '';
      if (d.full) {
        return '<dl class="cs-deposit"><div><dt>' + esc(d.text) + '</dt><dd>' + (d.deferred ? '' : esc(E.money(d.total))) + '</dd></div></dl>' +
          '<p class="cs-covers">' + esc(d.note) + '</p>';
      }
      if (d.deferred) return '<p class="cs-covers cs-deposit-later">' + esc(d.text) + '</p>';
      return '<dl class="cs-deposit">' +
        '<div><dt>Estimated total</dt><dd>' + esc(E.money(d.total)) + '</dd></div>' +
        '<div><dt>' + esc(d.pct + '% deposit') + '</dt><dd>' + esc(E.money(d.deposit)) + '</dd></div>' +
        '<div><dt>' + esc(d.due) + '</dt><dd>' + esc(E.money(d.balance)) + '</dd></div>' +
        '</dl><p class="cs-covers">' + esc(d.note) + '</p>';
    }
    if (e && e.state === 'priced') {
      est += '<p class="cs-label">' + esc(e.label) + '</p><p class="cs-figure">' + esc(e.text) + '</p>' +
        '<p class="cs-covers">' + esc(e.covers) + (e.excludes ? ' ' + esc(e.excludes) : '') + '</p>' +
        (e.discount ? '<p class="cs-covers cs-discount">' + esc(e.discount.text) + '</p>' : '') +
        depositHtml(e.deposit) +
        e.notes.map(function (n) { return '<p class="cs-covers">' + esc(n) + '</p>'; }).join('') +
        '<p class="cs-confirmed">We\'ll confirm this in writing.</p>';
    } else if (e && e.state === 'custom') {
      est += '<p class="cs-figure cs-figure--words">We\'ll come back with ideas and a price.</p>';
    } else if (e && e.state === 'needs_times') {
      est += '<p class="cs-figure cs-figure--words">Add times to see an estimate.</p><p class="cs-covers">Set the call and finish above.</p>';
    } else if (e && e.state === 'needs_guests') {
      est += '<p class="cs-figure cs-figure--words">Add guest numbers to see an estimate.</p><p class="cs-covers">A rough number is fine. Use Edit request above.</p>';
    } else if (e && e.state === 'needs_counts') {
      est += '<p class="cs-figure cs-figure--words">Set the numbers to see an estimate.</p>';
    } else {
      est += '<p class="cs-figure cs-figure--words">We\'ll price it with you.</p><p class="cs-covers">Add the roles and times you know, and the estimate appears here.</p>';
    }
    if (!cfg.rates.vatRegistered) est += '<p class="cs-quiet">No VAT charged.</p>';
    h += row('sheet-estimate', est);

    // Everything else, each with its type.
    var rest = '<dl class="cs-details">';
    rest += '<div class="cs-detail"><dt>Setup and breakdown' + tags(sheet.setup.type, sheet.setup.source) + '</dt><dd>' + esc(sheet.setup.text) + '</dd></div>';
    if (sheet.extras.length) {
      rest += '<div class="cs-detail"><dt>On request</dt><dd class="cs-extras">' + sheet.extras.map(function (x) {
        return '<label class="cs-check"><input type="checkbox" data-extra="' + esc(x.key) + '" data-fk="ex-' + esc(x.key) + '"' + (x.chosen ? ' checked' : '') + '> ' + esc(x.label) + ' <span class="cs-quiet">' + esc(x.note) + '</span></label>';
      }).join('') + '</dd></div>';
    }
    if (sheet.assessment.length) {
      rest += '<div class="cs-detail"><dt>Needs assessment' + tags('assessment', 'vergo_to_confirm') + '</dt><dd>' + esc(sheet.assessment.join(', ')) + '. We\'ll look at this with you.</dd></div>';
    }
    rest += '<div class="cs-detail"><dt>Not provided' + tags('not_provided', 'vergo_to_confirm').replace(/<span class="cs-tag cs-tag--src[^<]*<\/span>/, '') + '</dt><dd>' + esc(sheet.notProvided.join(' · ')) + '. Tell us if you need help with these.</dd></div>';
    rest += '</dl>';
    h += row('sheet-details', rest);

    // Their idea, in their words. Custom briefs lead with it.
    var idea = '<h3 class="cs-section-title">' + (custom ? 'Your brief, in your words' : 'Anything else?') + '</h3>';
    if (custom && (state.eventText || state.needText)) {
      idea += '<blockquote class="cs-idea-quote">' + esc([state.eventText, state.needText].filter(Boolean).join('. ')) + '</blockquote>';
    }
    idea += '<label class="sr-only" for="cs-idea">Your idea</label><textarea id="cs-idea" class="cs-idea" data-fk="idea" rows="3" maxlength="' + LIMITS.idea + '" placeholder="' + (custom ? 'The idea, the mood, anything we should know' : 'Your idea, the venue\'s quirks, the dress code') + '">' + esc(state.idea) + '</textarea>';
    if (custom) {
      var f = state.followUps;
      idea += '<div class="cs-follow"><p class="cs-label">Three quick questions, all optional</p>' +
        (state.city === 'elsewhere' ? '<label>Where is it?<input type="text" maxlength="120" data-follow="where" data-fk="fw-where" value="' + esc(f.where) + '"></label>' : '') +
        '<label>When, roughly?<input type="text" maxlength="120" data-follow="when" data-fk="fw-when" value="' + esc(f.when) + '"></label>' +
        '<label>Roughly how many people?<input type="text" maxlength="120" data-follow="people" data-fk="fw-people" value="' + esc(f.people) + '"></label>' +
        '<label>Is there a budget in mind?<select data-follow="budget" data-fk="fw-budget"><option value="">Choose…</option>' +
        E.BUDGETS.map(function (b) { return '<option value="' + b.key + '"' + (f.budget === b.key ? ' selected' : '') + '>' + esc(b.label) + '</option>'; }).join('') +
        '</select></label></div>';
    }
    h += row('sheet-idea', idea);

    // Still to confirm: one compact group, last before sending.
    if (sheet.toConfirm.length) {
      h += row('sheet-confirm', '<p class="cs-label">Still to confirm</p><ul class="cs-chips">' + sheet.toConfirm.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>');
    }


    // A big booking's own payment and cancellation terms, once the estimate reaches them (when they're on).
    var lb = cfg.terms && cfg.terms.largeBookings;
    var big = lb && e && e.state === 'priced' && (e.amountMax || e.amount) >= lb.fromGBP;
    h += row('sheet-disclaimer', '<p>This is a plan, not a booking. Send it and we\'ll confirm availability and a final price in writing.</p>' +
      (cfg.terms && cfg.terms.paymentTerms ? '<p>Payment: ' + esc(lowerFirst(cfg.terms.paymentTerms)) + '</p>' : '') +
      (cfg.terms && cfg.terms.cancellation ? '<p>Cancellation: ' + esc(lowerFirst(cfg.terms.cancellation)) + '</p>' : '') +
      (cfg.terms && cfg.terms.travel ? '<p>Travel: ' + esc(cfg.terms.travel) + '</p>' : '') +
      (big ? '<p>' + esc(cfg.terms.largeBookings.payment) + ' ' + esc(cfg.terms.largeBookings.cancellation) + '</p>' : ''));

    // Actions.
    h += row('sheet-actions',
      (sentTo ? '' : '<button type="button" class="btn btn-primary btn-xl" data-send-open data-fk="send-open">Send to VERGO</button>') +
      '<a class="btn btn-secondary" data-wa data-fk="wa" target="_blank" rel="noopener" href="#">Continue on WhatsApp</a>' +
      '<button type="button" class="btn btn-ghost" data-copy data-fk="copy">Copy link</button>' +
      (navigator.share ? '<button type="button" class="btn btn-ghost" data-share data-fk="share">Share</button>' : '') +
      '<button type="button" class="btn btn-ghost" data-print data-fk="print">Print / save as PDF</button>' +
      '<button type="button" class="btn btn-ghost btn-quiet" data-reset data-fk="reset">Start again</button>' +
      '<p class="cs-copied" data-copied role="status" aria-live="polite"></p>');

    if (sendOpen && !sentTo) h += row('sheet-send', sendFormHtml());

    h += '</div></article>';
    stage.innerHTML = h;
    printedOnce = true;
    wireSheet(sheet);
    linkWhatsapp(sheet);
    if (focusKey) { var back = $('[data-fk="' + focusKey + '"]', stage); if (back) back.focus(); }
    syncUrl();
    saveDraft();
    updateBar();
  }

  function lowerFirst(text) { return text.charAt(0).toLowerCase() + text.slice(1); }

  /** "Continue on WhatsApp" and the phone bar's WhatsApp button open the same message: this plan and its link. */
  function linkWhatsapp(sheet) {
    if (!whatsappBase) return;
    var href = whatsappBase + '?text=' + encodeURIComponent(E.whatsappText(state, sheet, planUrl()));
    [$('[data-wa]', stage), bar && $('[data-bar-wa]', bar)].forEach(function (a) { if (a) a.href = href; });
  }

  function sendFormHtml() {
    var c = contact;
    return '<form class="cs-send" data-send-form novalidate>' +
      '<h3 class="cs-section-title">Send your plan to VERGO</h3>' +
      '<p class="cs-quiet">' + esc(cfg.terms && cfg.terms.replyTime ? 'We\'ll reply ' + cfg.terms.replyTime + ', with availability and a final price.' : 'We reply with availability and a final price.') + ' Email or phone, whichever suits you.</p>' +
      '<div class="hp-field" aria-hidden="true"><label for="cs-website">Website</label><input id="cs-website" name="website" tabindex="-1" autocomplete="off"></div>' +
      '<div class="cs-send-grid">' +
      '<label>Your name<input name="name" autocomplete="name" maxlength="100" required value="' + esc(c.name) + '"></label>' +
      '<label>Email<input name="email" type="email" autocomplete="email" maxlength="255" value="' + esc(c.email) + '"></label>' +
      '<label>Phone<input name="phone" type="tel" autocomplete="tel" maxlength="20" value="' + esc(c.phone) + '"></label>' +
      '<label>Venue <span class="cs-quiet">(optional)</span><input name="venue" maxlength="200" value="' + esc(c.venue) + '"></label>' +
      '<label>Dress code <span class="cs-quiet">(optional)</span><input name="dressCode" maxlength="200" value="' + esc(c.dressCode) + '"></label>' +
      '<label class="cs-send-wide">Message <span class="cs-quiet">(optional)</span><textarea name="message" rows="3" maxlength="800">' + esc(c.message) + '</textarea></label>' +
      '</div>' +
      '<p class="cs-quiet">We use these details to reply about this event. See our <a href="/privacy">privacy policy</a>.</p>' +
      '<p class="cs-send-error" data-send-error role="alert"' + (sendError ? '' : ' hidden') + '>' + esc(sendError) + '</p>' +
      '<button type="submit" class="btn btn-primary btn-xl" data-send-submit>' + (sending ? 'Sending…' : 'Send to VERGO') + '</button>' +
      '</form>';
  }

  function wireSheet(sheet) {
    $$('[data-edit]', stage).forEach(function (b) { b.addEventListener('click', editRequest); });
    $$('.step-btn', stage).forEach(function (b) {
      b.addEventListener('click', function () {
        stepRole(b.getAttribute('data-role'), Number(b.getAttribute('data-step')), b.getAttribute('data-count'));
        track('plan_edited', { change: 'count' });
        renderSheet();
        refreshBlanks();
      });
    });
    $$('[data-remove]', stage).forEach(function (b) {
      b.addEventListener('click', function () {
        removeRole(b.getAttribute('data-remove'));
        track('plan_edited', { change: 'remove' });
        renderSheet();
        refreshBlanks();
        var next = $('#cs-add-role', stage);
        if (next) next.focus();
      });
    });
    var add = $('[data-add]', stage);
    if (add) add.addEventListener('click', function () {
      var sel = $('#cs-add-role', stage);
      if (!sel || !sel.value) { if (sel) sel.focus(); return; }
      var key = sel.value;
      stepRole(key, 1, 0);
      var r = find(state.roles, key);
      if (r) r.addedOnSheet = true;
      state.dismissed = state.dismissed.filter(function (k) { return k !== key; });
      track('plan_edited', { change: 'add' });
      renderSheet();
      refreshBlanks();
      var plus = $('[data-fk="st-' + key + '-up"]', stage);
      if (plus) plus.focus();
    });
    ['cs-start', 'cs-end'].forEach(function (id) {
      var el = $('#' + id, stage);
      if (el) el.addEventListener('change', function () {
        state[id === 'cs-start' ? 'start' : 'end'] = el.value || null;
        track('plan_edited', { change: 'times' });
        renderSheet();
        refreshTicket();
      });
    });
    $$('[data-style]', stage).forEach(function (b) {
      b.addEventListener('click', function () {
        state.style = b.getAttribute('data-style');
        track('plan_edited', { change: 'style' });
        renderSheet();
      });
    });
    $$('[data-hours-toggle]', stage).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-hours-toggle');
        if (hoursOpen[key] || state.hours[key]) { delete hoursOpen[key]; delete state.hours[key]; }
        else hoursOpen[key] = true;
        track('plan_edited', { change: 'role_hours' });
        renderSheet();
        var first = $('#cs-h-' + key + '-s', stage);
        if (first) first.focus(); else { var back = $('[data-fk="ht-' + key + '"]', stage); if (back) back.focus(); }
      });
    });
    $$('[data-hours-key]', stage).forEach(function (el) {
      el.addEventListener('change', function () {
        var key = el.getAttribute('data-hours-key');
        var h = state.hours[key] || { start: null, end: null };
        h[el.getAttribute('data-hours-field')] = el.value || null;
        state.hours[key] = h;
        track('plan_edited', { change: 'role_hours' });
        renderSheet();
      });
    });
    $$('[data-level]', stage).forEach(function (b) {
      b.addEventListener('click', function () {
        state.level = b.getAttribute('data-level');
        track('plan_edited', { change: 'level' });
        renderSheet();
      });
    });
    $$('[data-extra]', stage).forEach(function (c) {
      c.addEventListener('change', function () {
        var key = c.getAttribute('data-extra');
        state.extras = state.extras.filter(function (k) { return k !== key; });
        if (c.checked) state.extras.push(key);
        renderSheet();
      });
    });
    var idea = $('#cs-idea', stage);
    if (idea) idea.addEventListener('input', function () { state.idea = idea.value.slice(0, LIMITS.idea); saveDraft(); });
    $$('[data-follow]', stage).forEach(function (el) {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
        state.followUps[el.getAttribute('data-follow')] = el.value.slice(0, 120);
        saveDraft();
      });
    });
    var open = $('[data-send-open]', stage);
    if (open) open.addEventListener('click', openSend);
    var copy = $('[data-copy]', stage);
    if (copy) copy.addEventListener('click', copyLink);
    var share = $('[data-share]', stage);
    if (share) share.addEventListener('click', function () {
      navigator.share({ title: 'My VERGO call sheet', url: planUrl() }).then(function () { track('plan_link_copied', { method: 'share' }); }).catch(function () { /* dismissed */ });
    });
    var print = $('[data-print]', stage);
    if (print) print.addEventListener('click', function () { track('plan_printed', {}); window.print(); });
    var wa = $('[data-wa]', stage);
    if (wa) wa.addEventListener('click', function () { track('plan_whatsapp', { plan_type: sheet.kind }); });
    var reset = $('[data-reset]', stage);
    if (reset) reset.addEventListener('click', startAgain);
    var sendForm = $('[data-send-form]', stage);
    if (sendForm) wireSend(sendForm, sheet);
  }

  function copyLink() {
    var url = planUrl();
    var note = $('[data-copied]', stage);
    function done(ok) {
      if (note) note.textContent = ok ? 'Link copied. It holds the plan, not your details.' : 'Copy this link: ' + url;
      if (ok) track('plan_link_copied', { method: 'clipboard' });
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(fallbackCopy(url)); });
    } else {
      done(fallbackCopy(url));
    }
  }

  function fallbackCopy(text) {
    var t = document.createElement('textarea');
    t.value = text;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(t);
    return ok;
  }

  /* ----------------------------------------------------------- sending */

  function openSend() {
    sendOpen = true;
    renderSheet();
    var first = $('[data-send-form] input[name="name"]', stage);
    if (first) {
      first.focus();
      first.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    }
  }

  function wireSend(sendForm, sheet) {
    $$('input, textarea', sendForm).forEach(function (el) {
      el.addEventListener('input', function () {
        if (el.name === 'website') contact.honeypot = el.value;
        else if (el.name in contact) contact[el.name] = el.value;
      });
    });
    sendForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (sending) return;
      var problem = '';
      var nameOk = contact.name.trim().length >= 2;
      var email = contact.email.trim();
      var phone = contact.phone.trim();
      var emailOk = !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      var phoneOk = !phone || /^[0-9+()\-\s]{7,20}$/.test(phone);
      if (!nameOk) problem = 'Tell us your name.';
      else if (!email && !phone) problem = 'Add an email or phone number so we can reply.';
      else if (!emailOk) problem = 'That email address doesn\'t look right.';
      else if (!phoneOk) problem = 'That phone number doesn\'t look right.';
      if (problem) { showSendError(problem); return; }

      var payload = E.buildEnquiry(state, E.buildSheet(state, cfg, calc, today()), contact, cfg, planUrl());
      sending = true;
      sendError = '';
      var submit = $('[data-send-submit]', sendForm);
      if (submit) { submit.disabled = true; submit.setAttribute('aria-busy', 'true'); submit.textContent = 'Sending…'; }
      fetch((cfg.forms && cfg.forms.quoteEndpoint) || '/api/v1/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign(payload, { /* where they came from: no cookie, see src/services/enquirySource.ts */ sentFrom: { page: location.pathname + location.search, referrer: document.referrer || '' } }))
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok && body.ok !== false, status: res.status }; });
        })
        .then(function (result) {
          sending = false;
          if (!result.ok) {
            track('plan_send_failed', { status: result.status });
            showSendError(result.status === 429
              ? 'Too many requests from here just now. Your plan is saved in the link: WhatsApp or call us instead.'
              : 'That didn\'t send. Your plan is saved in the link; try again, or WhatsApp us.');
            return;
          }
          sentTo = contact.name.trim().split(/\s+/)[0];
          sendOpen = false;
          track('plan_sent', { plan_type: sheet.kind });
          if (typeof window.gtag === 'function') window.gtag('event', 'generate_lead', { form_name: 'call_sheet', page_location: window.location.origin + window.location.pathname });
          renderSheet();
          var head = $('#sheet-title', stage);
          if (head) head.focus();
          announce('Sent to VERGO. Thanks, ' + sentTo + '. We\'ll confirm availability and a final price in writing.');
          window.scrollTo({ top: stage.getBoundingClientRect().top + window.scrollY - 80, behavior: reduced ? 'auto' : 'smooth' });
        })
        .catch(function () {
          sending = false;
          track('plan_send_failed', { status: 0 });
          showSendError('That didn\'t send. Your plan is saved in the link; try again, or WhatsApp us.');
        });
    });
  }

  function showSendError(text) {
    sendError = text;
    var box = $('[data-send-error]', stage);
    var submit = $('[data-send-submit]', stage);
    if (submit) { submit.disabled = false; submit.removeAttribute('aria-busy'); submit.textContent = 'Send to VERGO'; }
    if (box) { box.textContent = text; box.hidden = false; }
  }

  /* --------------------------------------------- opening and closing */

  // The curtains (partials/curtains.eta): close over the sentence, swap
  // what's behind them, then part onto the Call Sheet. The moves match
  // curtain-l, curtain-r and pelmet-up in pages/css/curtains.css.
  var curtains = document.querySelector('[data-curtains]');
  var curtainsShut = false;
  function moveCurtains(opening, ms) {
    var parts = [
      ['.curtain--l', 'translateX(-3%) scaleX(0.12)'],
      ['.curtain--r', 'translateX(3%) scaleX(0.12)'],
      ['.curtain-pelmet', 'translateY(-130%)']
    ];
    return parts.map(function (p) {
      // Drawn in from out of sight, so the gathered drapes never sit at the edges.
      var frames = [{ transform: p[1], opacity: 0 }, { transform: p[1], opacity: 1, offset: 0.08 }, { transform: 'none', opacity: 1 }];
      return $(p[0], curtains).animate(opening ? frames.slice().reverse() : frames,
        { duration: ms, easing: opening ? 'cubic-bezier(0.7, 0, 0.25, 1)' : 'cubic-bezier(0.4, 0, 0.3, 1)', fill: 'both' });
    });
  }
  function playCurtains(swap) {
    if (reduced || !curtains || !curtains.animate) { swap(); return; }
    endArrival();
    curtainsShut = true;
    curtains.classList.add('is-playing');
    var shut = moveCurtains(false, 620);
    shut[0].onfinish = function () {
      curtainsShut = false;
      swap();
      var open = moveCurtains(true, 1300);
      shut.forEach(function (a) { a.cancel(); });
      open[0].onfinish = function () {
        curtains.classList.remove('is-playing');
        open.forEach(function (a) { a.cancel(); });
      };
    };
  }

  // Arriving: the curtains part by themselves (curtains.css). Any tap, key or
  // scroll hurries them, and the tap still lands on what it was aimed at.
  var HURRY = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
  function hurryArrival() {
    if (!curtains || !curtains.getAnimations) { endArrival(); return; }
    curtains.getAnimations({ subtree: true }).forEach(function (a) { a.playbackRate = 4; });
    document.querySelectorAll('main > :not(.curtains)').forEach(function (el) {
      if (el.getAnimations) el.getAnimations().forEach(function (a) { a.playbackRate = 4; });
    });
  }
  function endArrival() {
    document.documentElement.classList.remove('curtains-arrive');
    HURRY.forEach(function (t) { window.removeEventListener(t, hurryArrival); });
  }
  function watchArrival() {
    if (!curtains || !document.documentElement.classList.contains('curtains-arrive')) return;
    if (reduced) { endArrival(); return; }
    curtains.addEventListener('animationend', function (e) { if (e.animationName === 'curtains-gone') endArrival(); });
    HURRY.forEach(function (t) { window.addEventListener(t, hurryArrival, { passive: true }); });
  }

  function showSheet(opts) {
    opts = opts || {};
    closePop(false);
    sheetOpen = true;
    printedOnce = Boolean(opts.instant);
    function swap() {
      if (!sheetOpen) return; // Back was pressed while the curtains were closing.
      hero.hidden = true;
      stage.hidden = false;
      root.classList.add('has-sheet');
      renderSheet();
      window.scrollTo({ top: Math.max(0, root.getBoundingClientRect().top + window.scrollY - 70), behavior: 'auto' });
      var head = $('#sheet-title', stage);
      if (head) head.focus({ preventScroll: true });
      announce('Your plan is ready.');
    }
    if (opts.instant) swap(); else playCurtains(swap);
  }

  var BLANK_PROMPTS = { event: 'Choose what you\'re planning', guests: 'Choose how many guests', date: 'Choose the date', city: 'Choose where', need: 'Choose who you need' };

  function generate() {
    if (curtainsShut) return; // A double tap on See my plan.
    // What they picked in the native controls before this script ran (or with it slow to load).
    readNativeControls();
    // Nothing chosen yet: the words in the sentence are only examples, so open the first picker instead of an empty sheet.
    // No guests and nobody on the team: ask for the guests, keeping what they chose.
    var open = E.blankToOpen(state, cfg);
    if (open && blanks[open]) {
      track('planner_prompted', { blank: open });
      var b = blanks[open].btn;
      if (b.getBoundingClientRect().top < 0) b.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      openPop(open);
      announce(BLANK_PROMPTS[open]);
      return;
    }
    recalcNote = false;
    sharedCustom = false;
    try { history.pushState({ plan: true }, '', '/plan#' + fragment()); } catch (e) { /* ignore */ }
    track('plan_generated', { plan_type: E.isCustom(state) ? 'custom' : 'standard', event_type: state.event && state.event !== 'custom' ? state.event : (state.event ? 'custom' : 'none') });
    showSheet({});
  }

  function showSentence(focusFirst) {
    sheetOpen = false;
    sendOpen = false;
    stage.hidden = true;
    stage.innerHTML = '';
    hero.hidden = false;
    root.classList.remove('has-sheet');
    // No plan on screen: the bar goes back to the page's own message.
    var barWa = bar && $('[data-bar-wa]', bar);
    if (barWa && generalWhatsapp) barWa.href = generalWhatsapp;
    refreshBlanks();
    updateBar();
    if (focusFirst) {
      var first = blanks.event && blanks.event.btn;
      if (first) first.focus();
    }
  }

  function editRequest() {
    track('plan_edited', { change: 'edit_request' });
    try { history.pushState({ plan: false }, '', isPlanPage ? '/plan' : '/'); } catch (e) { /* ignore */ }
    showSentence(true);
    root.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }

  function startAgain() {
    state = E.emptyState();
    contact = { name: '', email: '', phone: '', venue: '', dressCode: '', message: '', honeypot: '' };
    sentTo = null;
    sendError = '';
    clearDraft();
    resetNativeControls();
    try { history.pushState({ plan: false }, '', isPlanPage ? '/plan' : '/'); } catch (e) { /* ignore */ }
    showSentence(true);
    announce('Started again with a blank sentence.');
  }

  /* ------------------------------------------- native controls and URLs */

  /** The no-JavaScript form's values, if anything was chosen in them. */
  function readNativeControls() {
    var ev = form.elements.event, gu = form.elements.guests, da = form.elements.date, ci = form.elements.city, ne = form.elements.need;
    if (ev && ev.value && !state.event && (ev.value === 'custom' || find(O.events, ev.value))) state.event = ev.value;
    if (gu && gu.value && !state.guests && find(O.guests, gu.value)) state.guests = { band: gu.value };
    if (da && da.value && !state.date) state.date = da.value;
    if (ci && ci.value && !state.city && find(O.cities, ci.value)) state.city = ci.value;
    if (ne && ne.value && !state.need && (ne.value === 'custom' || find(O.needs, ne.value))) E.chooseNeed(state, ne.value, cfg);
  }
  function resetNativeControls() {
    ['event', 'guests', 'date', 'city', 'need'].forEach(function (n) { if (form.elements[n]) form.elements[n].value = ''; });
  }

  /** ?event=&guests=&date=&city=&need= (the no-JS form's URL, and the "What we do" links). */
  function stateFromQuery() {
    var q;
    try { q = new URLSearchParams(window.location.search); } catch (e) { return false; }
    var any = false;
    var ev = q.get('event');
    if (ev && (ev === 'custom' || find(O.events, ev))) { state.event = ev; any = true; }
    var gu = q.get('guests');
    if (gu && find(O.guests, gu)) { state.guests = { band: gu }; any = true; }
    // An exact count (the wedding page's scenarios): a whole number, never more than the limit.
    else if (gu && /^\d{1,6}$/.test(gu) && Number(gu) >= 1 && Number(gu) <= LIMITS.exactGuestsMax) { state.guests = { exact: Number(gu) }; any = true; }
    var fo = q.get('food');
    if (fo && find(O.styles || [], fo)) { state.style = fo; any = true; }
    var da = q.get('date');
    if (da && /^\d{4}-\d{2}-\d{2}$/.test(da)) { state.date = da; any = true; }
    var ci = q.get('city');
    if (ci && find(O.cities, ci)) { state.city = ci; any = true; }
    var ne = q.get('need');
    if (ne && find(O.needs, ne)) { E.chooseNeed(state, ne, cfg); any = true; }
    return any;
  }

  function openFromHash(instant) {
    var hash = window.location.hash;
    if (!/^#v\d+\./.test(hash)) return false;
    var decoded = E.decodeState(hash, cfg);
    if (!decoded) {
      announce('That plan link couldn\'t be read, so here\'s a fresh planner.');
      var note = document.createElement('p');
      note.className = 'planner-note shell';
      note.textContent = 'That plan link couldn\'t be read. It may be from an older version of the site. Start a fresh plan below.';
      hero.insertBefore(note, hero.firstChild);
      try { history.replaceState(null, '', isPlanPage ? '/plan' : '/'); } catch (e) { /* ignore */ }
      return false;
    }
    var draft = readDraft();
    var mine = draft && draft.link === hash.slice(1);
    state = decoded;
    if (mine) applyDraftText(draft);
    // Someone else's link: the prices are today's, and a custom brief's words aren't in it.
    recalcNote = !mine;
    sharedCustom = !mine && E.isCustom(state) && (state.event === 'custom' || state.need === 'custom');
    refreshBlanks();
    showSheet({ instant: instant });
    return true;
  }

  /* ---------------------------------------------------- the contact bar */

  var watching = null;
  var observer = null;
  function updateBar() {
    if (!bar) return;
    var send = $('[data-bar-send]', bar);
    var call = $('[data-bar-call]', bar);
    if (send) send.hidden = !sheetOpen || Boolean(sentTo);
    if (call) call.hidden = sheetOpen && !sentTo;
    var target = sheetOpen ? $('.sheet-actions', stage) : hero;
    if (!target || !('IntersectionObserver' in window)) return;
    if (target === watching) return;
    if (observer) observer.disconnect();
    watching = target;
    observer = new IntersectionObserver(function (entries) {
      var entry = entries[0];
      // Off screen and above (scrolled past the hero), or the sheet's own buttons out of view.
      var past = sheetOpen ? !entry.isIntersecting : (!entry.isIntersecting && entry.boundingClientRect.top < 0);
      bar.hidden = !past;
      // With a sheet open its stage keeps its own room for the bar (planner.css), so the
      // page's length never changes as the bar comes and goes, and the last buttons can't
      // be pushed back under it.
      document.body.classList.toggle('has-contact-bar', past && !sheetOpen);
    }, sheetOpen ? { rootMargin: '0px 0px -80px 0px' } : undefined);
    observer.observe(target);
  }

  function wireBar() {
    if (!bar) return;
    var send = $('[data-bar-send]', bar);
    if (send) send.addEventListener('click', function () { if (sheetOpen) openSend(); });
    var wa = $('[data-bar-wa]', bar);
    if (wa) wa.addEventListener('click', function () {
      if (!sheetOpen) return;
      track('plan_whatsapp', { plan_type: E.isCustom(state) ? 'custom' : 'standard', from: 'bar' });
    });
  }

  /* -------------------------------------------------------------- start */

  function focusPlanner(preset) {
    if (sheetOpen) { var head = $('#sheet-title', stage); if (head) head.focus(); return; }
    root.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    var target = preset ? blanks.need.btn : blanks.event.btn;
    window.setTimeout(function () {
      if (target) target.focus({ preventScroll: true });
      if (preset && find(O.needs, preset) && find(O.needs, preset).roles.length) openPop('need', '.pop-roles .step-btn[data-step="1"]');
    }, reduced ? 0 : 350);
  }

  /**
   * Shows the blanks can be changed: the event example fades through a few
   * occasions once, then settles. Text only (its accessible name doesn't
   * change), never under reduced motion, and it stops at the first tap.
   *
   * Nothing else moves while it does this. A shorter phrase used to re-wrap
   * the sentence and push the page about (Google scored the homepage's layout
   * shift 0.26-0.51, "poor"); a spacer to hold the width left a gap in the
   * sentence. Instead the event blank always ends its line (the <br> after it
   * in planner.eta), so a shorter phrase only shortens that line. Once the
   * fonts are in, each phrase is measured and only those no wider than the
   * example showing are used, so the blank never wraps differently.
   */
  function cycleExample() {
    if (reduced || state.event || sheetOpen || !blanks.event) return;
    var btn = blanks.event.btn;
    // Never a seasonal occasion: the example itself is the only one that can be.
    var phrases = ['wedding', 'corporate', 'private_party', 'dinner_party']
      .map(function (k) { return find(O.events, k); }).filter(Boolean).map(function (e) { return e.phrase; });
    var i = 0;
    var timer = null;
    var list = [];

    function measure() {
      var rest = btn.textContent;
      // Split across two lines, a shorter phrase could wrap differently: leave it still.
      if (btn.getClientRects().length !== 1) return [];
      // On a phone the occasion starts a line of its own; a shorter phrase would
      // hop back up beside "I'm planning". A break before it (no change to how it
      // looks now) keeps it where it is. It stays: taking it out later could move it.
      var before = blanks.event.wrap.previousElementSibling;
      if (before && btn.getBoundingClientRect().top > before.getBoundingClientRect().bottom - 1) {
        blanks.event.wrap.parentNode.insertBefore(document.createElement('br'), blanks.event.wrap);
      }
      var box = function (t) { btn.textContent = t; var r = btn.getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width }; };
      var full = box(rest);
      // Only phrases no wider than the one showing, in the same spot.
      var fits = phrases.filter(function (t) {
        if (t === rest) return false;
        var b = box(t);
        return b.width <= full.width + 0.01 && Math.abs(b.top - full.top) < 1 && Math.abs(b.left - full.left) < 1;
      });
      btn.textContent = rest;
      return fits.concat([rest]);
    }
    function stop() {
      window.clearTimeout(timer);
      window.removeEventListener('resize', stop);
      btn.classList.remove('is-cycling', 'is-fading');
      if (!state.event) refreshBlanks();
    }
    function step() {
      if (started || state.event || sheetOpen) { stop(); return; }
      btn.classList.add('is-fading');
      timer = window.setTimeout(function () {
        if (started || state.event || sheetOpen) { stop(); return; }
        btn.textContent = list[i];
        btn.classList.remove('is-fading');
        i++;
        if (i < list.length) timer = window.setTimeout(step, 1700);
        else stop();
      }, 260);
    }
    var fontsIn = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    fontsIn.then(function () {
      if (started || state.event || sheetOpen) return;
      list = measure();
      if (list.length < 2) return;
      // A new width (turning the phone) would make the measurements wrong.
      window.addEventListener('resize', stop);
      btn.classList.add('is-cycling');
      timer = window.setTimeout(step, 1400);
    });
  }

  function init() {
    watchArrival();
    setupBlanks();
    form.addEventListener('submit', function (e) { e.preventDefault(); generate(); });

    // Enquire buttons and "What we do" links stay on the page and open the planner.
    $$('[data-enquire]').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); focusPlanner(null); });
    });
    // "Planning something different?": the planner's own custom event, its words box open.
    $$('[data-preset-event="custom"]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        if (sheetOpen) showSentence(false);
        if (state.event !== 'custom') { state.event = 'custom'; changed('event'); }
        focusPlanner(null);
        // After focusPlanner has moved focus to the blank, or the pop would close on it.
        window.setTimeout(function () { openPop('event', '#pop-event-text'); }, reduced ? 10 : 400);
      });
    });
    $$('[data-preset-need]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var key = a.getAttribute('data-preset-need');
        if (sheetOpen) showSentence(false);
        if (state.need !== key) { E.chooseNeed(state, key, cfg); changed('need'); }
        focusPlanner(key);
      });
    });

    window.addEventListener('popstate', function () {
      if (/^#v\d+\./.test(window.location.hash)) openFromHash(true);
      else if (sheetOpen) showSentence(false);
    });
    window.addEventListener('resize', function () { if (popFor) placePop(popFor); });
    window.addEventListener('beforeprint', function () { if (sheetOpen) stage.classList.add('is-printing-page'); });

    wireBar();

    if (openFromHash(true)) return;
    var fromQuery = stateFromQuery();
    if (!fromQuery && !isPlanPage) {
      // Pick up a sentence left unfinished on this device.
      var draft = readDraft();
      if (draft && draft.link) {
        var restored = E.decodeState('#' + draft.link, cfg);
        if (restored && E.hasAnything(restored)) { state = restored; applyDraftText(draft); }
      }
    }
    refreshBlanks();
    if (fromQuery && isPlanPage) { showSheet({ instant: true }); return; }
    if (fromQuery && window.location.hash === '#plan') focusPlanner(state.need);
    cycleExample();
    updateBar();
  }

  init();
})();
