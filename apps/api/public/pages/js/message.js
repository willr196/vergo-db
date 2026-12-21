/* /message: one box to our inbox. Posts to /api/v1/quotes as an ENQUIRY with
 * source MESSAGE: the message and a way of replying are required. The reply
 * field takes an email or a phone number and is sent as whichever it looks like. */
(function () {
  'use strict';

  var form = document.getElementById('messageForm');
  if (!form) return;

  var sendBtn = document.getElementById('messageSend');
  var statusBox = document.getElementById('messageStatus');
  var sending = false;
  // A label from the link that sent them ("Regular staff"), never personal data.
  var context = '';
  try { context = (new URLSearchParams(window.location.search).get('context') || '').replace(/[^\w\s'·-]/g, '').trim().slice(0, 60); } catch (e) { /* ignore */ }
  // An empty box is the hardest thing on the page: say what's enough to start.
  if (/^regular staff$/i.test(context)) {
    document.getElementById('messageHint').textContent = 'A rough idea is plenty: which roles, which days and where.';
  }

  function showStatus(message, state) {
    statusBox.textContent = message;
    statusBox.dataset.state = state;
    statusBox.hidden = false;
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (sending) return;
    if (form.elements.website.value) return; // honeypot: drop it quietly

    var message = form.elements.message.value.trim();
    var reply = form.elements.reply.value.trim();
    var email;
    var phone;
    if (reply.indexOf('@') >= 0) email = reply;
    else if (reply) phone = reply;

    var problem = message.length < 2 ? 'Write your message first.'
      : !email && !phone ? 'Add an email or phone number so we can reply.'
      : email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "That email address doesn't look right."
      : phone && !/^[0-9+()\-\s]{7,20}$/.test(phone) ? "That phone number doesn't look right."
      : null;
    if (problem) {
      showStatus(problem, 'error');
      (message.length < 2 ? form.elements.message : form.elements.reply).focus();
      return;
    }

    sending = true;
    sendBtn.disabled = true;
    var label = sendBtn.textContent;
    sendBtn.textContent = 'Sending…';
    statusBox.hidden = true;

    var payload = { intent: 'ENQUIRY', source: 'MESSAGE', message: message, email: email, phone: phone, honeypot: '' };
    if (context) payload.context = context;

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
          showStatus(result.status === 429
            ? 'Too many messages from here in a short time. Please email us instead.'
            : (result.body && typeof result.body.error === 'string' && result.status !== 400)
              ? result.body.error
              : 'Something went wrong sending that. Please email us instead.', 'error');
          return;
        }
        form.reset();
        var terms = (window.VERGO_CONFIG && window.VERGO_CONFIG.terms) || {};
        showStatus('Thanks, we\'ve got it. ' + (terms.replyTime ? 'We\'ll reply ' + terms.replyTime + '.' : 'We\'ll be in touch soon.'), 'success');
        statusBox.setAttribute('tabindex', '-1');
        statusBox.focus();
      })
      .catch(function () {
        showStatus('Something went wrong sending that. Please email us instead.', 'error');
      })
      .finally(function () {
        sending = false;
        sendBtn.disabled = false;
        sendBtn.textContent = label;
      });
  });
})();
