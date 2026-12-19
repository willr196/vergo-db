/**
 * /staff: the overview. What needs the worker comes first: offers waiting for
 * an answer, then the next confirmed shift, then anything between them and
 * being booked. Training, applications, new jobs and their terms follow,
 * kept short.
 *
 * Each request fills its own block as it answers, so the page is useful
 * before the slowest one (the readiness checklist) is back. A block with
 * nothing to say stays hidden rather than saying "nothing here".
 */
(function () {
  'use strict';
  var S = window.VergoStaff;
  var $ = function (id) { return document.getElementById(id); };

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // After accepting, declining or giving up a shift, show the message, then
  // reload so every block on the page agrees.
  S.onShiftChange = function () { window.setTimeout(function () { window.location.reload(); }, 1800); };

  // ── Shifts: offers, the next shift and the line under the greeting ──────
  var shifts = S.request('GET', '/api/v1/user/shifts?view=upcoming&limit=20').then(function (r) {
    if (r.status !== 200) throw new Error('shifts');
    return (r.body.data && r.body.data.shifts) || [];
  });

  var hasNextShift = shifts.then(function (list) {
    return list.some(function (s) { return s.status === 'CONFIRMED'; });
  }, function () { return false; });

  shifts.then(function (list) {
    var offers = list.filter(function (s) { return s.status === 'PENDING'; });
    var confirmed = list.filter(function (s) { return s.status === 'CONFIRMED'; });
    var next = confirmed[0];

    if (offers.length) {
      $('offersHeading').textContent = offers.length === 1 ? 'Waiting for your answer' : offers.length + ' shifts waiting for your answer';
      $('offers').innerHTML = '<ul class="staff-list">' + offers.map(function (s) { return S.shiftItem(s, S.shiftActions(s)); }).join('') + '</ul>';
      $('offersBlock').hidden = false;
    }

    var soon = next ? S.countdown(next) : '';
    $('nextShift').innerHTML = next
      ? (soon ? '<p class="staff-countdown">Starts ' + S.esc(soon) + '</p>' : '') +
        '<ul class="staff-list">' + S.shiftItem(next, S.shiftActions(next)) + '</ul>' +
        (confirmed.length > 1 ? '<p class="staff-line"><a href="/staff/shifts">' + plural(confirmed.length - 1, 'more confirmed shift', 'more confirmed shifts') + '</a></p>' : '')
      : '<p class="staff-empty">No shift booked yet. When we confirm one, it shows here.</p>';

    var bits = [];
    if (offers.length) bits.push(plural(offers.length, 'shift needs', 'shifts need') + ' your answer.');
    if (next) bits.push('Next shift ' + S.day(next.eventDate) + (next.shiftStart ? ', ' + next.shiftStart : '') + '.');
    // Not "nothing needs you": the checklist may still have things for them to do.
    $('overviewLede').textContent = bits.length ? bits.join(' ') : 'No shifts booked yet.';
  }).catch(function (err) {
    if (err && err.message === 'signed-out') return;
    $('nextShift').innerHTML = '<p class="staff-empty">Could not load your shifts. Refresh the page to try again.</p>';
    $('overviewLede').textContent = 'Some of your account did not load. Refresh the page to try again.';
  });

  // ── Greeting ────────────────────────────────────────────────────────────
  S.profile.then(function (p) {
    // No photo yet: staff-common.js is already taking them to profile setup.
    if (!p || !p.profileImage) return;
    $('overviewHeading').textContent = 'Hi ' + (p.firstName || 'there');
  }, function () {});

  // ── Ready to work: what is theirs to do now, the rest folded away ──────
  function stepHtml(s) {
    var mark = s.state === 'done' ? '✓' : s.state === 'todo' ? '!' : '…';
    var label = s.href && s.state === 'todo' ? '<a href="' + S.esc(s.href) + '">' + S.esc(s.label) + '</a>' : S.esc(s.label);
    return '<li data-state="' + s.state + '"><span class="staff-check-mark" aria-hidden="true">' + mark + '</span>' +
      '<span>' + label + '<span class="sr-only"> (' + (s.state === 'done' ? 'done' : s.state === 'todo' ? 'to do' : 'with VERGO') + ')</span>' +
      (s.hint && s.state !== 'done' ? '<span class="staff-check-hint">' + S.esc(s.hint) + '</span>' : '') + '</span></li>';
  }

  function renderReadiness(data) {
    if (!data || !data.isStaff) return;
    var steps = data.steps || [];
    var todo = steps.filter(function (s) { return s.state === 'todo'; });
    var office = steps.filter(function (s) { return s.state === 'office'; });
    var done = steps.filter(function (s) { return s.state === 'done'; });
    var box = $('readiness');

    if (data.ready) {
      $('readinessTitle').textContent = 'You are ready to work';
      $('readinessLede').textContent = 'Everything is in place, so we can book you onto shifts.';
      $('readinessSteps').innerHTML = '';
    } else if (todo.length) {
      $('readinessTitle').textContent = plural(todo.length, 'thing', 'things') + ' to do before we can book you';
      $('readinessLede').textContent = office.length ? 'The rest is with us.' : '';
      $('readinessSteps').innerHTML = todo.map(stepHtml).join('');
    } else {
      $('readinessTitle').textContent = 'Getting you ready to work';
      $('readinessLede').textContent = 'The rest is with us. We will be in touch about ' + (office.length === 1 ? 'it' : 'them') + '.';
      $('readinessSteps').innerHTML = office.map(stepHtml).join('');
      office = [];
    }
    var rest = office.concat(done);
    if (rest.length) {
      $('readinessMoreLabel').textContent = data.ready
        ? 'Your checklist'
        : [office.length ? office.length + ' with us' : '', done.length ? done.length + ' done' : ''].filter(Boolean).join(', ');
      $('readinessRest').innerHTML = rest.map(stepHtml).join('');
      $('readinessMore').hidden = false;
    }
    box.dataset.ready = data.ready ? 'yes' : 'no';
    box.hidden = false;
    // Not ready, things to do and no shift booked: the checklist is what matters, so it goes above the empty next shift.
    if (!data.ready && todo.length) {
      hasNextShift.then(function (yes) { if (!yes) $('overviewBody').insertBefore(box, $('nextBlock')); });
    }
    renderTerms(data.terms);
  }

  /** Your pay and terms: lines the server builds from config and Ops > Settings. */
  function renderTerms(terms) {
    if (!terms || !terms.lines || !terms.lines.length) return;
    $('termsList').innerHTML = terms.lines.map(function (l) {
      return '<li data-key="' + S.esc(l.key) + '">' + S.esc(l.text) + '</li>';
    }).join('');
    $('terms').hidden = false;
  }

  S.request('GET', '/api/v1/user/readiness')
    .then(function (r) { if (r.status === 200) renderReadiness(r.body.data); })
    .catch(function () {});

  // ── Training: one line and the next course, until all are passed ───────
  S.request('GET', '/api/v1/user/training')
    .then(function (r) {
      var d = r.status === 200 && r.body.data;
      if (!d || !d.total || d.passed === d.total) return;
      var next = d.courses.filter(function (c) { return c.key === d.next; })[0];
      if (!next) return;
      $('trainingLine').innerHTML = S.esc(d.passed + ' of ' + d.total + ' courses passed. Next: ' + next.title + ', about ' + next.minutes + ' minutes.') +
        ' <a href="/staff/training">All courses</a>';
      $('trainingActions').innerHTML = '<a class="btn btn-primary" href="/staff/training/' + S.esc(next.key) + '">' + (next.status === 'new' ? 'Start' : 'Take it again') + '</a>';
      $('trainingCard').hidden = false;
    })
    .catch(function () {});

  // ── More work: applications in one line, then a few new jobs ───────────
  Promise.all([
    S.request('GET', '/api/v1/job-applications/mine'),
    S.request('GET', '/api/v1/jobs?limit=10')
  ]).then(function (out) {
    var apps = (out[0].status === 200 && out[0].body.applications) || [];
    var jobs = (out[1].status === 200 && out[1].body.data && out[1].body.data.jobs) || [];
    var open = apps.filter(function (a) { return a.status === 'PENDING' || a.status === 'REVIEWED' || a.status === 'SHORTLISTED'; });
    if (open.length) {
      $('applicationsSummary').innerHTML = S.esc(plural(open.length, 'application', 'applications') + ' waiting for a decision.') +
        ' <a href="/staff/applications">See my applications</a>';
      $('applicationsSummary').hidden = false;
    }
    var appliedTo = {};
    apps.forEach(function (a) { appliedTo[a.jobId] = true; });
    var fresh = jobs.filter(function (j) { return !appliedTo[j.id]; }).slice(0, 3);
    $('newJobs').innerHTML = fresh.map(function (j) {
      return '<li class="staff-item"><h3><a href="/staff/jobs">' + S.esc(j.title) + '</a></h3>' + S.jobSummary(j) + '</li>';
    }).join('');
    $('workBlock').hidden = false;
  }).catch(function () {});
})();
