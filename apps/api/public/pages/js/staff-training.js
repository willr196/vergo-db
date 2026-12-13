/**
 * Staff training: /staff/training (the courses) and /staff/training/<key>
 * (one course: lessons, quiz, result, certificate). The same API as the app,
 * /api/v1/user/training; answers are marked by the server and only come back
 * after a pass. Where they got to in the lessons is kept in this browser.
 */
(function () {
  'use strict';
  var S = window.VergoStaff;
  var API = '/api/v1/user/training';

  function el(id) { return document.getElementById(id); }
  function esc(v) { return S.esc(v); }

  var STATUS = {
    passed: ['Passed', 'good'],
    outdated: ['Updated: take it again', ''],
    failed: ['Not passed yet', ''],
    'new': ['Not started', '']
  };

  // ── The list of courses ─────────────────────────────────────────────

  function renderList(d) {
    el('trPassed').textContent = d.passed;
    el('trTotal').textContent = d.total;
    el('trPassMark').textContent = d.passMark + '%';
    var bar = el('trBar');
    bar.setAttribute('aria-valuemax', d.total);
    bar.setAttribute('aria-valuenow', d.passed);
    bar.firstElementChild.style.width = (d.total ? Math.round(d.passed / d.total * 100) : 0) + '%';
    el('trainingSummary').hidden = false;

    el('courseList').innerHTML = d.courses.map(function (c) {
      var st = STATUS[c.status] || STATUS['new'];
      var action = c.status === 'passed' ? 'Look back' : c.status === 'new' ? 'Start' : 'Take it again';
      var started = c.status === 'new' && readPlace(c.key) > 0;
      if (started) action = 'Carry on';
      var detail = c.status === 'passed'
        ? 'Passed ' + S.day(c.passedAt) + ' with ' + c.passedScore + '%'
        : c.status === 'failed' ? 'Last try: ' + c.lastScore + '%'
        : c.status === 'outdated' ? 'The course has changed since you passed it'
        : c.lessons + ' lessons and ' + c.questions + ' questions';
      return '<li class="tr-course' + (c.startHere ? ' tr-course-first' : '') + (c.key === d.next ? ' tr-course-next' : '') + '" data-status="' + esc(c.status) + '">' +
        '<div class="tr-course-head">' +
          (c.startHere ? '<span class="tr-flag">Start here</span>' : '') +
          '<h3><a href="/staff/training/' + esc(c.key) + '">' + esc(c.title) + '</a></h3>' +
          S.statusTag(st[0], st[1]) +
        '</div>' +
        '<p>' + esc(c.summary) + '</p>' +
        '<p class="tr-course-meta">' + esc(c.minutes) + ' min · ' + esc(c.forWho) + '</p>' +
        '<div class="tr-course-foot"><span class="tr-course-detail">' + esc(detail) + '</span>' +
          '<a class="btn ' + (c.key === d.next ? 'btn-primary' : 'btn-secondary') + '" href="/staff/training/' + esc(c.key) + '">' + action + '</a>' +
          (c.status === 'passed' || c.status === 'outdated' ? '<a class="btn btn-quiet" href="/staff/training/' + esc(c.key) + '#certificate">Certificate</a>' : '') +
        '</div>' +
      '</li>';
    }).join('');
  }

  // ── One course ──────────────────────────────────────────────────────

  var course = null;   // the course, without answers
  var state = null;    // my state on it
  var review = null;   // answers and why, once passed
  var step = 0;        // 0..lessons-1 lessons, lessons = quiz
  var order = {};      // question id -> shuffled option indexes
  var chosen = {};     // question id -> option index

  function placeKey(key) { return 'vergo.training.' + key; }
  function readPlace(key) {
    try { return Number(window.localStorage.getItem(placeKey(key))) || 0; } catch (e) { return 0; }
  }
  function savePlace() {
    try { window.localStorage.setItem(placeKey(course.key), String(step)); } catch (e) { /* private mode */ }
  }

  function shuffle(n) {
    var a = [];
    for (var i = 0; i < n; i++) a.push(i);
    for (var j = a.length - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var t = a[j]; a[j] = a[k]; a[k] = t;
    }
    return a;
  }

  function renderSteps() {
    var n = course.lessons.length;
    var items = course.lessons.map(function (l, i) {
      var cls = i < step ? 'done' : i === step ? 'here' : '';
      return '<li class="' + cls + '"' + (i === step ? ' aria-current="step"' : '') + '><button type="button" data-goto="' + i + '" title="' + esc(l.title) + '"><span class="sr-only">Lesson ' + (i + 1) + ': ' + esc(l.title) + '</span></button></li>';
    });
    items.push('<li class="tr-step-quiz' + (step >= n ? ' here' : '') + '"' + (step >= n ? ' aria-current="step"' : '') + '><button type="button" data-goto="' + n + '">Quiz</button></li>');
    el('steps').innerHTML = items.join('');
  }

  function renderPassedBox() {
    var box = el('passedBox');
    if (!state || (state.status !== 'passed' && state.status !== 'outdated')) { box.hidden = true; return; }
    box.innerHTML = state.status === 'passed'
      ? '<p><strong>You passed this course</strong> on ' + esc(S.day(state.passedAt)) + ' with ' + esc(state.passedScore) + '%.</p>' +
        '<div class="btn-row"><button type="button" class="btn btn-secondary" data-show-cert>Certificate</button><button type="button" class="btn btn-quiet" data-goto="' + course.lessons.length + '">Look back at the answers</button></div>'
      : '<p><strong>This course has changed since you passed it</strong> on ' + esc(S.day(state.passedAt)) + '. Take the quiz again to keep it up to date.</p>' +
        '<div class="btn-row"><button type="button" class="btn btn-secondary" data-show-cert>Your earlier certificate</button></div>';
    box.hidden = false;
  }

  function renderLesson() {
    var n = course.lessons.length;
    var l = course.lessons[step];
    el('stage').innerHTML =
      '<article class="tr-lesson card">' +
        '<p class="tr-lesson-count">Lesson ' + (step + 1) + ' of ' + n + '</p>' +
        '<h2 id="lessonTitle" tabindex="-1">' + esc(l.title) + '</h2>' +
        l.body.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') +
        (l.points && l.points.length ? '<ul class="tr-points">' + l.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '') +
        '<div class="btn-row tr-nav">' +
          (step > 0 ? '<button type="button" class="btn btn-secondary" data-goto="' + (step - 1) + '">Back</button>' : '') +
          '<button type="button" class="btn btn-primary" data-goto="' + (step + 1) + '">' + (step + 1 < n ? 'Next' : 'Start the quiz') + ' <span aria-hidden="true">→</span></button>' +
        '</div>' +
      '</article>';
  }

  function renderQuiz() {
    var answers = {};
    (review || []).forEach(function (r) { answers[r.id] = r; });
    var looking = !!review;
    el('stage').innerHTML =
      '<form class="tr-quiz" id="quizForm" novalidate>' +
        '<h2 id="lessonTitle" tabindex="-1">' + (looking ? 'The answers' : 'Quiz') + '</h2>' +
        '<p class="staff-card-text">' + (looking
          ? 'You passed, so here are the answers and why.'
          : course.quiz.length + ' questions. You need ' + course.passMark + '% to pass.') + '</p>' +
        course.quiz.map(function (q, qi) {
          if (!order[q.id]) order[q.id] = shuffle(q.options.length);
          var a = answers[q.id];
          return '<fieldset class="tr-q card" data-q="' + esc(q.id) + '">' +
            '<legend><span class="tr-q-n">' + (qi + 1) + '</span> ' + esc(q.q) + '</legend>' +
            order[q.id].map(function (oi) {
              var id = 'q-' + q.id + '-' + oi;
              var right = a && a.answer === oi;
              return '<label class="tr-opt' + (right ? ' tr-opt-right' : '') + '" for="' + id + '">' +
                '<input type="radio" id="' + id + '" name="' + esc(q.id) + '" value="' + oi + '"' + (chosen[q.id] === oi ? ' checked' : '') + (looking ? ' disabled' : '') + '>' +
                '<span>' + esc(q.options[oi]) + '</span>' + (right ? '<span class="tr-opt-tag">Right answer</span>' : '') + '</label>';
            }).join('') +
            (a ? '<p class="tr-why">' + esc(a.why) + '</p>' : '') +
          '</fieldset>';
        }).join('') +
        '<div class="form-status" id="quizStatus" role="alert" hidden></div>' +
        '<div class="btn-row tr-nav">' +
          '<button type="button" class="btn btn-secondary" data-goto="' + (course.lessons.length - 1) + '">Back to the lessons</button>' +
          (looking
            ? '<a class="btn btn-primary" href="/staff/training">All courses</a>'
            : '<button type="submit" class="btn btn-primary">Send my answers</button>') +
        '</div>' +
      '</form>';
  }

  function renderResult(res) {
    var passed = res.passed;
    var wrong = res.results.filter(function (r) { return !r.correct; });
    var byId = {};
    course.quiz.forEach(function (q, i) { byId[q.id] = { q: q, n: i + 1 }; });
    el('stage').innerHTML =
      '<div class="tr-result card" data-passed="' + (passed ? 'yes' : 'no') + '">' +
        '<div class="tr-score" aria-hidden="true"><span>' + res.score + '%</span></div>' +
        '<h2 id="lessonTitle" tabindex="-1">' + (passed ? 'You passed' : 'Not this time') + '</h2>' +
        '<p>' + res.correct + ' of ' + res.total + ' right. ' + (passed
          ? (wrong.length ? 'Have a look at the ones you missed below.' : 'Every one right.')
          : 'You need ' + res.passMark + '% to pass. Go back over the lessons, then try again.') + '</p>' +
        (!passed && wrong.length ? '<p class="tr-missed-title">The ones to look at again:</p><ul class="tr-missed">' + wrong.map(function (r) {
          var x = byId[r.id];
          return '<li>' + (x ? esc(x.n + '. ' + x.q.q) : '') + '</li>';
        }).join('') + '</ul>' : '') +
        (passed && wrong.length ? '<ul class="tr-missed">' + wrong.map(function (r) {
          var x = byId[r.id];
          return '<li><strong>' + esc(x.q.q) + '</strong><br>' + esc(x.q.options[r.answer]) + '. ' + esc(r.why) + '</li>';
        }).join('') + '</ul>' : '') +
        '<div class="btn-row tr-nav">' + (passed
          ? '<button type="button" class="btn btn-primary" data-show-cert>Get your certificate</button><a class="btn btn-secondary" href="/staff/training">Next course</a>'
          : '<button type="button" class="btn btn-primary" data-goto="0">Back to the lessons</button><button type="button" class="btn btn-secondary" data-retry>Try the quiz again</button>') +
        '</div>' +
      '</div>';
  }

  function go(to) {
    var n = course.lessons.length;
    step = Math.max(0, Math.min(n, to));
    savePlace();
    renderSteps();
    if (step < n) renderLesson(); else renderQuiz();
    var h = el('lessonTitle');
    if (h) h.focus({ preventScroll: true });
    el('course').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function send(form) {
    var answers = {};
    var missing = 0;
    course.quiz.forEach(function (q) {
      var picked = form.querySelector('input[name="' + q.id + '"]:checked');
      if (picked) answers[q.id] = Number(picked.value); else missing += 1;
    });
    if (missing) {
      S.show('quizStatus', missing === 1 ? 'One question still needs an answer.' : missing + ' questions still need an answer.', 'error');
      var first = course.quiz.filter(function (q) { return answers[q.id] == null; })[0];
      var box = form.querySelector('[data-q="' + first.id + '"]');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    var button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = 'Marking…';
    S.request('POST', API + '/' + encodeURIComponent(course.key) + '/attempt', { answers: answers }).then(function (r) {
      if (r.status !== 201) {
        button.disabled = false;
        button.textContent = 'Send my answers';
        S.show('quizStatus', (r.body && r.body.error) || 'Could not send your answers. Try again.', 'error');
        return;
      }
      var res = r.body.data;
      chosen = {};
      order = {};
      if (res.passed) {
        try { window.localStorage.removeItem(placeKey(course.key)); } catch (e) { /* private mode */ }
        state = { status: 'passed', passedAt: res.at, passedScore: res.score };
        review = res.results.map(function (x) { return { id: x.id, answer: x.answer, why: x.why }; });
        renderPassedBox();
      }
      renderResult(res);
      el('lessonTitle').focus({ preventScroll: true });
      el('course').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (err) {
      if (err && err.message === 'signed-out') return;
      button.disabled = false;
      button.textContent = 'Send my answers';
      S.show('quizStatus', 'Could not send your answers. Check your connection and try again.', 'error');
    });
  }

  // ── Certificate ─────────────────────────────────────────────────────

  function showCertificate() {
    S.request('GET', API + '/' + encodeURIComponent(course.key) + '/certificate').then(function (r) {
      if (r.status !== 200) { S.show('trainingStatus', (r.body && r.body.error) || 'Could not load the certificate.', 'error'); return; }
      var c = r.body.data;
      el('certificate').innerHTML =
        '<p class="tr-cert-brand">VERGO</p>' +
        '<p class="tr-cert-kicker">Certificate of completion</p>' +
        '<p class="tr-cert-small">This is to certify that</p>' +
        '<p class="tr-cert-name">' + esc(c.name || 'VERGO staff') + '</p>' +
        '<p class="tr-cert-small">has completed the VERGO staff course</p>' +
        '<p class="tr-cert-course">' + esc(c.course) + '</p>' +
        '<dl class="tr-cert-facts">' +
          '<div><dt>Passed</dt><dd>' + esc(S.day(c.passedAt)) + '</dd></div>' +
          '<div><dt>Score</dt><dd>' + esc(c.score) + '%</dd></div>' +
          '<div><dt>Reference</dt><dd>' + esc(c.reference) + '</dd></div>' +
        '</dl>' +
        (c.current ? '' : '<p class="tr-cert-small">The course has been updated since this pass.</p>') +
        '<p class="tr-cert-foot">Vergo Ltd · vergoltd.com</p>';
      el('certWrap').hidden = false;
      el('course').hidden = true;
      document.body.classList.add('tr-printing-cert');
      el('certWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function () {});
  }

  function closeCertificate() {
    el('certWrap').hidden = true;
    el('course').hidden = false;
    document.body.classList.remove('tr-printing-cert');
    if (window.location.hash === '#certificate') window.history.replaceState(null, '', window.location.pathname);
  }

  // ── Start ───────────────────────────────────────────────────────────

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-goto],[data-show-cert],[data-close-cert],[data-print],[data-retry]');
    if (!t || !course) return;
    if (t.hasAttribute('data-goto')) go(Number(t.getAttribute('data-goto')));
    else if (t.hasAttribute('data-show-cert')) showCertificate();
    else if (t.hasAttribute('data-close-cert')) closeCertificate();
    else if (t.hasAttribute('data-print')) window.print();
    else if (t.hasAttribute('data-retry')) { review = null; go(course.lessons.length); }
  });

  document.addEventListener('submit', function (e) {
    if (e.target.id !== 'quizForm') return;
    e.preventDefault();
    send(e.target);
  });

  document.addEventListener('change', function (e) {
    if (e.target.type === 'radio' && e.target.closest('#quizForm')) chosen[e.target.name] = Number(e.target.value);
  });

  if (document.querySelector('[data-training-list]')) {
    S.request('GET', API).then(function (r) {
      if (r.status === 200) renderList(r.body.data);
      else S.show('trainingStatus', 'Could not load your courses. Refresh to try again.', 'error');
    }).catch(function (err) {
      if (err && err.message !== 'signed-out') S.show('trainingStatus', 'Could not load your courses. Refresh to try again.', 'error');
    });
    return;
  }

  var hero = document.querySelector('[data-course]');
  if (!hero) return;
  var key = hero.getAttribute('data-course');
  S.request('GET', API + '/' + encodeURIComponent(key)).then(function (r) {
    if (r.status !== 200) { el('stage').innerHTML = '<p class="staff-empty">Could not load this course. <a href="/staff/training">Back to my training</a>.</p>'; return; }
    course = r.body.data.course;
    state = r.body.data.state;
    review = r.body.data.review;
    el('courseMeta').textContent = course.minutes + ' min · ' + course.lessons.length + ' lessons · ' + course.quiz.length + ' questions · ' + course.forWho;
    renderPassedBox();
    if (window.location.hash === '#certificate' && (state.status === 'passed' || state.status === 'outdated')) {
      step = 0;
      renderSteps();
      renderLesson();
      showCertificate();
      return;
    }
    step = Math.min(readPlace(course.key), course.lessons.length);
    renderSteps();
    if (step < course.lessons.length) renderLesson(); else renderQuiz();
  }).catch(function (err) {
    if (err && err.message !== 'signed-out') el('stage').innerHTML = '<p class="staff-empty">Could not load this course. Refresh to try again.</p>';
  });
})();
