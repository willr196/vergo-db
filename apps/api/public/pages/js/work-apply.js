(function () {
  'use strict';

  var form = document.getElementById('applyForm');
  if (!form) return;

  // Toggle experience dropdown when role checkbox is ticked
  function toggleExperience(checkbox) {
    var row = checkbox.closest('.role-row');
    var select = row.querySelector('.experience-select');
    if (checkbox.checked) {
      select.disabled = false;
    } else {
      select.disabled = true;
      select.value = '';
    }
  }

  document.querySelectorAll('input[name="roles"]').forEach(function (checkbox) {
    checkbox.addEventListener('change', function () { toggleExperience(checkbox); });
    toggleExperience(checkbox);
  });

  /** An applicant id when no CV upload gave one (the server takes a UUID). */
  function newApplicantId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function getRolesWithExperience() {
    var roles = [];
    document.querySelectorAll('input[name="roles"]:checked').forEach(function (checkbox) {
      var roleName = checkbox.value;
      var select = document.querySelector('.experience-select[data-role="' + roleName + '"]');
      var experience = select ? select.value : '';
      roles.push({ role: roleName, experienceLevel: experience });
    });
    return roles;
  }

  var UPLOADED_CV_STORAGE_KEY = 'vergo_uploaded_cv';
  var UPLOADED_CV_TTL_MS = 10 * 60 * 1000;

  var uploadedCvData = null;
  var cvUploadInFlight = false;
  var cvUploadToken = 0;
  var selectedCvFile = null;

  function persistUploadedCvData(data) {
    try {
      if (!data) {
        sessionStorage.removeItem(UPLOADED_CV_STORAGE_KEY);
        return;
      }
      sessionStorage.setItem(UPLOADED_CV_STORAGE_KEY, JSON.stringify(Object.assign({}, data, { storedAt: Date.now() })));
    } catch (_error) {
      // Ignore storage failures; in-memory state still supports submission.
    }
  }

  function getCvFileInput() {
    return document.getElementById('cvFile');
  }

  function syncCvFileRequirement() {
    var input = getCvFileInput();
    if (!input) return;
    input.required = !uploadedCvData && !selectedCvFile;
  }

  function clearUploadedCvData() {
    uploadedCvData = null;
    persistUploadedCvData(null);
    syncCvFileRequirement();
  }

  function clearSelectedCvFile() {
    selectedCvFile = null;
  }

  function restoreSelectedCvFile() {
    var input = getCvFileInput();
    if (!input || !selectedCvFile || (input.files && input.files.length)) return;
    if (typeof DataTransfer !== 'function') return;
    try {
      var transfer = new DataTransfer();
      transfer.items.add(selectedCvFile);
      input.files = transfer.files;
    } catch (_error) {
      // Best-effort only; submission still works from in-memory upload state.
    }
  }

  function formatFileSize(bytes) {
    if (!isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  function buildUploadedCvMessage(data) {
    var fileName = (data && data.cvOriginalName) || 'Uploaded CV';
    var sizeLabel = formatFileSize(Number((data && data.cvFileSize) || 0));
    return sizeLabel ? 'CV ready: ' + fileName + ' (' + sizeLabel + ')' : 'CV ready: ' + fileName;
  }

  function showUploadStatus(message, state) {
    var statusEl = document.getElementById('uploadStatus');
    statusEl.textContent = message;
    statusEl.dataset.state = state;
  }

  function setUploadedCvData(data) {
    uploadedCvData = data;
    persistUploadedCvData(data);
    syncCvFileRequirement();
    restoreSelectedCvFile();
    showUploadStatus(buildUploadedCvMessage(data), 'success');
  }

  function restoreUploadedCvData() {
    try {
      var raw = sessionStorage.getItem(UPLOADED_CV_STORAGE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      var storedAt = Number(parsed.storedAt || 0);
      if (!storedAt || (Date.now() - storedAt) > UPLOADED_CV_TTL_MS) {
        sessionStorage.removeItem(UPLOADED_CV_STORAGE_KEY);
        return;
      }
      uploadedCvData = {
        applicantId: parsed.applicantId,
        cvKey: parsed.cvKey,
        cvOriginalName: parsed.cvOriginalName,
        cvFileSize: Number(parsed.cvFileSize || 0),
        cvMimeType: parsed.cvMimeType
      };
      syncCvFileRequirement();
      showUploadStatus(buildUploadedCvMessage(uploadedCvData), 'success');
    } catch (_error) {
      sessionStorage.removeItem(UPLOADED_CV_STORAGE_KEY);
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('Failed to read the selected file.')); };
      reader.readAsDataURL(file);
    });
  }

  function uploadCvDirect(file) {
    showUploadStatus('Attaching CV...', 'pending');
    return readFileAsDataUrl(file).then(function (contentBase64) {
      return fetch((window.VERGO_CONFIG && window.VERGO_CONFIG.forms.applicationsDirectUploadEndpoint) || '/api/v1/applications/direct-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileType: file.type || 'application/octet-stream', contentBase64: contentBase64 })
      }).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (payload) {
          var data = payload.data || payload;
          if (!response.ok) throw new Error(data.error || 'Failed to upload file');
          return data;
        });
      });
    });
  }

  restoreUploadedCvData();

  var cvFileInput = getCvFileInput();
  syncCvFileRequirement();

  cvFileInput.addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) {
      clearSelectedCvFile();
      if (!uploadedCvData && !cvUploadInFlight) showUploadStatus('', '');
      return;
    }

    selectedCvFile = file;
    var uploadToken = ++cvUploadToken;
    cvUploadInFlight = true;
    clearUploadedCvData();

    var maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      showUploadStatus('File is too large. Maximum size is 10MB.', 'error');
      clearSelectedCvFile();
      e.target.value = '';
      clearUploadedCvData();
      cvUploadInFlight = false;
      return;
    }

    var allowedTypes = ['.pdf', '.doc', '.docx'];
    var ext = '.' + file.name.split('.').pop().toLowerCase();
    if (allowedTypes.indexOf(ext) === -1) {
      showUploadStatus('Invalid file type. Please upload a PDF, DOC, or DOCX file.', 'error');
      clearSelectedCvFile();
      e.target.value = '';
      clearUploadedCvData();
      cvUploadInFlight = false;
      return;
    }

    showUploadStatus('Preparing upload...', 'pending');

    fetch((window.VERGO_CONFIG && window.VERGO_CONFIG.forms.applicationsPresignEndpoint) || '/api/v1/applications/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, fileType: file.type || 'application/octet-stream' })
    }).then(function (presignRes) {
      if (!presignRes.ok) {
        return presignRes.json().catch(function () { return {}; }).then(function (errPayload) {
          var err = errPayload.data || errPayload;
          if (err.code === 'DIRECT_UPLOAD_REQUIRED') {
            return uploadCvDirect(file).then(function (directUpload) {
              if (uploadToken !== cvUploadToken) return null;
              return { key: directUpload.key, applicantId: directUpload.applicantId, mimeType: directUpload.fileType || file.type };
            });
          }
          throw new Error(err.error || 'Failed to prepare upload');
        });
      }
      return presignRes.json().then(function (presignPayloadRaw) {
        var presignPayload = presignPayloadRaw.data || presignPayloadRaw;
        var url = presignPayload.url;
        var key = presignPayload.key;
        var applicantId = presignPayload.applicantId;

        showUploadStatus('Uploading CV...', 'pending');

        return fetch(url, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type || 'application/octet-stream' }
        }).then(function (uploadRes) {
          if (!uploadRes.ok) throw new Error('Failed to upload file');

          showUploadStatus('Verifying file...', 'pending');
          return fetch((window.VERGO_CONFIG && window.VERGO_CONFIG.forms.applicationsVerifyUploadEndpoint) || '/api/v1/applications/verify-upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: key })
          }).then(function (verifyRes) {
            if (!verifyRes.ok) {
              return verifyRes.json().catch(function () { return {}; }).then(function (err) {
                throw new Error(err.error || 'File verification failed');
              });
            }
            return verifyRes.json().catch(function () { return {}; }).then(function (verifyPayloadRaw) {
              var verifyPayload = verifyPayloadRaw.data || verifyPayloadRaw;
              return { key: key, applicantId: applicantId, mimeType: verifyPayload.fileType || file.type };
            });
          });
        }).catch(function (uploadError) {
          showUploadStatus('Retrying upload...', 'pending');
          return uploadCvDirect(file).then(function (directUpload) {
            if (uploadToken !== cvUploadToken) return null;
            return { key: directUpload.key, applicantId: directUpload.applicantId, mimeType: directUpload.fileType || file.type };
          });
        });
      });
    }).then(function (result) {
      if (!result || uploadToken !== cvUploadToken) return;
      setUploadedCvData({
        cvKey: result.key,
        applicantId: result.applicantId,
        cvOriginalName: file.name,
        cvFileSize: file.size,
        cvMimeType: result.mimeType
      });
    }).catch(function (error) {
      if (uploadToken !== cvUploadToken) return;
      showUploadStatus(error.message || 'Failed to upload CV. Please try again.', 'error');
      clearSelectedCvFile();
      cvFileInput.value = '';
      clearUploadedCvData();
    }).finally(function () {
      if (uploadToken === cvUploadToken) {
        cvUploadInFlight = false;
        if (uploadedCvData) restoreSelectedCvFile();
      }
    });
  });

  var statusBox = document.getElementById('applyStatus');
  function showFormStatus(message, state) {
    statusBox.textContent = message;
    statusBox.dataset.state = state;
    statusBox.hidden = false;
  }

  var submitBtn = document.getElementById('applySubmit');
  var rolesError = document.getElementById('roles-error');

  /** What still needs an answer, top to bottom: [field, what to say beside it]. The form is
   *  novalidate, so every box the page calls needed is checked here, the age and privacy ticks too. */
  function findProblems() {
    var problems = [];
    var text = function (name) { return (form.elements[name].value || '').trim(); };
    if (!text('firstName')) problems.push([form.elements.firstName, 'Add your first name.']);
    if (!text('lastName')) problems.push([form.elements.lastName, 'Add your last name.']);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text('email'))) problems.push([form.elements.email, 'Add a working email address.']);
    if (!/^[0-9+()\-\s]{7,20}$/.test(text('phone'))) problems.push([form.elements.phone, 'Add a phone number.']);
    if (!text('postcode')) problems.push([form.elements.postcode, 'Add your postcode.']);
    if (!form.elements.ageConfirm.checked) problems.push([form.elements.ageConfirm, 'You need to be 18 or over. Tick to confirm.']);
    if (!form.querySelector('input[name="roles"]:checked')) {
      problems.push([form.querySelector('input[name="roles"]'), 'Tick at least one role.']);
    } else {
      var blank = Array.prototype.filter.call(form.querySelectorAll('.experience-select'), function (s) { return !s.disabled && !s.value; })[0];
      if (blank) problems.push([blank, 'Choose your experience for ' + blank.dataset.role.toLowerCase() + '.']);
    }
    // The CV is optional; one still uploading has to finish first.
    if (cvUploadInFlight) problems.push([cvFileInput, 'Your CV is still uploading. Try again in a moment.']);
    if (!form.elements.consent.checked) problems.push([form.elements.consent, 'Read the privacy notice, then tick this.']);
    return problems;
  }

  function markProblem(input, message) {
    input.setAttribute('aria-invalid', 'true');
    if (input.closest('#roles-container')) {
      rolesError.textContent = message;
      rolesError.style.display = 'block';
      return;
    }
    var wrapper = input.closest('.form-field');
    wrapper.classList.add('field-invalid');
    var msg = document.createElement('p');
    msg.className = 'field-error-message';
    msg.id = input.id + '-error';
    msg.textContent = message;
    wrapper.appendChild(msg);
    if (!input.hasAttribute('data-described')) input.setAttribute('data-described', input.getAttribute('aria-describedby') || '');
    input.setAttribute('aria-describedby', (input.getAttribute('data-described') + ' ' + msg.id).trim());
  }

  function clearProblems() {
    form.querySelectorAll('.field-invalid').forEach(function (el) { el.classList.remove('field-invalid'); });
    form.querySelectorAll('p.field-error-message').forEach(function (el) { el.remove(); });
    form.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    form.querySelectorAll('[data-described]').forEach(function (el) {
      var was = el.getAttribute('data-described');
      if (was) el.setAttribute('aria-describedby', was); else el.removeAttribute('aria-describedby');
      el.removeAttribute('data-described');
    });
    rolesError.style.display = 'none';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();

    if (form.website.value) return; // honeypot triggered, silently drop

    clearProblems();
    var problems = findProblems();
    if (problems.length) {
      problems.forEach(function (p) { markProblem(p[0], p[1]); });
      showFormStatus(problems.length === 1 ? problems[0][1] : 'A few things are missing. They are marked above.', 'error');
      problems[0][0].focus({ preventScroll: true });
      problems[0][0].scrollIntoView({ block: 'center' });
      return;
    }
    statusBox.hidden = true;
    var rolesWithExp = getRolesWithExperience();
    var postcode = form.postcode.value.trim();

    var availability = (form.availability.value || '').trim();

    var data = {
      applicantId: uploadedCvData ? uploadedCvData.applicantId : newApplicantId(),
      firstName: form.firstName.value,
      lastName: form.lastName.value,
      email: form.email.value,
      phone: form.phone.value || undefined,
      postcode: postcode,
      bio: form.bio.value || undefined,
      availability: availability || undefined,
      roles: rolesWithExp,
      cvKey: uploadedCvData ? uploadedCvData.cvKey : undefined,
      cvOriginalName: uploadedCvData ? uploadedCvData.cvOriginalName : undefined,
      cvFileSize: uploadedCvData ? uploadedCvData.cvFileSize : undefined,
      cvMimeType: uploadedCvData ? uploadedCvData.cvMimeType : undefined,
      source: 'website'
    };

    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';

    fetch((window.VERGO_CONFIG && window.VERGO_CONFIG.forms.applicationsEndpoint) || '/api/v1/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (payload) {
        if (!response.ok) throw new Error(payload.error || 'There was a problem submitting your application.');
        return payload;
      });
    }).then(function () {
      clearSelectedCvFile();
      clearUploadedCvData();
      cvFileInput.value = '';
      form.hidden = true;
      var done = document.getElementById('formSuccess');
      done.hidden = false;
      done.focus({ preventScroll: true });
      done.scrollIntoView({ block: 'center' });
    }).catch(function (error) {
      showFormStatus(error.message || 'There was a problem submitting your application. Please try again or call us.', 'error');
    }).finally(function () {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit application';
    });
  });
})();
