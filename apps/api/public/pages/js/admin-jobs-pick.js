/**
 * Admin > Jobs, the job form: "Who sees it" while posting. Everyone on the job
 * board, or only the staff ticked here. It is saved with the job itself
 * (POST/PATCH /api/v1/jobs with `audience`), so a job for picked staff is
 * never on the open board, not even for the moment between two saves.
 *
 * The "Who sees it" button on each job row (admin-jobs-audience.js) is the
 * same setting with more filters; both go through lib/jobAudience.ts.
 *
 * window.JobFormAudience: reset() for a new job, loadForJob(id) when editing,
 * read() -> { audience } | { error } | {} (nothing to send).
 */
(function () {
  'use strict';

  var root = document.getElementById('jf-aud');
  if (!root) return;
  var state = { mode: 'all', picked: {}, staff: [], roles: null, touched: false, editing: false, loadedFor: null };
  var timer = null;
  var seq = 0;

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function form() { return document.getElementById('job-form'); }
  function count() { return Object.keys(state.picked).length; }

  function setMode(mode) {
    state.mode = mode;
    root.querySelector('input[name="audMode"][value="' + mode + '"]').checked = true;
    $('jf-aud-picker').classList.toggle('d-none', mode !== 'picked');
    if (mode === 'picked' && !state.staff.length) loadStaff();
    renderCount();
  }

  function renderCount() {
    var n = count();
    var draft = form().status.value === 'DRAFT';
    $('jf-aud-count').textContent = state.mode === 'picked'
      ? n + (n === 1 ? ' person' : ' people') + ' picked. Only they will see this job' + (draft ? ', once it is published.' : '.')
      : '';
  }

  async function loadStaff() {
    var mine = ++seq;
    var p = new URLSearchParams();
    var search = $('jf-aud-search').value.trim();
    var role = $('jf-aud-role').value;
    if (search) p.set('search', search);
    if (role) p.set('role', role);
    var date = form().eventDate.value;
    if (date) p.set('eventDate', date);
    $('jf-aud-list').innerHTML = '<p class="text-muted fs-sm" style="padding:8px">Loading staff…</p>';
    try {
      var res = await fetch('/api/v1/admin/matching/audience/staff?' + p.toString(), { credentials: 'include' });
      var body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not load staff');
      if (mine !== seq) return;
      state.staff = body.data.staff;
      if (!state.roles) {
        state.roles = body.data.roles;
        $('jf-aud-role').innerHTML = '<option value="">Any role</option>' + state.roles.map(function (r) { return '<option>' + esc(r) + '</option>'; }).join('');
      }
      renderList();
    } catch (err) {
      $('jf-aud-list').innerHTML = '<p class="text-muted fs-sm" style="padding:8px">' + esc(err.message) + '</p>';
    }
  }

  function renderList() {
    if (!state.staff.length) {
      $('jf-aud-list').innerHTML = '<p class="text-muted fs-sm" style="padding:8px">No active staff match.</p>';
      return;
    }
    $('jf-aud-list').innerHTML = state.staff.map(function (s) {
      var bits = [];
      if (s.roles.length) bits.push(s.roles.join(', '));
      if (s.postcode) bits.push(s.postcode);
      if (s.rating) bits.push('★ ' + s.rating);
      if (s.freeOnDay) bits.push('Free that day');
      return '<label class="aud-row"><input type="checkbox" data-jf-aud="' + esc(s.id) + '"' + (state.picked[s.id] ? ' checked' : '') + '>'
        + '<span><strong>' + esc(s.name) + '</strong><small>' + esc(bits.join(' · ')) + '</small></span></label>';
    }).join('');
  }

  function clearFields() {
    $('jf-aud-search').value = '';
    $('jf-aud-role').value = '';
    $('jf-aud-note').value = '';
    $('jf-aud-notify').checked = true;
  }

  window.JobFormAudience = {
    reset: function () {
      state = { mode: 'all', picked: {}, staff: [], roles: state.roles, touched: false, editing: false, loadedFor: null };
      clearFields();
      setMode('all');
    },
    loadForJob: async function (jobId) {
      state = { mode: 'all', picked: {}, staff: [], roles: state.roles, touched: false, editing: true, loadedFor: null };
      clearFields();
      setMode('all');
      try {
        var res = await fetch('/api/v1/admin/matching/' + encodeURIComponent(jobId) + '/audience', { credentials: 'include' });
        var body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Could not load who sees this job');
        body.data.invitedIds.forEach(function (id) { state.picked[id] = true; });
        state.loadedFor = jobId;
        if (body.data.job.inviteOnly) setMode('picked');
        else renderCount();
      } catch (err) {
        $('jf-aud-count').textContent = err.message;
      }
    },
    /** What to send with the job, or why it cannot be saved. */
    read: function () {
      // Editing and untouched: leave the setting as it is (it may have been changed in "Who sees it").
      if (state.editing && !state.touched) return {};
      if (state.editing && !state.loadedFor) return {};
      if (state.mode === 'all' && !state.editing) return {};
      var ids = Object.keys(state.picked);
      if (state.mode === 'picked' && !ids.length) return { error: 'Pick at least one person under "Who sees it", or show the job to everyone.' };
      var note = $('jf-aud-note').value.trim();
      return { audience: { inviteOnly: state.mode === 'picked', userIds: ids, notify: $('jf-aud-notify').checked, note: note || undefined } };
    },
  };

  root.addEventListener('change', function (e) {
    if (e.target.name === 'audMode') { state.touched = true; return setMode(e.target.value); }
    var box = e.target.closest('[data-jf-aud]');
    if (box) {
      state.touched = true;
      if (box.checked) state.picked[box.getAttribute('data-jf-aud')] = true;
      else delete state.picked[box.getAttribute('data-jf-aud')];
      return renderCount();
    }
    if (e.target.id === 'jf-aud-role') loadStaff();
  });
  root.addEventListener('input', function (e) {
    if (e.target.id !== 'jf-aud-search') return;
    clearTimeout(timer);
    timer = setTimeout(loadStaff, 300);
  });
  root.addEventListener('click', function (e) {
    if (e.target.closest('#jf-aud-all')) {
      state.touched = true;
      state.staff.forEach(function (s) { state.picked[s.id] = true; });
      renderList(); renderCount();
    }
    if (e.target.closest('#jf-aud-none')) {
      state.touched = true;
      state.staff.forEach(function (s) { delete state.picked[s.id]; });
      renderList(); renderCount();
    }
  });
  // The "once it is published" wording follows the status picked in the form.
  document.getElementById('job-status').addEventListener('change', renderCount);
})();
