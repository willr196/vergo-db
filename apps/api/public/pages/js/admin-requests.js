(function () {
  'use strict';

  // Staff requests: every booking request and question sent from the public
  // site (quote page, hire pages, special events briefs, contact form).
  // Stored as Contact rows; see saveWebsiteRequest in src/routes/quotes.ts.

  var esc   = AdminCore.escapeHtml;
  var get   = AdminCore.fetchJSON;
  var toast = function (m, t) { AdminCore.toast(m, t || 'info'); };

  var requests = [];
  // board: 'todo' (not on the board yet, the default), 'board' (added), '' (all).
  var filters = { type: '', status: '', search: '', board: 'todo' };

  var STATUS_LABEL = { NEW: 'New', CONTACTED: 'Contacted', QUOTED: 'Quoted', BOOKED: 'Booked', LOST: 'Lost' };
  var TYPE_LABEL = { STAFF_REQUEST: 'Booking request', GENERAL: 'Question' };

  // The event forms send a brief, not a question, and say so in the event type.
  // Read here rather than when saving, so briefs already in the Inbox read right too.
  function requestLabel(r) {
    if (r.type === 'GENERAL') {
      var kind = String(r.eventType || '');
      var season = kind.match(/(Christmas|New Year's Eve|Seasonal) \(Special Events\)/);
      if (season) return season[1] + ' brief';
      if (/Full event/.test(kind)) return 'Full event brief';
      if (/Special Events/.test(kind)) return 'Special events brief';
    }
    return TYPE_LABEL[r.type] || r.type || 'Request';
  }

  // ── Waiting for a reply ─────────────────────────────────
  // Still New a day after it came in, not on the board, under 30 days old.
  // The same rule as src/services/inboxWaiting.ts; change both together.
  var REPLY_WITHIN_MS = 24 * 3600 * 1000;
  var WAITING_LOOKBACK_MS = 30 * 86400 * 1000;
  function isWaiting(r) {
    if (r.status !== 'NEW' || onBoard(r)) return false;
    var age = Date.now() - new Date(r.createdAt).getTime();
    return age > REPLY_WITHIN_MS && age <= WAITING_LOOKBACK_MS;
  }
  function waitingBadge(r) {
    if (!isWaiting(r)) return '';
    var hours = Math.floor((Date.now() - new Date(r.createdAt).getTime()) / 3600000);
    var label = hours < 48 ? hours + ' hours' : Math.floor(hours / 24) + ' days';
    return ' <span class="badge badge-danger" title="New for over a day with no reply">No reply · ' + esc(label) + '</span>';
  }

  function statusBadge(status) {
    return '<span class="badge badge-' + esc(status) + '">' + esc(STATUS_LABEL[status] || status) + '</span>';
  }

  function fmtDate(value) {
    if (!value) return '-';
    return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function parseRoles(raw) {
    if (!raw) return [];
    try {
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : [String(raw)];
    } catch (_) {
      return [String(raw)];
    }
  }

  // ── Details ─────────────────────────────────────────────
  // What the form asked beyond the columns (location, times, theme...). A
  // request from Dec 2026 on carries them in r.details and its message is only
  // what the customer typed. An older one wrote them into the message as
  // "Label: value" lines, plus a "Special requirements: ... · ..." line from
  // the special events briefs; they are read back out here, so it shows the
  // same rows and its message reads as typed.

  /** Rows in the order they show, after the columns. Times are composed. */
  var DETAIL_ROWS = [
    ['location', 'Location'], ['venue', 'Venue'], ['city', 'City'], ['date', 'Date as sent'],
    ['times', 'Times'], ['hours', 'Approx hours'], ['days', 'Days'],
    ['concept', 'Theme'], ['serviceStyle', 'Service style'], ['decorTheme', 'Decor theme'], ['themeIdea', 'Theme idea'],
    ['dressCode', 'Dress code'], ['serviceLevel', 'Service level'], ['lane', 'Lane'], ['askedAbout', 'Asked about'],
    // Where it came from (src/services/enquirySource.ts), from Dec 2026.
    ['cameFrom', 'Came from'], ['viaPage', 'Via page'], ['campaign', 'Campaign'], ['fromPage', 'Sent from page']
  ];
  var LEGACY_LINES = {
    'City': 'city', 'Venue': 'venue', 'Location': 'location', 'Date': 'date', 'Last day': 'lastDay',
    'Days': 'days', 'Dress code': 'dressCode', 'Service level': 'serviceLevel', 'Lane': 'lane',
    'Asked about': 'askedAbout', 'Estimated hours': 'hours', 'Shift': null, 'Special requirements': null
  };
  var LEGACY_BRIEF = { 'concept': 'concept', 'decor theme': 'decorTheme', 'theme idea': 'themeIdea', 'service style': 'serviceStyle', 'approx guests': '' };

  function readLegacy(message) {
    var d = {};
    var kept = [];
    String(message || '').split(/\n\n/).forEach(function (block) {
      var lines = block.split('\n').map(function (line) { return /^([A-Za-z ]+): (.+)$/.exec(line.trim()); });
      var allKnown = lines.every(function (m) { return m && Object.prototype.hasOwnProperty.call(LEGACY_LINES, m[1]); });
      if (!allKnown) { kept.push(block); return; }
      lines.forEach(function (m) {
        var label = m[1];
        var text = m[2].trim();
        if (label === 'Shift') {
          var t = /^(\d{1,2}:\d{2}|\?) ?- ?(\d{1,2}:\d{2}|\?)( \(next day\))?/.exec(text);
          if (t) {
            if (t[1] !== '?') d.shiftStart = t[1];
            if (t[2] !== '?') d.shiftEnd = t[2];
            if (t[3]) d.nextDay = true;
          }
        } else if (label === 'Special requirements') {
          var rest = [];
          text.split(' · ').forEach(function (part, i) {
            var pm = /^([^:]+):\s*(.+)$/.exec(part.trim());
            var key = pm ? pm[1].trim().toLowerCase() : '';
            if (pm && Object.prototype.hasOwnProperty.call(LEGACY_BRIEF, key)) {
              if (LEGACY_BRIEF[key]) d[LEGACY_BRIEF[key]] = pm[2].trim();
            } else if (!(i === 0 && / brief$/i.test(part.trim()))) {
              rest.push(part.trim());
            }
          });
          if (rest.length) kept.push('Special requirements: ' + rest.join(' · '));
        } else {
          d[LEGACY_LINES[label]] = text;
        }
      });
    });
    var note = kept.join('\n\n').trim();
    return { d: d, note: note === '(no message)' ? '' : note };
  }

  /** { d: details, note: the typed message }, worked out once per request. */
  function readRequest(r) {
    if (!r._read) {
      r._read = r.details && typeof r.details === 'object'
        ? { d: r.details, note: (r.message || '').trim() }
        : readLegacy(r.message);
    }
    return r._read;
  }

  function pad(t) { return t && t.length === 4 ? '0' + t : (t || ''); }

  function timesLabel(d) {
    if (!d.shiftStart && !d.shiftEnd) return '';
    return (pad(d.shiftStart) || '?') + ' - ' + (pad(d.shiftEnd) || '?') + (d.nextDay ? ' (next day)' : '');
  }

  /** [label, text] for each detail the request has, in DETAIL_ROWS order. */
  function detailRows(r) {
    var d = readRequest(r).d;
    return DETAIL_ROWS.map(function (pair) {
      var v = pair[0] === 'times' ? timesLabel(d) : d[pair[0]];
      return [pair[1], v === undefined || v === null ? '' : String(v)];
    }).filter(function (pair) { return pair[1] !== ''; });
  }

  function summary(req) {
    var bits = [];
    if (req.staffCount) bits.push(req.staffCount + ' staff');
    if (req.eventType) bits.push(req.eventType);
    var roles = parseRoles(req.roles);
    if (roles.length) bits.push(roles.join(', '));
    var where = readRequest(req).d.location || readRequest(req).d.venue;
    if (where) bits.push(String(where));
    return bits.length ? bits.join(' · ') : (req.subject || '');
  }

  // ── Load ────────────────────────────────────────────────
  async function load() {
    try {
      requests = await get('/api/v1/contacts') || [];
      updateStats();
      render();
    } catch (e) {
      document.getElementById('requests-body').innerHTML =
        AdminCore.renderEmptyState(6, 'Failed to load requests: ' + e.message);
    }
  }

  function updateStats() {
    var typed = requests.filter(function (r) { return !filters.type || r.type === filters.type; });
    document.getElementById('tab-todo').textContent = typed.filter(function (r) { return !onBoard(r); }).length;
    document.getElementById('tab-board').textContent = typed.filter(onBoard).length;
    document.getElementById('tab-all').textContent = typed.length;
    // The cards count the tab you are on.
    var pool = typed.filter(boardMatch);
    function count(status) { return pool.filter(function (r) { return r.status === status; }).length; }
    document.getElementById('stat-total').textContent = pool.length;
    ['NEW', 'CONTACTED', 'QUOTED', 'BOOKED', 'LOST'].forEach(function (s) {
      document.getElementById('stat-' + s.toLowerCase()).textContent = count(s);
    });
    var waiting = typed.filter(isWaiting).length;
    var sub = document.getElementById('stat-new-sub');
    if (sub) {
      sub.textContent = waiting ? waiting + ' waiting over a day' : 'Not yet answered';
      sub.classList.toggle('text-error', waiting > 0);
    }
    var waitCard = document.getElementById('stat-waiting-card');
    if (waitCard) {
      waitCard.classList.toggle('d-none', !waiting);
      document.getElementById('stat-waiting').textContent = waiting;
    }
  }

  function visible() {
    var q = filters.search.trim().toLowerCase();
    return requests.filter(function (r) {
      if (filters.type && r.type !== filters.type) return false;
      if (!boardMatch(r)) return false;
      if (filters.status === 'WAITING') { if (!isWaiting(r)) return false; }
      else if (filters.status && r.status !== filters.status) return false;
      if (!q) return true;
      var d = readRequest(r).d;
      return [r.name, r.email, r.phone, r.company, r.eventType, r.message].concat(Object.keys(d).map(function (k) { return d[k]; }))
        .filter(function (v) { return v !== undefined && v !== null && v !== '' && v !== true; })
        .join(' ').toLowerCase().indexOf(q) !== -1;
    });
  }

  function render() {
    var rows = visible();
    var tbody = document.getElementById('requests-body');
    document.getElementById('request-count').textContent = rows.length + (rows.length === 1 ? ' request' : ' requests');

    if (!rows.length) {
      var plain = !filters.status && !filters.search && !filters.type;
      tbody.innerHTML = AdminCore.renderEmptyState(6, !requests.length ? 'No requests yet. New ones from the website appear here.'
        : plain && filters.board === 'todo' ? 'Nothing to do. Every request is on the board.'
        : plain && filters.board === 'board' ? 'Nothing on the board yet. Use Add to board on a request.'
        : 'No requests match these filters');
      return;
    }

    tbody.innerHTML = rows.map(function (r) {
      var id = esc(r.id);
      var contact = r.email
        ? '<a class="detail-link fs-sm" href="mailto:' + esc(r.email) + '">' + esc(r.email) + '</a>'
        : (r.phone ? '<a class="detail-link fs-sm" href="tel:' + esc(r.phone) + '">' + esc(r.phone) + '</a>' : '');
      return '<tr>'
        + '<td><div class="as-stack">'
          + '<span class="as-stack-title">' + esc(r.name) + (r.company ? ' <span class="text-muted fs-sm">· ' + esc(r.company) + '</span>' : '') + '</span>'
          + contact
        + '</div></td>'
        + '<td><div class="as-stack">'
          + '<span class="as-stack-title">' + esc(requestLabel(r)) + '</span>'
          + '<span class="text-muted fs-sm">' + esc(summary(r)) + '</span>'
        + '</div></td>'
        + '<td class="fs-sm">' + (r.eventDate ? esc(eventDates(r)) : '<span class="text-muted">-</span>') + '</td>'
        + '<td>' + statusBadge(r.status) + waitingBadge(r) + boardBadge(r) + '</td>'
        + '<td class="text-muted fs-sm">' + esc(fmtDate(r.createdAt)) + '</td>'
        + '<td><div class="as-row-actions">'
          + '<button type="button" class="btn btn-ghost btn-sm" data-action="open-detail" data-id="' + id + '">View</button>'
          + '<button type="button" class="btn btn-secondary btn-sm" data-action="board-form" data-id="' + id + '">'
            + (boardRefs(r).length ? 'On the board' : 'Add to board') + '</button>'
          + '<button type="button" class="btn btn-danger-quiet btn-sm" data-action="delete" data-id="' + id + '">Delete</button>'
        + '</div></td>'
        + '</tr>';
    }).join('');
  }

  // ── Detail ──────────────────────────────────────────────
  function find(id) {
    return requests.find(function (r) { return r.id === id; }) || null;
  }

  function row(label, value) {
    return '<div class="detail-row"><span class="detail-label">' + esc(label) + '</span>'
      + '<span class="detail-value">' + value + '</span></div>';
  }

  function openDetail(id) {
    var r = find(id);
    if (!r) return;
    var roles = parseRoles(r.roles);
    var note = readRequest(r).note;

    document.getElementById('modal-title').textContent = requestLabel(r) + ' from ' + r.name;
    document.getElementById('modal-body').innerHTML =
      '<div class="detail-grid mb-2">'
        + row('Name', esc(r.name))
        + row('Company', r.company ? esc(r.company) : '<span class="text-muted">Not given</span>')
        + row('Email', r.email ? '<a class="detail-link" href="mailto:' + esc(r.email) + '">' + esc(r.email) + '</a>' : '<span class="text-muted">Not given</span>')
        + row('Phone', r.phone ? '<a class="detail-link" href="tel:' + esc(r.phone) + '">' + esc(r.phone) + '</a>' : '<span class="text-muted">Not given</span>')
        + row('Event', r.eventType ? esc(r.eventType) : '<span class="text-muted">-</span>')
        + row(lastDay(r) ? 'Event dates' : 'Event date', r.eventDate ? esc(eventDates(r)) : '<span class="text-muted">-</span>')
        + row('Staff', r.staffCount ? esc(String(r.staffCount)) : '<span class="text-muted">-</span>')
        + row('Guests', r.guests ? esc(String(r.guests)) : '<span class="text-muted">-</span>')
        + row('Roles', roles.length ? esc(roles.join(', ')) : '<span class="text-muted">-</span>')
        + detailRows(r).map(function (pair) { return row(pair[0], esc(pair[1])); }).join('')
        + row('Received', esc(AdminCore.formatDateTime(r.createdAt)))
      + '</div>'
      + '<div class="detail-row mb-2"><span class="detail-label">Message</span>'
        + (note
          ? '<p class="detail-value" style="white-space:pre-wrap">' + esc(note) + '</p>'
          : '<p class="detail-value text-muted">No message</p>')
      + '</div>'
      + '<div class="detail-row mb-2">'
        + '<label class="as-label" for="req-status">Status</label>'
        + '<select id="req-status" class="as-input" data-id="' + esc(r.id) + '">'
          + Object.keys(STATUS_LABEL).map(function (s) {
              return '<option value="' + s + '"' + (s === r.status ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>';
            }).join('')
        + '</select>'
      + '</div>'
      + '<div class="detail-row">'
        + '<label class="as-label" for="req-notes">Admin notes (internal)</label>'
        + '<textarea id="req-notes" maxlength="2000" placeholder="Who called them back, what was quoted…">' + esc(r.adminNotes || '') + '</textarea>'
        + '<button type="button" class="btn btn-secondary btn-sm mt-1" data-action="save-notes" data-id="' + esc(r.id) + '">Save notes</button>'
      + '</div>';

    document.getElementById('modal-footer').innerHTML =
      '<button type="button" class="btn btn-danger-quiet" data-action="delete" data-from-modal="true" data-id="' + esc(r.id) + '">Delete</button>'
      + '<button type="button" class="btn btn-ghost" data-action="close-detail">Close</button>'
      + '<button type="button" class="btn btn-primary" data-action="board-form" data-id="' + esc(r.id) + '">'
        + (boardRefs(r).length ? 'On the board · add again' : 'Add to board') + '</button>';

    AdminCore.openModal('detail-modal');
  }

  // ── Add to board ────────────────────────────────────────
  // Turns a request into a job on the Scheduling board, through the board's
  // own API (/api/v1/scheduling), so its rules apply and Admin > Jobs follows.
  // Venue, times and the last day come from the request's details (see
  // readRequest above).

  var SCHED = '/api/v1/scheduling';

  function shiftTimes(r) {
    var d = readRequest(r).d;
    return { start: pad(d.shiftStart), end: pad(d.shiftEnd) };
  }

  /** The last day of a multi-day request, yyyy-mm-dd. Blank for a one-day request. */
  function lastDay(r) {
    var v = String(readRequest(r).d.lastDay || '');
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
  }

  /** "12 Dec 2026" or "12 Dec 2026 to 14 Dec 2026" for a run of days. */
  function eventDates(r) {
    if (!r.eventDate) return '';
    var last = lastDay(r);
    return fmtDate(r.eventDate) + (last ? ' to ' + fmtDate(last) : '');
  }

  function isoDay(value) {
    if (!value) return '';
    var d = new Date(value);
    return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }

  /** "Bartender × 3" from the quote page; plain role names from the briefs. */
  function firstRole(roles) {
    return roles.length ? String(roles[0]).replace(/\s*×\s*\d+$/, '') : '';
  }

  function sameText(a, b) {
    return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  }

  /** "The Acme Events Ltd." and "acme events" are one client. */
  function companyKey(name) {
    return String(name || '').toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(the|ltd|limited|llp|plc|inc|co|company|group|uk)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function phoneKey(phone) {
    var digits = String(phone || '').replace(/\D/g, '');
    // 07700 900123 and +44 7700 900123 are the same number.
    return digits.length >= 9 ? digits.slice(-10) : '';
  }

  /**
   * The board client this request most likely belongs to: same email, same
   * phone, or the same company name once "Ltd", "The" and punctuation are
   * ignored. Returns the client and why, or null.
   */
  function matchClient(clients, r) {
    var byEmail = clients.find(function (c) { return sameText(c.contactEmail, r.email); });
    if (byEmail) return { client: byEmail, why: 'same email' };
    var phone = phoneKey(r.phone);
    var byPhone = phone && clients.find(function (c) { return phoneKey(c.contactPhone) === phone; });
    if (byPhone) return { client: byPhone, why: 'same phone number' };
    var key = companyKey(r.company || r.name);
    var byName = key && clients.find(function (c) { return companyKey(c.name) === key; });
    if (byName) return { client: byName, why: 'same name' };
    return null;
  }

  /** The board references a request has already been added as, from its notes. */
  function boardRefs(r) {
    return (r.adminNotes || '').match(/Added to the board as VJ-\d+[^\n]*/g) || [];
  }

  /** On the board: added at least once (the stamp addToBoard writes in its notes). */
  function onBoard(r) { return boardRefs(r).length > 0; }

  function boardMatch(r) {
    if (filters.status === 'WAITING') return true;
    if (filters.board === 'todo') return !onBoard(r);
    if (filters.board === 'board') return onBoard(r);
    return true;
  }

  /** The job reference(s) under the status, so you can find it on the board. */
  function boardBadge(r) {
    var refs = boardRefs(r).map(function (line) { return line.match(/VJ-\d+/)[0]; });
    return refs.length ? '<span class="board-ref text-muted fs-sm">' + esc(refs.join(', ')) + '</span>' : '';
  }

  function field(id, label, input, wide) {
    return '<div class="form-group' + (wide ? ' full-width' : '') + '">'
      + '<label class="as-label" for="' + id + '">' + esc(label) + '</label>' + input + '</div>';
  }

  function textInput(id, value, attrs) {
    return '<input id="' + id + '" class="as-input" value="' + esc(value || '') + '" ' + (attrs || 'type="text"') + '>';
  }

  /**
   * Crew for the new job: anyone already on the board, and someone new, who
   * is added to the board's People first. The board's rule holds: no hourly
   * rate, no job, so people without one can't be ticked.
   */
  function crewPicker(people) {
    var rows = people.map(function (p) {
      var name = p.firstName + ' ' + p.lastName;
      return '<label class="as-check bj-person" data-name="' + esc(name.toLowerCase()) + '">'
        + '<input type="checkbox" name="bj-crew" value="' + esc(p.id) + '"' + (p.hourlyRate ? '' : ' disabled') + '>'
        + '<span>' + esc(name)
          + ' <span class="text-muted fs-sm">' + (p.hourlyRate ? '£' + esc(Number(p.hourlyRate).toFixed(2)) + '/hr' : 'no hourly rate, add one on the board first') + '</span>'
        + '</span></label>';
    }).join('');
    return '<div class="form-row"><div class="form-group full-width">'
      + '<label class="as-label" for="bj-crew-search">Crew <span class="text-muted fs-sm">(optional)</span></label>'
      + (people.length
        ? textInput('bj-crew-search', '', 'type="search" placeholder="Find someone on the board"')
          + '<div id="bj-crew-list" class="bj-crew-list">' + rows + '</div>'
        : '<span class="text-muted fs-sm">Nobody on the board yet.</span>')
      + '<div class="bj-new-person">'
        + '<span class="text-muted fs-sm">Someone new (added to the board\'s People too):</span>'
        + '<div class="form-row">'
          + textInput('bj-new-first', '', 'type="text" maxlength="100" placeholder="First name" aria-label="New person first name"')
          + textInput('bj-new-last', '', 'type="text" maxlength="100" placeholder="Last name" aria-label="New person last name"')
          + textInput('bj-new-rate', '', 'type="number" min="0" step="0.01" placeholder="Hourly rate £" aria-label="New person hourly rate"')
          + textInput('bj-new-email', '', 'type="email" maxlength="200" placeholder="Email (optional)" aria-label="New person email"')
        + '</div>'
      + '</div>'
      + '</div></div>';
  }

  /** Puts the ticked people (and anyone new) on the job. Returns what didn't go to plan. */
  async function addCrew(jobIds) {
    var ids = Array.prototype.map.call(
      document.querySelectorAll('input[name="bj-crew"]:checked'),
      function (el) { return el.value; }
    );
    var notes = [];
    var first = val('bj-new-first');
    var last = val('bj-new-last');
    if (first || last) {
      try {
        var person = await get(SCHED + '/staff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firstName: first,
            lastName: last,
            hourlyRate: val('bj-new-rate') || null,
            email: val('bj-new-email') || null
          })
        });
        ids.push(person.id);
      } catch (e) {
        notes.push((first + ' ' + last).trim() + ' was not added: ' + e.message);
      }
    }
    // Everyone ticked goes on every day of a multi-day run. "added" counts
    // people who made it onto at least one day, not person-days.
    var added = 0;
    for (var i = 0; i < ids.length; i++) {
      var onAny = false;
      for (var d = 0; d < jobIds.length; d++) {
        try {
          var a = await get(SCHED + '/jobs/' + encodeURIComponent(jobIds[d]) + '/crew', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ staffId: ids[i] })
          });
          onAny = true;
          if (a && a.clash) notes.push(a.clash);
        } catch (e) {
          notes.push(e.message);
        }
      }
      if (onAny) added++;
    }
    // A rate problem fails the same way on every day; say it once.
    return { added: added, notes: notes.filter(function (n, k) { return notes.indexOf(n) === k; }) };
  }

  async function openBoardForm(id) {
    var r = find(id);
    if (!r) return;
    var clients = [];
    var roleNames = [];
    var people = [];
    try {
      var loaded = await Promise.all([
        get(SCHED + '/clients?archived=false'),
        get(SCHED + '/jobs/roles').catch(function () { return []; }),
        get(SCHED + '/staff?status=ACTIVE').catch(function () { return []; })
      ]);
      clients = loaded[0] || [];
      roleNames = (loaded[1] || []).map(function (x) { return typeof x === 'string' ? x : (x && (x.role || x.name)) || ''; }).filter(Boolean);
      people = loaded[2] || [];
    } catch (e) {
      toast('Could not load the board: ' + e.message, 'error');
      return;
    }

    var clientName = r.company || r.name;
    var found = matchClient(clients, r);
    var match = found ? found.client : null;
    var already = boardRefs(r);
    var roles = parseRoles(r.roles);
    var shift = shiftTimes(r);
    var read = readRequest(r);
    var venue = [read.d.venue, read.d.location, read.d.city].filter(Boolean).join(', ');
    // The details the board has no field for go in the job's notes. A date
    // sent in a shape the server couldn't read ("Date as sent") stays, since
    // the board's date field is blank for it.
    var extras = detailRows(r).filter(function (pair) {
      return ['Location', 'Venue', 'City', 'Times', 'Days'].indexOf(pair[0]) === -1;
    }).map(function (pair) { return pair[0] + ': ' + pair[1]; });
    var title = r.eventType ? r.eventType + (r.company ? ' - ' + r.company : '') : clientName;
    var rate = match && match.defaultChargeRate ? String(match.defaultChargeRate) : '';

    var clientOptions = '<option value="new"' + (match ? '' : ' selected') + '>New client: ' + esc(clientName) + '</option>'
      + clients.map(function (c) {
          return '<option value="' + esc(c.id) + '"' + (match && match.id === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
        }).join('')
      + '<option value="">No client</option>';

    var notes = [
      'From a website request, ' + fmtDate(r.createdAt) + '.',
      'Contact: ' + [r.name, r.phone, r.email].filter(Boolean).join(', '),
      r.guests ? 'Guests: ' + r.guests : '',
      roles.length > 1 ? 'Roles asked for: ' + roles.join(', ') : '',
      extras.join('\n'),
      '',
      read.note
    ].filter(function (line, i) { return line || i === 5; }).join('\n').trim();

    document.getElementById('modal-title').textContent = 'Add to the board';
    document.getElementById('modal-body').innerHTML =
      (already.length
        ? '<div class="alert alert-warning bj-note"><strong>This request is already on the board.</strong> '
          + esc(already.join(' ')) + ' Only add it again if it is a second job.</div>'
        : '')
      + '<p class="text-muted fs-sm mb-2">Filled in from the request. Check it, change anything, then add it. It goes on the board as a job for that day.</p>'
      + '<div class="form-row">' + field('bj-title', 'Job name *', textInput('bj-title', title, 'type="text" maxlength="200" required'), true) + '</div>'
      + '<div class="form-row">'
        + field('bj-client', 'Client', '<select id="bj-client" class="as-input">' + clientOptions + '</select>'
            + '<span class="text-muted fs-sm">' + (found
              ? 'Matched ' + esc(match.name) + ' on the board (' + esc(found.why) + '). Pick another if that is wrong.'
              : 'No client on the board matches. Pick one if they are already there under another name.')
            + '</span>')
        + field('bj-contact', 'Who to contact', textInput('bj-contact', r.name, 'type="text" maxlength="200"'))
      + '</div>'
      + '<div class="form-row">'
        + field('bj-phone', 'Phone', textInput('bj-phone', r.phone, 'type="tel" maxlength="50"'))
        + field('bj-email', 'Email', textInput('bj-email', r.email, 'type="email" maxlength="200"'))
      + '</div>'
      + '<div class="form-row">'
        + field('bj-date', lastDay(r) ? 'First day *' : 'Date *', textInput('bj-date', isoDay(r.eventDate), 'type="date" required'))
        + field('bj-last', 'Last day', textInput('bj-last', lastDay(r), 'type="date"')
            + '<span class="text-muted fs-sm">For more than one day. Each day goes on the board as its own job.</span>')
      + '</div>'
      + '<div class="form-row">' + field('bj-venue', 'Venue', textInput('bj-venue', venue, 'type="text" maxlength="200"'), true) + '</div>'
      + '<div class="form-row">'
        + field('bj-start', 'Start *', textInput('bj-start', shift.start, 'type="time" required'))
        + field('bj-end', 'Finish *', textInput('bj-end', shift.end, 'type="time" required'))
      + '</div>'
      + '<div class="form-row">'
        + field('bj-staff', 'Staff needed', textInput('bj-staff', r.staffCount ? String(r.staffCount) : '', 'type="number" min="0" max="999"'))
        + field('bj-role', 'Role', textInput('bj-role', firstRole(roles), 'type="text" maxlength="100" list="bj-roles"')
            + '<datalist id="bj-roles">' + roleNames.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>')
      + '</div>'
      + '<div class="form-row">'
        + field('bj-rate', 'Charge rate (£/hr, ex VAT)', textInput('bj-rate', rate, 'type="number" min="0" step="0.01" placeholder="Leave blank if not agreed yet"'))
        + field('bj-status', 'On the board as', '<select id="bj-status" class="as-input">'
            + '<option value="DRAFT">Draft (not confirmed yet)</option>'
            + '<option value="CONFIRMED">Confirmed</option></select>')
      + '</div>'
      + crewPicker(people)
      + '<div class="form-row">' + field('bj-notes', 'Notes', '<textarea id="bj-notes" class="as-input" rows="6" maxlength="5000">' + esc(notes) + '</textarea>', true) + '</div>'
      + '<div id="bj-error" class="alert alert-error d-none" role="alert"></div>';

    document.getElementById('modal-footer').innerHTML =
      '<button type="button" class="btn btn-ghost" data-action="open-detail" data-id="' + esc(r.id) + '">Back</button>'
      + '<button type="button" class="btn btn-primary" data-action="board-add" data-id="' + esc(r.id) + '">'
        + (already.length ? 'Add again' : 'Add to board') + '</button>';
    // Opened straight from a row in the list, the modal isn't showing yet.
    AdminCore.openModal('detail-modal');
    document.getElementById('bj-title').focus();
  }

  function val(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  // Worth having before a job goes on the board, but it can go on without
  // them. Name, date and times can't be skipped: the board needs them.
  var KEY_DETAILS = [
    ['bj-contact', 'Who to contact'],
    ['bj-phone', 'Phone'],
    ['bj-venue', 'Venue'],
    ['bj-staff', 'Staff needed'],
    ['bj-role', 'Role'],
    ['bj-rate', 'Charge rate']
  ];

  async function addToBoard(id, button, anyway) {
    var r = find(id);
    if (!r) return;
    var errorBox = document.getElementById('bj-error');
    function fail(message) {
      errorBox.className = 'alert alert-error';
      errorBox.textContent = message;
    }
    errorBox.className = 'alert d-none';
    document.querySelectorAll('#modal-body .bj-missing').forEach(function (el) { el.classList.remove('bj-missing'); });

    var title = val('bj-title');
    var date = val('bj-date');
    var start = val('bj-start');
    var end = val('bj-end');
    if (!title) return fail('Give the job a name.');
    if (!date) return fail('Pick the date of the job.');
    var last = val('bj-last');
    if (last === date) last = '';
    if (last && last < date) return fail('The last day is before the first.');
    var runDays = last ? Math.round((Date.parse(last) - Date.parse(date)) / 86400000) + 1 : 1;
    if (runDays > 60) return fail('That is ' + runDays + ' days. Check the last day.');
    if (!start || !end) return fail('Add a start and finish time. Guess if you need to; you can change it on the board.');
    var newFirst = val('bj-new-first');
    var newLast = val('bj-new-last');
    if ((newFirst || newLast) && !(newFirst && newLast)) return fail('Give the new person a first and last name.');
    if (newFirst && !val('bj-new-rate')) return fail('Give ' + newFirst + ' an hourly rate. The board won\'t put anyone on a job without one.');

    var missing = KEY_DETAILS.filter(function (d) { return !val(d[0]); });
    if (missing.length && !anyway) {
      missing.forEach(function (d) { document.getElementById(d[0]).classList.add('bj-missing'); });
      errorBox.className = 'alert alert-warning';
      errorBox.innerHTML = '<strong>Missing from this job:</strong>'
        + '<ul>' + missing.map(function (d) { return '<li>' + esc(d[1]) + '</li>'; }).join('') + '</ul>'
        + '<div class="as-row-actions">'
          + '<button type="button" class="btn btn-secondary btn-sm" data-action="board-fill">Fill them in</button>'
          + '<button type="button" class="btn btn-ghost btn-sm" data-action="board-add-anyway" data-id="' + esc(id) + '">Add without them</button>'
        + '</div>';
      errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }

    var rate = val('bj-rate');
    var staff = val('bj-staff');
    var contact = val('bj-contact');
    var phone = val('bj-phone');
    var email = val('bj-email');
    var notes = val('bj-notes');
    if (!rate) notes = 'Charge rate needed.\n' + notes;

    button.disabled = true;
    try {
      var clientId = val('bj-client');
      if (clientId === 'new') {
        var client = await get(SCHED + '/clients', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: r.company || contact || r.name,
            contactName: contact || null,
            contactPhone: phone || null,
            contactEmail: email || null,
            defaultChargeRate: rate || null
          })
        });
        clientId = client.id;
      }

      var job = await get(SCHED + '/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: clientId || null,
          title: title,
          venueName: val('bj-venue') || null,
          date: date,
          endDate: last || null,
          startTime: start,
          endTime: end,
          staffNeeded: staff ? Number(staff) : null,
          roleNeeded: val('bj-role') || null,
          chargeRate: rate || '0',
          status: val('bj-status'),
          notes: notes || null
        })
      });

      // Note it on the request, so nobody adds it twice.
      var run = job.run;
      var stamp = 'Added to the board as ' + job.reference
        + (run ? ' and the next ' + (run.created - 1) + ' days (' + fmtDate(run.from) + ' to ' + fmtDate(run.to) + ').' : ' (' + fmtDate(date) + ').');
      var newNotes = r.adminNotes ? r.adminNotes + '\n' + stamp : stamp;
      await get('/api/v1/contacts/' + encodeURIComponent(id) + '/notes', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: newNotes })
      }).then(function () { r.adminNotes = newNotes; }).catch(function () {});
      // It is on the board now: it leaves To do.
      updateStats();
      render();
      // The job exists now, so a crew problem is reported, not a reason to stop.
      var crew = await addCrew(run && run.jobIds ? run.jobIds : [job.id]);
      if (val('bj-status') === 'CONFIRMED' && r.status !== 'BOOKED') await setStatus(id, 'BOOKED');

      AdminCore.closeModal('detail-modal');
      toast(job.reference + (run ? ' and ' + (run.created - 1) + ' more days are' : ' is') + ' on the board'
        + (crew.added ? ' with ' + crew.added + (crew.added === 1 ? ' person' : ' people') : ''), 'success');
      crew.notes.forEach(function (n) { toast(n, 'warning'); });
      if (await AdminCore.confirm(job.reference + ' is on the board. Open it now?', { ok: 'Open it', cancel: 'Not now' })) {
        window.location.href = '/scheduling/#/jobs/' + encodeURIComponent(job.id);
      }
    } catch (e) {
      fail(e.message);
    } finally {
      button.disabled = false;
    }
  }

  async function setStatus(id, status) {
    try {
      await get('/api/v1/contacts/' + encodeURIComponent(id) + '/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: status })
      });
      var r = find(id);
      if (r) r.status = status;
      updateStats();
      render();
      toast('Marked ' + STATUS_LABEL[status].toLowerCase(), 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function saveNotes(id) {
    var notes = document.getElementById('req-notes').value;
    try {
      await get('/api/v1/contacts/' + encodeURIComponent(id) + '/notes', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: notes })
      });
      var r = find(id);
      if (r) r.adminNotes = notes;
      toast('Notes saved', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function remove(id, fromModal) {
    var r = find(id);
    if (!r) return;
    if (!(await AdminCore.confirm('Delete the request from ' + r.name + '? This cannot be undone.', { ok: 'Delete', danger: true }))) return;
    try {
      await get('/api/v1/contacts/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (e) {
      toast(e.message, 'error');
      return;
    }
    if (fromModal) AdminCore.closeModal('detail-modal');
    requests = requests.filter(function (x) { return x.id !== id; });
    updateStats();
    render();
    toast('Request deleted', 'success');
  }

  // ── Events ──────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var id = el.dataset.id;
    var action = el.dataset.action;
    if (action === 'close-detail') return AdminCore.closeModal('detail-modal');
    if (action === 'open-detail')  return id && openDetail(id);
    if (action === 'save-notes')   return id && saveNotes(id);
    if (action === 'board-form')   return id && openBoardForm(id);
    if (action === 'board-add')    return id && addToBoard(id, el);
    if (action === 'board-add-anyway') {
      return id && addToBoard(id, document.querySelector('[data-action="board-add"]'), true);
    }
    if (action === 'board-fill') {
      var first = document.querySelector('#modal-body .bj-missing');
      return first && first.focus();
    }
    if (action === 'delete')       return id && remove(id, el.dataset.fromModal === 'true');
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'bj-crew-search') {
      var q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#bj-crew-list .bj-person').forEach(function (row) {
        row.style.display = !q || row.dataset.name.indexOf(q) !== -1 ? '' : 'none';
      });
      return;
    }
    if (e.target.classList && e.target.value.trim()) e.target.classList.remove('bj-missing');
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'req-status') setStatus(e.target.dataset.id, e.target.value);
  });

  document.querySelectorAll('#board-tabs .as-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      filters.board = tab.dataset.board;
      document.querySelectorAll('#board-tabs .as-tab').forEach(function (t) {
        var on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      updateStats();
      render();
    });
  });

  document.getElementById('filter-type').addEventListener('change', function (e) {
    filters.type = e.target.value;
    updateStats();
    render();
  });
  document.getElementById('filter-status').addEventListener('change', function (e) {
    filters.status = e.target.value;
    render();
  });
  document.getElementById('filter-search').addEventListener('input', AdminCore.debounce(function (e) {
    filters.search = e.target.value;
    render();
  }, 250));

  document.querySelectorAll('#stats-row .kpi-card[data-filter]').forEach(function (card) {
    card.addEventListener('click', function () {
      var value = card.dataset.filter === 'all' ? '' : card.dataset.filter;
      document.getElementById('filter-status').value = value;
      filters.status = value;
      render();
    });
  });

  // The sidebar's "No reply" link opens the page filtered to those.
  if (new URLSearchParams(window.location.search).get('waiting') === '1') {
    filters.status = 'WAITING';
    document.getElementById('filter-status').value = 'WAITING';
  }

  AdminCore.initModalBehavior('detail-modal');

  (async function () {
    await load();
    AdminCore.stampUpdated();
  }());
  AdminCore.onRefresh(function () { return load(); });
}());
