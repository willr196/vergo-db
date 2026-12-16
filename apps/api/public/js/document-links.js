/**
 * Secure document link pages (/d/<token>): acknowledge the KID, sign the
 * worker agreement, accept the Terms of Business. Each form posts JSON to
 * its data-action and reloads to show the recorded result.
 *
 * The agreement's Sign button stays off until the worker has scrolled to the
 * end of the agreement and filled in the address, the tick and their name.
 * The 48-hour opt-out is a separate tick and never needed.
 */
(function () {
  'use strict';

  document.querySelectorAll('form[data-sign]').forEach(function (form) {
    var card = form.closest('.card');
    var doc = card && card.querySelector('.doc');
    var end = doc && doc.querySelector('.doc-end');
    var hint = form.querySelector('[data-scroll-hint]');
    var button = form.querySelector('button[type=submit]');
    var read = !end;
    function update() {
      var filled = form.elements.agree.checked && form.elements.typedName.value.trim().length >= 2 && form.elements.address.value.trim().length >= 8;
      button.disabled = !(read && filled);
      if (hint) hint.hidden = read;
    }
    if (end && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (entries, observer) {
        if (entries.some(function (e) { return e.isIntersecting; })) { read = true; observer.disconnect(); update(); }
      }, { root: doc, threshold: 0 }).observe(end);
    } else if (doc) {
      doc.addEventListener('scroll', function () { if (doc.scrollTop + doc.clientHeight >= doc.scrollHeight - 8) { read = true; update(); } });
    }
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    update();
  });

  document.querySelectorAll('form[data-action]').forEach(function (form) {
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var msg = form.querySelector('.msg');
      var button = form.querySelector('button[type=submit]');
      var body = {};
      form.querySelectorAll('input[name], textarea[name]').forEach(function (input) {
        if (input.type === 'checkbox') body[input.name] = input.checked;
        else body[input.name] = input.value.trim();
      });
      if (msg) msg.textContent = '';
      if (button) button.disabled = true;
      try {
        var res = await fetch(form.dataset.action, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        var payload = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(payload.error || 'Something went wrong. Please try again.');
        location.reload();
      } catch (err) {
        if (msg) msg.textContent = err.message;
        if (button) button.disabled = false;
      }
    });
  });

  // ── Documents we asked for: send each file, then say it is all sent ──────

  var MAX_BYTES = 10 * 1024 * 1024;

  function readAsDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(new Error('Could not read that file. Try choosing it again.')); };
      reader.readAsDataURL(blob);
    });
  }

  /** Big phone photos are shrunk to a sharp, readable size before they go, so they send on mobile data. */
  function shrink(file) {
    if (!/^image\/(jpeg|png)$/.test(file.type) || file.size < 3 * 1024 * 1024) return Promise.resolve(file);
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) { resolve(blob && blob.size < file.size ? blob : file); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  async function postJson(url, body) {
    var res = await fetch(url, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    var payload = await res.json().catch(function () { return {}; });
    if (res.status === 413) throw new Error('That file is too big to send. Try a photo instead, or a smaller PDF.');
    if (!res.ok) throw new Error(payload.error || 'Something went wrong. Please try again.');
    return payload;
  }

  document.querySelectorAll('form[data-request]').forEach(function (form) {
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var msg = form.querySelector('.msg');
      var button = form.querySelector('button[type=submit]');
      var files = Array.prototype.slice.call(form.elements.files.files || []);
      var shareCode = form.elements.shareCode ? form.elements.shareCode.value.trim() : '';
      var dateOfBirth = form.elements.dateOfBirth ? form.elements.dateOfBirth.value : '';
      var note = form.elements.note.value.trim();
      var alreadySent = form.closest('.card').querySelectorAll('li.ok').length;
      msg.textContent = '';
      if (!files.length && !shareCode && !note && !alreadySent) {
        msg.textContent = form.dataset.kind === 'rtw'
          ? 'Choose a photo or PDF, or enter your share code and date of birth.'
          : 'Choose a photo or PDF to send.';
        return;
      }
      if (shareCode && !dateOfBirth) { msg.textContent = 'Add your date of birth with your share code.'; return; }
      button.disabled = true;
      try {
        for (var i = 0; i < files.length; i++) {
          msg.textContent = 'Sending ' + (files.length > 1 ? (i + 1) + ' of ' + files.length : 'your file') + '…';
          var blob = await shrink(files[i]);
          if (blob.size > MAX_BYTES) throw new Error(files[i].name + ' is over 10MB. Try a photo instead, or a smaller PDF.');
          await postJson(form.dataset.request + '/files', { fileName: files[i].name, dataBase64: await readAsDataUrl(blob) });
        }
        msg.textContent = 'Nearly done…';
        await postJson(form.dataset.request + '/submit', { note: note || null, shareCode: shareCode || null, dateOfBirth: dateOfBirth || null });
        location.reload();
      } catch (err) {
        msg.textContent = err.message;
        button.disabled = false;
      }
    });
  });
})();
