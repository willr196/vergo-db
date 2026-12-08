let jobs = [];
    let jobsTotal = 0;
    // No column picked: the API's order (soonest still to come first, then
    // undated, then past). A header click sorts by that column; again flips it.
    let sort = { col: null, dir: 'asc' };
    let roles = [];
    let editingId = null;
    let pendingCount = 0;
    
    // Load roles
    async function loadRoles() {
      try {
        const res = await fetch('/api/v1/jobs/meta/roles', { credentials: 'include' });
        const payload = await res.json();
        roles = payload.data ?? payload;
        
        const select = document.getElementById('role-select');
        select.innerHTML = '<option value="">Select role...</option>';
        roles.forEach(role => {
          select.innerHTML += `<option value="${role.id}">${escapeHtml(role.name)}</option>`;
        });
        
        if (roles.length === 0) {
          showAlert('No roles found. Please seed your roles first.', 'error');
        }
      } catch (err) {
        console.error('Failed to load roles:', err);
      }
    }
    
    // Load jobs
    async function loadJobs() {
      const status = document.getElementById('filter-status').value;
      const type = document.getElementById('filter-type').value;

      // The most the API gives in one go, so sorting and the Board filter work
      // over the whole list rather than one page of it.
      const params = new URLSearchParams({ limit: '100' });
      if (status) params.append('status', status);
      if (type) params.append('type', type);
      
      try {
        const res = await fetch(`/api/v1/jobs/admin/list?${params}`, { credentials: 'include' });
        const payload = await res.json();
        const data = payload.data ?? payload;
        jobs = data.jobs || [];
        jobsTotal = data.pagination ? data.pagination.total : jobs.length;

        // Count pending jobs
        pendingCount = jobs.filter(j => j.status === 'PENDING').length;
        updatePendingBanner();
        
        renderTable();
      } catch (err) {
        console.error('Failed to load jobs:', err);
        document.getElementById('jobs-table').innerHTML = '<tr><td colspan="8" class="empty-state">Failed to load jobs</td></tr>';
      }
    }
    
    // Update pending banner
    function updatePendingBanner() {
      const banner = document.getElementById('pending-banner');
      const countEl = document.getElementById('pending-count');
      
      if (pendingCount > 0) {
        banner.classList.remove('hidden');
        countEl.textContent = pendingCount;
      } else {
        banner.classList.add('hidden');
      }
    }
    
    // Filter to pending jobs
    function filterPending() {
      document.getElementById('filter-status').value = 'PENDING';
      loadJobs();
    }
    
    // Board: "on the board" is published in the app (workers can see and
    // apply); "to add" is a draft not in the app yet. The Scheduling options
    // are whether the job is on the VERGO Scheduling board.
    const BOARD_FILTERS = {
      'in-app': (job) => job.status === 'OPEN' || job.status === 'FILLED',
      'to-add': (job) => job.status === 'DRAFT',
      'sched': (job) => Boolean(job.schedSynced),
      'not-sched': (job) => !job.schedSynced,
      'ops': (job) => Boolean(job.opsSynced),
    };

    const STATUS_ORDER = { PENDING: 0, DRAFT: 1, OPEN: 2, FILLED: 3, CLOSED: 4 };

    function companyOf(job) {
      return job.companyName || (job.type === 'INTERNAL' ? 'VERGO' : '');
    }

    // Blank values (no date, no pay) always sort last, whichever way round.
    function sortValue(job) {
      const staffing = job.staffing || {};
      switch (sort.col) {
        case 'title': return (job.title || '').toLowerCase();
        case 'company': return companyOf(job).toLowerCase() || null;
        case 'date': return staffing.firstDate || (job.eventDate ? String(job.eventDate).slice(0, 10) : null);
        case 'pay': return job.payRate != null && job.payRate !== '' ? Number(job.payRate) : null;
        case 'apps': return job._count?.applications || 0;
        // Share of places filled, then how many places, so 0/10 sits below 0/1.
        case 'staffed': return staffing.slots ? staffing.filled / staffing.slots + staffing.slots / 1e6 : null;
        case 'status': return STATUS_ORDER[job.status] ?? 9;
        default: return 0;
      }
    }

    function visibleJobs() {
      const board = document.getElementById('filter-board')?.value;
      let list = board && BOARD_FILTERS[board] ? jobs.filter(BOARD_FILTERS[board]) : jobs.slice();
      if (sort.col) {
        list = list
          .map((job, i) => ({ job, i, v: sortValue(job) }))
          .sort((a, b) => {
            if (a.v == null && b.v == null) return a.i - b.i;
            if (a.v == null) return 1;
            if (b.v == null) return -1;
            const c = a.v < b.v ? -1 : a.v > b.v ? 1 : 0;
            return (sort.dir === 'asc' ? c : -c) || a.i - b.i;
          })
          .map((x) => x.job);
      }
      return list;
    }

    function renderSortHeaders() {
      document.querySelectorAll('th[data-sort]').forEach((th) => {
        const on = th.dataset.sort === sort.col;
        th.classList.toggle('sorted', on);
        th.setAttribute('aria-sort', on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
        const icon = th.querySelector('.sort-icon');
        if (icon) icon.innerHTML = on ? (sort.dir === 'asc' ? '&#9650;' : '&#9660;') : '&#8597;';
      });
    }

    // Render table
    function renderTable() {
      const tbody = document.getElementById('jobs-table');
      const list = visibleJobs();
      renderSortHeaders();

      const count = document.getElementById('jobs-count');
      if (count) {
        count.textContent = jobs.length === 0 ? ''
          : `${list.length} job${list.length === 1 ? '' : 's'}`
            + (list.length !== jobs.length ? ` of ${jobs.length}` : '')
            + (jobsTotal > jobs.length ? ` (the first ${jobs.length} of ${jobsTotal}: narrow it with Status or Type to see the rest)` : '');
      }

      if (jobs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state"><h3>No jobs yet</h3><p>Click "Add job" to create your first listing</p></td></tr>';
        return;
      }
      if (list.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">No jobs match this filter</td></tr>';
        return;
      }

      tbody.innerHTML = list.map(job => {
        const staffing = job.staffing || { dayCount: 0, slots: 0, filled: 0, fullyStaffed: false };
        const date = staffing.dayCount > 1
          ? `${JobStaffing.formatDayShort(staffing.firstDate)} – ${JobStaffing.formatDayShort(staffing.lastDate)}`
          : job.eventDate
            ? new Date(job.eventDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
            : '-';

        // Day-slots, not people: a 3-day job needing 4 heads a day is 12 slots.
        const staffedCell = staffing.dayCount === 0
          ? '<span class="text-muted">No days</span>'
          : `<span class="badge badge-${staffing.fullyStaffed ? 'success' : 'warning'}">${staffing.filled}/${staffing.slots}</span>`
            + ` <span class="text-muted fs-sm">${staffing.dayCount}d</span>`;
        
        const pay = job.payRate 
          ? `£${Number(job.payRate).toFixed(0)}/${job.payType === 'HOURLY' ? 'hr' : job.payType === 'DAILY' ? 'day' : 'fee'}`
          : '-';
        
        const roleName = job.role?.name || 'Unknown';
        const companyDisplay = job.companyName || (job.type === 'INTERNAL' ? 'VERGO' : '-');
        const posterEmail = job.posterEmail ? `<span class="poster-email">${escapeHtml(job.posterEmail)}</span>` : '';

        // Determine which action buttons to show
        let actionButtons = '';

        if (job.status === 'PENDING') {
          actionButtons = `
            <button type="button" class="btn btn-small btn-approve" data-action="approve-job" data-job-id="${job.id}">✓ Approve</button>
            <button type="button" class="btn btn-small btn-reject" data-action="reject-job" data-job-id="${job.id}">✗ Reject</button>
            <button type="button" class="btn btn-small btn-edit" data-action="edit-job" data-job-id="${job.id}">Edit</button>
          `;
        } else if (job.schedSynced || job.opsSynced) {
          // A VERGO Scheduling job, or one posted from an Ops booking: the board
          // or Ops owns its days and crew, so it is published or closed here,
          // never deleted.
          const live = job.status === 'OPEN' || job.status === 'FILLED';
          actionButtons = `
            <button type="button" class="btn btn-small btn-primary" data-action="open-staffing" data-job-id="${job.id}">Staffing</button>
            <button type="button" class="btn btn-small btn-ghost" data-action="open-audience" data-job-id="${job.id}">Who sees it</button>
            <button type="button" class="btn btn-small ${live ? 'btn-ghost' : 'btn-approve'}" data-action="${live ? 'unpublish-job' : 'publish-job'}" data-job-id="${job.id}">${live ? 'Unpublish' : 'Publish'}</button>
            <button type="button" class="btn btn-small btn-edit" data-action="edit-job" data-job-id="${job.id}">Edit</button>
          `;
        } else {
          actionButtons = `
            ${job.status === 'DRAFT' ? `<button type="button" class="btn btn-small btn-approve" data-action="publish-job" data-job-id="${job.id}">Publish</button>` : ''}
            <button type="button" class="btn btn-small btn-primary" data-action="open-staffing" data-job-id="${job.id}">Staffing</button>
            <button type="button" class="btn btn-small btn-ghost" data-action="open-audience" data-job-id="${job.id}">Who sees it</button>
            <button type="button" class="btn btn-small btn-edit" data-action="edit-job" data-job-id="${job.id}">Edit</button>
            <button type="button" class="btn btn-small btn-delete" data-action="delete-job" data-job-id="${job.id}">Delete</button>
          `;
        }

        const sched = job.scheduling;
        const ops = job.ops;
        const schedTag = sched
          ? `<a class="sched-tag" href="/scheduling/#/jobs/${encodeURIComponent(sched.schedJobId || '')}" title="Open on VERGO Scheduling">🗓️ ${escapeHtml(sched.reference || 'Scheduling')}${sched.days > 1 ? ` · ${sched.days} days` : ''}</a>`
          : ops
          ? `<a class="sched-tag" href="/ops#/booking/${encodeURIComponent(ops.bookingId || '')}" title="Open the Ops booking">Ops ${escapeHtml(ops.reference || 'booking')}${ops.days > 1 ? ` · ${ops.days} days` : ''}</a>`
          : '';
        const statusLabel = { DRAFT: 'Draft · not in app', OPEN: 'Published', FILLED: 'Filled', CLOSED: 'Closed', PENDING: 'Pending' }[job.status] || job.status;

        return `
          <tr>
            <td class="job-title-cell">
              <strong><button type="button" class="applicant-link" data-action="open-staffing" data-job-id="${job.id}" title="Open staffing for this job">${escapeHtml(job.title)}</button></strong>
              <span>${escapeHtml(roleName)}</span>
              ${job.inviteOnly ? '<span class="job-scope" title="Only the staff picked under Who sees it">🔒 Selected staff only</span>' : ''}
              ${schedTag}
            </td>
            <td>
              ${escapeHtml(companyDisplay)}
              ${posterEmail}
            </td>
            <td>${date}</td>
            <td class="hide-mobile">${pay}</td>
            <td class="hide-mobile">${job._count?.applications || 0}</td>
            <td>${staffedCell}</td>
            <td><span class="status status-${job.status.toLowerCase()}">${escapeHtml(statusLabel)}</span></td>
            <td class="actions">${actionButtons}</td>
          </tr>
        `;
      }).join('');
    }
    
    // On a VERGO Scheduling job, dates, times, venue, client and headcount are
    // changed on the board. Here they show, greyed, with the way there.
    // On a listing posted from an Ops booking, the same apart from the title,
    // plus the pay: the role's pay rate in Ops.
    const SCHEDULING_FIELDS = ['title', 'type', 'companyName', 'venue', 'eventDate', 'eventEndDate', 'shiftStart', 'shiftEnd', 'staffNeeded'];
    const OPS_FIELDS = ['type', 'companyName', 'venue', 'eventDate', 'eventEndDate', 'shiftStart', 'shiftEnd', 'staffNeeded', 'payRate', 'payType'];
    function lockSchedulingFields(job) {
      const form = document.getElementById('job-form');
      const fromOps = Boolean(job && job.opsSynced);
      const locked = Boolean(job && (job.schedSynced || fromOps));
      const lockList = fromOps ? OPS_FIELDS : SCHEDULING_FIELDS;
      SCHEDULING_FIELDS.concat(OPS_FIELDS).forEach((name) => {
        const field = form.elements[name];
        if (field) field.disabled = locked && lockList.includes(name);
      });
      document.querySelectorAll('#day-plan input').forEach((input) => { input.disabled = locked; });
      const note = document.getElementById('sched-note');
      if (!note) return;
      if (fromOps) {
        const ops = job.ops || {};
        note.innerHTML = 'This job is posted from the Ops booking ' + escapeHtml(ops.reference || '') + '. '
          + 'Change its dates, times, venue, headcount and pay there: '
          + '<a href="/ops#/booking/' + encodeURIComponent(ops.bookingId || '') + '">open in Ops</a>. '
          + 'Here you set what workers see in the app: title, description, requirements, who sees it and whether it is published.';
        note.classList.remove('d-none');
      } else if (locked) {
        const sched = job.scheduling || {};
        note.innerHTML = 'This job is on VERGO Scheduling (' + escapeHtml(sched.reference || 'board') + '). '
          + 'Change its dates, times, venue, client and headcount there: '
          + '<a href="/scheduling/#/jobs/' + encodeURIComponent(sched.schedJobId || '') + '">open in Scheduling</a>. '
          + 'Here you set what workers see in the app: description, pay, requirements and whether it is published.';
        note.classList.remove('d-none');
      } else {
        note.classList.add('d-none');
        note.innerHTML = '';
      }
    }

    // Open create modal
    function openCreateModal() {
      editingId = null;
      document.getElementById('modal-title').textContent = 'Add new job';
      document.getElementById('job-form').reset();
      lockSchedulingFields(null);
      document.getElementById('form-alert').innerHTML = '';
      JobStaffing.renderDayPlan();
      if (window.JobFormAudience) JobFormAudience.reset();
      AdminCore.openModal('job-modal');
    }
    
    // Edit job
    function editJob(id) {
      const job = jobs.find(j => j.id === id);
      if (!job) return;
      
      editingId = id;
      document.getElementById('modal-title').textContent = 'Edit job';
      document.getElementById('form-alert').innerHTML = '';
      
      const form = document.getElementById('job-form');
      form.title.value = job.title;
      form.roleId.value = job.roleId;
      form.type.value = job.type;
      form.companyName.value = job.companyName || '';
      form.location.value = job.location;
      form.venue.value = job.venue || '';
      form.eventDate.value = job.eventDate ? job.eventDate.split('T')[0] : '';
      form.eventEndDate.value = job.eventEndDate ? job.eventEndDate.split('T')[0] : '';
      form.shiftStart.value = job.shiftStart || '';
      form.shiftEnd.value = job.shiftEnd || '';
      form.payRate.value = job.payRate || '';
      form.payType.value = job.payType;
      form.staffNeeded.value = job.staffNeeded;
      form.status.value = job.status === 'PENDING' ? 'DRAFT' : job.status; // Can't set to PENDING manually
      form.description.value = job.description;
      form.requirements.value = job.requirements || '';
      form.closingDate.value = job.closingDate ? job.closingDate.split('T')[0] : '';

      // Fetched rather than taken from the row: the saved plan may differ from
      // what the date range alone would imply.
      lockSchedulingFields(job);
      JobStaffing.loadDayPlanForJob(id).then(() => lockSchedulingFields(job));
      if (window.JobFormAudience) JobFormAudience.loadForJob(id);

      AdminCore.openModal('job-modal');
    }
    
    // Close modal
    function closeModal() {
      AdminCore.closeModal('job-modal');
      editingId = null;
    }
    
    // Save job
    async function saveJob(e) {
      e.preventDefault();
      
      const form = e.target;
      const formAlert = document.getElementById('form-alert');
      const btn = document.getElementById('save-btn');
      
      const data = {
        title: form.title.value.trim(),
        roleId: form.roleId.value,
        type: form.type.value,
        companyName: form.companyName.value.trim() || null,
        location: form.location.value.trim(),
        venue: form.venue.value.trim() || null,
        eventDate: form.eventDate.value || null,
        eventEndDate: form.eventEndDate.value || null,
        shiftStart: form.shiftStart.value || null,
        shiftEnd: form.shiftEnd.value || null,
        payRate: form.payRate.value ? parseFloat(form.payRate.value) : null,
        payType: form.payType.value,
        staffNeeded: parseInt(form.staffNeeded.value) || 1,
        status: form.status.value,
        description: form.description.value.trim(),
        requirements: form.requirements.value.trim() || null,
        closingDate: form.closingDate.value || null
      };

      const dayPlan = JobStaffing.readDayPlan();
      if (dayPlan.length > 0) data.days = dayPlan;

      // Who sees it: saved with the job, so a picked-staff job is never briefly public.
      const aud = window.JobFormAudience ? JobFormAudience.read() : {};
      if (aud.error) {
        formAlert.innerHTML = `<div class="alert alert-error">${escapeHtml(aud.error)}</div>`;
        return;
      }
      if (aud.audience) data.audience = aud.audience;
      
      btn.disabled = true;
      btn.textContent = 'Saving...';
      
      try {
        const url = editingId ? `/api/v1/jobs/${editingId}` : '/api/v1/jobs';
        const method = editingId ? 'PATCH' : 'POST';
        
        const res = await fetch(url, {
          method,
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        
        const payload = await res.json();
        const result = payload.data ?? payload;
        
        if (!res.ok) {
          // Name the field that failed rather than a bare "Invalid input"
          const issue = Array.isArray(result.details) ? result.details[0] : null;
          const detail = issue && issue.message
            ? ` (${(issue.path || []).join('.') || 'form'}: ${issue.message})`
            : '';
          throw new Error((result.error || 'Failed to save job') + detail);
        }
        
        const who = result.audience && result.audience.inviteOnly
          ? ` Only ${result.audience.invited} picked ${result.audience.invited === 1 ? 'person sees' : 'people see'} it${result.audience.emailed ? `; ${result.audience.emailed} emailed` : ''}.`
          : '';
        const wasEditing = Boolean(editingId);
        closeModal();
        showAlert((wasEditing ? 'Job updated successfully.' : 'Job created successfully.') + who, 'success');
        loadJobs();
        
      } catch (err) {
        formAlert.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save job';
      }
    }
    
    // Approve pending job
    async function approveJob(id) {
      const job = jobs.find(j => j.id === id);
      if (!(await AdminCore.confirm(`Approve "${job?.title}"?\n\nThis will make it visible to job seekers.`))) return;
      
      try {
        const res = await fetch(`/api/v1/jobs/${id}/approve`, { method: 'POST', credentials: 'include' });
        
        if (!res.ok) {
          const payload = await res.json();
          const data = payload.data ?? payload;
          throw new Error(data.error || 'Failed to approve');
        }
        
        showAlert('Job approved and now visible to job seekers', 'success');
        loadJobs();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    }
    
    // Reject pending job
    async function rejectJob(id) {
      const job = jobs.find(j => j.id === id);
      const reason = await AdminCore.ask(`Reject "${job?.title}"?`, { title: 'Reject job', label: 'Reason (optional, emailed to whoever sent it)', multiline: true, ok: 'Reject', danger: true });
      
      if (reason === null) return; // User cancelled
      
      try {
        const res = await fetch(`/api/v1/jobs/${id}/reject`, { 
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: reason || undefined })
        });
        
        if (!res.ok) {
          const payload = await res.json();
          const data = payload.data ?? payload;
          throw new Error(data.error || 'Failed to reject');
        }
        
        showAlert('Job rejected and removed', 'success');
        loadJobs();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    }
    
    // Publish puts a job in the worker app; unpublish takes it back to draft.
    async function setPublished(id, publish) {
      const job = jobs.find(j => j.id === id);
      if (publish && job && !job.payRate) {
        if (!(await AdminCore.confirm(`"${job.title}" has no pay rate yet. Publish it anyway?`))) return;
      }
      try {
        const res = await fetch(`/api/v1/jobs/${id}/status`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: publish ? 'OPEN' : 'DRAFT' })
        });
        const payload = await res.json();
        const data = payload.data ?? payload;
        if (!res.ok) throw new Error(data.error || 'Failed to change status');
        showAlert(publish ? 'Published: workers can see it in the app' : 'Unpublished: back to draft', 'success');
        loadJobs();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    }

    // Delete job
    async function deleteJob(id) {
      if (!(await AdminCore.confirm('Are you sure you want to delete this job? This cannot be undone.', { ok: 'Delete', danger: true }))) return;
      
      try {
        const res = await fetch(`/api/v1/jobs/${id}`, { method: 'DELETE', credentials: 'include' });
        
        if (!res.ok) {
          const payload = await res.json();
          const data = payload.data ?? payload;
          throw new Error(data.error || 'Failed to delete');
        }
        
        showAlert('Job deleted', 'success');
        loadJobs();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    }
    
    // Aliases for AdminCore
    const escapeHtml = AdminCore.escapeHtml;
    const showAlert = AdminCore.showAlert;
    const logout = AdminCore.logout;

    // CSP-safe handlers (no inline onclick / onchange / onsubmit)
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-action]');
      if (!el) return;

      const action = el.dataset.action;
      const jobId = el.dataset.jobId;

      if (action === 'logout') return logout();
      if (action === 'filter-pending') return filterPending();
      if (action === 'open-create-modal') return openCreateModal();
      if (action === 'close-modal') return closeModal();
      if (action === 'approve-job') return jobId && approveJob(jobId);
      if (action === 'reject-job') return jobId && rejectJob(jobId);
      if (action === 'edit-job') return jobId && editJob(jobId);
      if (action === 'delete-job') return jobId && deleteJob(jobId);
      if (action === 'publish-job') return jobId && setPublished(jobId, true);
      if (action === 'unpublish-job') return jobId && setPublished(jobId, false);
      if (action === 'open-audience') return jobId && window.openAudienceModal && window.openAudienceModal(jobId);
    });

    // The staffing modal changes headcounts and rosters, so the Staffed column
    // is stale by the time it closes.
    window.onStaffingClosed = loadJobs;
    window.onAudienceSaved = loadJobs;

    document.getElementById('filter-status')?.addEventListener('change', loadJobs);
    document.getElementById('filter-type')?.addEventListener('change', loadJobs);
    document.getElementById('filter-board')?.addEventListener('change', renderTable);
    document.querySelectorAll('th[data-sort]').forEach((th) => {
      th.tabIndex = 0;
      const pick = () => {
        const col = th.dataset.sort;
        // Numbers read best biggest first; words and dates A to Z / soonest first.
        const firstDir = ['pay', 'apps'].includes(col) ? 'desc' : 'asc';
        sort = sort.col === col ? { col, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: firstDir };
        renderTable();
      };
      th.addEventListener('click', pick);
      th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
    document.getElementById('job-form')?.addEventListener('submit', saveJob);
    
    // Modal backdrop + Escape behavior (uses local closeModal to reset editingId)
    document.getElementById('job-modal').addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    AdminCore.onRefresh(() => loadJobs());

    // Init
    (async () => {
      const session = await AdminCore.checkAuth();
      if (!session) return;
      await loadRoles();
      await loadJobs();
      AdminCore.stampUpdated();
      // Linked from a Scheduling job: open its staffing straight away.
      const linked = new URLSearchParams(window.location.search).get('job');
      if (linked) JobStaffing.openStaffingModal(linked);
    })();
