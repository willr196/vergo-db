/**
 * admin-sheets.js: Ops > Google Sheets. Link a tab of a Google Sheet, see the
 * copy pulled from it (searchable), and for a sheet of hours and pay, map its
 * columns and import it as past shifts (preview first). The open sheet is in
 * the URL (?id=), so a link to it opens it.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var P = window.AdminPay;
  var API = '/api/v1/ops/sheets';
  var PURPOSE = { reference: 'For reference', shift_import: 'Hours and pay' };
  var FIELD_HINT = {
    client: 'Client in Ops', date: 'Day, or week (Monday)', worker_name: 'Person', worker_email: 'Their email',
    hours: 'Hours (blank: worked out from start and finish)', start: 'Start time', finish: 'Finish time', break_mins: 'Unpaid break, minutes', pay_rate: 'Pay per hour', charge_rate: 'Charge per hour', paid_on: 'Date paid',
    pay_reference: 'Payment ref', notes: 'Notes', job_label: 'Job / role', job_notes: 'Job notes',
    invoice_ref: 'Invoice no.', invoiced_on: 'Date invoiced', client_paid_on: 'Client paid on',
  };
  var RESULT = {
    import: ['Will import', 'badge-HIRED'], update: ['Will fill in', 'badge-REVIEWING'], duplicate: ['Already in, skipped', 'badge-muted'],
    no_worker: ['Left out', 'badge-warning'], no_client: ['Left out', 'badge-warning'], error: ['Error', 'badge-REJECTED'],
  };
  var SHOW_ROWS = 500;

  var state = { links: [], configured: false, email: null, open: null };

  function el(id) { return document.getElementById(id); }
  function when(iso) { return iso ? AdminCore.formatDateTime(iso) : 'Never'; }
  function plural(n, word, many) { return n + ' ' + (n === 1 ? word : (many || word + 's')); }

  // ── Setup and list ──────────────────────────────────────

  function renderSetup() {
    var box = el('sh-setup');
    if (state.configured) {
      box.innerHTML = '<div class="sh-share">Share each sheet with <code id="sh-email">' + esc(state.email) + '</code> as <strong>Viewer</strong> (or <strong>Editor</strong> for the sheet the admin writes its shifts to), then paste its link below.'
        + ' <button class="btn btn-ghost btn-sm" data-action="copy-email">Copy address</button></div>';
      return;
    }
    box.innerHTML = '<div class="sh-setup"><h2>Connect Google Sheets (once)</h2>'
      + '<p class="fs-sm text-muted">The admin reads sheets as a Google service account: a robot Google account you share sheets with, like a person. It reads the sheets shared with it, and writes only its own tab, in a sheet shared with it as Editor.</p>'
      + '<ol><li>In <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud Console</a>, create a project (e.g. "VERGO admin") and enable the <strong>Google Sheets API</strong>.</li>'
      + '<li>IAM &amp; Admin &gt; Service accounts &gt; Create (name it "vergo-sheets"; no roles needed).</li>'
      + '<li>On the account: Keys &gt; Add key &gt; JSON. A file downloads.</li>'
      + '<li>Set it as the <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> secret (the file\'s contents, or base64 of them) and restart.</li>'
      + '<li>Share each sheet with the account\'s address (ends <code>iam.gserviceaccount.com</code>) as Viewer.</li></ol></div>';
  }

  function renderList() {
    var n = state.links.length;
    el('sh-count').textContent = n ? plural(n, 'sheet') + ' linked' : 'No sheets linked yet';
    if (!n) {
      el('sh-list').innerHTML = '<tr><td colspan="5" class="empty-state">Paste a sheet\'s link above to bring it in.</td></tr>';
      return;
    }
    el('sh-list').innerHTML = state.links.map(function (l) {
      var current = state.open && state.open.id === l.id;
      return '<tr' + (current ? ' class="sh-current"' : '') + '>'
        + '<td><div class="sh-name">' + esc(l.name) + '</div><div class="sh-sub">' + esc([l.fileTitle, l.tabTitle].filter(Boolean).join(' · ')) + '</div>'
        + (l.lastError ? '<div class="sh-err">' + esc(l.lastError) + '</div>' : '') + '</td>'
        + '<td>' + esc(PURPOSE[l.purpose] || l.purpose) + (l.autoSync ? '' : '<div class="sh-sub">Not pulled hourly</div>') + '</td>'
        + '<td class="num">' + l.rowCount + '</td>'
        + '<td class="nowrap">' + esc(when(l.lastSyncedAt)) + '</td>'
        + '<td><div class="sh-row-actions">'
        + '<button class="btn btn-ghost btn-sm" data-open="' + esc(l.id) + '">Open</button>'
        + '<button class="btn btn-ghost btn-sm" data-pull="' + esc(l.id) + '">Pull</button>'
        + '<a class="btn btn-ghost btn-sm" href="' + esc(l.url) + '" target="_blank" rel="noopener" aria-label="Open in Google Sheets">&#8599;</a>'
        + '</div></td></tr>';
    }).join('');
  }

  async function loadList() {
    try {
      var d = await AdminCore.fetchJSON(API);
      state.links = d.links; state.configured = d.configured; state.email = d.serviceEmail;
      renderSetup();
      renderList();
      el('sh-add-go').disabled = !state.configured;
    } catch (e) {
      el('sh-list').innerHTML = '<tr><td colspan="5" class="empty-state text-error">Could not load: ' + esc(e.message) + '</td></tr>';
    }
  }

  el('sh-add').addEventListener('submit', function (e) {
    e.preventDefault();
    AdminCore.withLoading(el('sh-add-go'), async function () {
      try {
        var link = await AdminCore.fetchJSON(API, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ link: el('sh-link').value, purpose: el('sh-purpose').value, name: el('sh-name').value || undefined }),
        });
        el('sh-link').value = ''; el('sh-name').value = '';
        AdminCore.notify('Linked "' + link.name + '": ' + plural(link.rowCount, 'row'), 'success');
        await loadList();
        openSheet(link.id);
      } catch (err) {
        AdminCore.notify('Could not link: ' + err.message, 'error');
      }
    });
  });

  async function pull(id, btn) {
    return AdminCore.withLoading(btn, async function () {
      try {
        var d = await AdminCore.fetchJSON(API + '/' + encodeURIComponent(id) + '/sync', { method: 'POST' });
        AdminCore.notify('Pulled: ' + plural(d.rowCount, 'row'), 'success');
      } catch (err) {
        AdminCore.notify('Could not pull: ' + err.message, 'error');
      }
      await loadList();
      if (state.open && state.open.id === id) await openSheet(id);
    });
  }

  // ── One sheet ───────────────────────────────────────────

  function setUrlId(id) {
    var url = new URL(window.location.href);
    if (id) url.searchParams.set('id', id); else url.searchParams.delete('id');
    window.history.replaceState(null, '', url.toString());
  }

  async function openSheet(id) {
    try {
      state.open = await AdminCore.fetchJSON(API + '/' + encodeURIComponent(id));
    } catch (err) {
      state.open = null; setUrlId(null);
      el('sh-detail').classList.add('d-none');
      AdminCore.notify('Could not open: ' + err.message, 'error');
      return;
    }
    setUrlId(id);
    renderDetail();
    renderList();
  }

  function renderDetail() {
    var s = state.open;
    el('sh-detail').classList.remove('d-none');
    el('sh-d-title').textContent = s.name;
    el('sh-d-open').href = s.url;
    el('sh-d-meta').textContent = [s.fileTitle, s.tabTitle].filter(Boolean).join(' · ') + ' — '
      + plural(s.rowCount, 'row') + ', ' + s.headers.length + ' columns, pulled ' + when(s.lastSyncedAt) + (s.lastError ? '. ' + s.lastError : '');
    el('sh-d-name').value = s.name;
    el('sh-d-tab').innerHTML = (s.tabs || [{ gid: s.sheetGid, title: s.tabTitle || 'Tab' }]).map(function (t) {
      return '<option value="' + t.gid + '"' + (t.gid === s.sheetGid ? ' selected' : '') + '>' + esc(t.title) + '</option>';
    }).join('');
    el('sh-d-header').value = s.headerRow == null ? '' : s.headerRow;
    el('sh-d-purpose').value = s.purpose;
    el('sh-d-auto').checked = s.autoSync;
    el('sh-import').classList.toggle('d-none', s.purpose !== 'shift_import');
    el('sh-preview').innerHTML = '';
    el('sh-import-go').disabled = true;
    if (s.purpose === 'shift_import') renderMapping();
    renderGrid();
  }

  function renderMapping() {
    var s = state.open;
    var cols = s.headers;
    el('sh-map').innerHTML = s.importFields.map(function (f) {
      var m = s.mapping[f] || {};
      var opts = '<option value="">—</option>' + cols.map(function (c) {
        return '<option value="' + esc(c) + '"' + (m.col === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') + '<option value="__value"' + (m.value != null ? ' selected' : '') + '>Same for all…</option>';
      return '<div class="sh-map-field" title="' + esc(FIELD_HINT[f] || f) + '">'
        + '<span class="sh-map-name' + (s.requiredFields.indexOf(f) >= 0 ? ' req' : '') + '">' + esc(f) + '</span>'
        + '<span class="sh-map-inputs"><select class="as-input" data-map="' + f + '" aria-label="Column for ' + f + '">' + opts + '</select>'
        + '<input class="as-input' + (m.value != null ? '' : ' d-none') + '" data-map-value="' + f + '" value="' + esc(m.value || '') + '" placeholder="' + esc(FIELD_HINT[f] || '') + '" aria-label="Value for ' + f + '"></span></div>';
    }).join('');
  }

  function readMapping() {
    var out = {};
    document.querySelectorAll('[data-map]').forEach(function (sel) {
      var f = sel.dataset.map;
      if (sel.value === '__value') {
        var v = document.querySelector('[data-map-value="' + f + '"]').value.trim();
        if (v) out[f] = { value: v };
      } else if (sel.value) out[f] = { col: sel.value };
    });
    return out;
  }

  el('sh-map').addEventListener('change', function (e) {
    var f = e.target.dataset && e.target.dataset.map;
    if (!f) return;
    var input = document.querySelector('[data-map-value="' + f + '"]');
    input.classList.toggle('d-none', e.target.value !== '__value');
    if (e.target.value === '__value') input.focus();
    el('sh-import-go').disabled = true;
  });

  function renderGrid() {
    var s = state.open;
    var q = el('sh-search').value.trim().toLowerCase();
    var rows = s.rows || [];
    var hits = q ? rows.filter(function (r) { return r.c.some(function (c) { return c.toLowerCase().indexOf(q) >= 0; }); }) : rows;
    var shown = hits.slice(0, SHOW_ROWS);
    el('sh-shown').textContent = (q ? plural(hits.length, 'match') + ' of ' : '') + plural(rows.length, 'row')
      + (hits.length > SHOW_ROWS ? ', first ' + SHOW_ROWS + ' shown' : '');
    if (!s.headers.length) { el('sh-grid').innerHTML = '<div class="empty-state">Nothing in this tab yet.</div>'; return; }
    el('sh-grid').innerHTML = '<table><thead><tr><th class="sh-rownum">Row</th>' + s.headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + shown.map(function (r) {
        return '<tr><td class="sh-rownum">' + r.r + '</td>' + r.c.map(function (c) { return '<td title="' + esc(c) + '">' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
  }
  el('sh-search').addEventListener('input', AdminCore.debounce(renderGrid, 150));

  async function patch(body) {
    return AdminCore.fetchJSON(API + '/' + encodeURIComponent(state.open.id), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  async function saveSettings(btn) {
    var s = state.open;
    var header = el('sh-d-header').value.trim();
    var body = {
      name: el('sh-d-name').value.trim() || s.name,
      sheetGid: Number(el('sh-d-tab').value),
      headerRow: header ? Number(header) : null,
      purpose: el('sh-d-purpose').value,
      autoSync: el('sh-d-auto').checked,
    };
    return AdminCore.withLoading(btn, async function () {
      try {
        var d = await patch(body);
        AdminCore.notify(d.repulled ? 'Saved and pulled again' : 'Saved', 'success');
        await loadList();
        await openSheet(s.id);
      } catch (err) {
        AdminCore.notify('Could not save: ' + err.message, 'error');
      }
    });
  }

  async function saveMapping(btn, quiet) {
    var mapping = readMapping();
    var go = async function () {
      await patch({ mapping: mapping });
      state.open.mapping = mapping;
      if (!quiet) AdminCore.notify('Mapping saved', 'success');
    };
    return btn ? AdminCore.withLoading(btn, function () { return go().catch(function (err) { AdminCore.notify('Could not save: ' + err.message, 'error'); }); }) : go();
  }

  function renderPreview(d) {
    var s = d.summary;
    var head = d.committed
      ? '<strong>Imported ' + plural(d.created, 'shift') + '</strong> onto ' + plural(d.jobs.length, 'Ops booking') + '.'
        + (d.updated ? ' Filled in ' + plural(d.updated, 'shift') + ' already in.' : '')
        + (d.updateSkipped && d.updateSkipped.length ? ' <span class="text-error">' + plural(d.updateSkipped.length, 'row') + ' not filled in: ' + esc(d.updateSkipped[0].reason) + '</span>' : '')
      : '<strong>' + s.toImport + ' to import</strong> onto ' + plural(s.jobs, 'Ops booking') + ', ' + P.money(s.pay) + ' of pay: '
        + s.paid + ' paid, ' + s.unpaid + ' unpaid (' + P.money(s.owed) + ' will show as owed).';
    var notes = ['From the copy pulled ' + esc(when(d.pulledAt))];
    if (s.updates) notes.push('<strong>' + s.updates + ' already in to fill in</strong> (times or paid date from the sheet)');
    if (s.duplicates) notes.push(s.duplicates + ' already in');
    if (s.leftOut) notes.push(s.leftOut + ' left out (no matching worker or client)');
    if (s.errors) notes.push('<span class="text-error">' + s.errors + ' with errors: fix them in the sheet</span>');
    if (s.beforeTracking) notes.push(s.beforeTracking + ' dated before "Count shifts from", stored but not counted in pay');
    if (d.notLines && d.notLines.length) notes.push(plural(d.notLines.length, 'row') + ' without a name or date left out (sheet row' + (d.notLines.length === 1 ? ' ' : 's ') + d.notLines.slice(0, 12).join(', ') + (d.notLines.length > 12 ? '…' : '') + ')');
    var rowsHtml = d.lines.map(function (l) {
      var r = RESULT[l.result] || [l.result, 'badge-muted'];
      var shown = d.committed && l.result === 'import' ? 'Imported' : d.committed && l.result === 'update' ? 'Filled in' : r[0];
      return '<tr><td class="text-muted">' + (l.sheetRow || '') + '</td><td class="nowrap">' + (/^\d{4}-\d{2}-\d{2}$/.test(l.date) ? P.day(l.date) : esc(l.date)) + '</td>'
        + '<td>' + esc(l.client) + '</td>'
        + '<td>' + esc(l.workerName) + (l.matchedAs && l.matchedAs.toLowerCase() !== l.workerName.toLowerCase() ? '<div class="text-muted fs-sm">&rarr; ' + esc(l.matchedAs) + '</div>' : '') + '</td>'
        + '<td class="num">' + (l.hours == null ? '-' : esc(String(l.hours))) + (l.start ? '<div class="text-muted fs-sm nowrap">' + esc(l.start) + '–' + esc(l.finish) + (l.breakMins ? ' −' + l.breakMins + 'm' : '') + '</div>' : '') + '</td>'
        + '<td class="num">' + (l.payRate == null ? '-' : P.rate(l.payRate.toFixed(2))) + '</td>'
        + '<td class="num">' + P.money(l.pay) + '</td>'
        + '<td class="nowrap">' + (l.paidOn ? P.day(l.paidOn) : '<span class="text-muted">Unpaid</span>') + '</td>'
        + '<td><span class="badge ' + r[1] + '">' + esc(shown) + '</span>' + (l.detail ? '<div class="text-muted fs-sm">' + esc(l.detail) + '</div>' : '') + '</td></tr>';
    }).join('');
    el('sh-preview').innerHTML = '<div class="pay-import-summary"><div>' + head + '</div><div class="text-muted">' + notes.join(' · ') + '</div></div>'
      + '<div class="pay-import-table"><table><thead><tr><th>Sheet row</th><th>Date</th><th>Client</th><th>Worker</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Pay</th><th>Paid</th><th>Result</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
    el('sh-import-go').disabled = d.committed || !(s.toImport || s.updates) || s.errors > 0;
  }

  async function runImport(commit, btn) {
    var id = state.open.id;
    return AdminCore.withLoading(btn, async function () {
      try {
        if (!commit) await saveMapping(null, true);
        var d = await AdminCore.fetchJSON(API + '/' + encodeURIComponent(id) + '/import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          // Import uses the copy the preview read, so what was checked is what goes in.
          body: JSON.stringify({ commit: commit, pullFirst: !commit && el('sh-pull-first').checked }),
        });
        renderPreview(d);
        if (commit) AdminCore.notify('Imported ' + plural(d.created, 'shift') + (d.updated ? ', filled in ' + d.updated : ''), 'success');
        else if (el('sh-pull-first').checked) { await loadList(); var fresh = await AdminCore.fetchJSON(API + '/' + encodeURIComponent(id)); state.open.rows = fresh.rows; state.open.rowCount = fresh.rowCount; state.open.lastSyncedAt = fresh.lastSyncedAt; renderGrid(); }
      } catch (err) {
        AdminCore.notify((commit ? 'Could not import: ' : 'Could not preview: ') + err.message, 'error');
      }
    });
  }

  async function removeSheet(btn) {
    var s = state.open;
    if (!(await AdminCore.confirm('Unlink "' + s.name + '"? The admin forgets its copy; the Google Sheet itself is untouched.', { ok: 'Unlink', danger: true }))) return;
    try {
      await AdminCore.fetchJSON(API + '/' + encodeURIComponent(s.id), { method: 'DELETE' });
      AdminCore.notify('Unlinked "' + s.name + '". The sheet itself is untouched.', 'success');
      state.open = null; setUrlId(null);
      el('sh-detail').classList.add('d-none');
      await loadList();
    } catch (err) {
      AdminCore.notify('Could not unlink: ' + err.message, 'error');
    }
  }

  // ── The admin's tabs: shift log (added to) and Paid check ─

  var exp = { config: null, defaultTab: 'From the admin', defaultPaidTab: 'Paid check' };

  function renderExport() {
    var box = el('sh-x-body');
    if (!state.configured) { box.innerHTML = '<span class="text-muted fs-sm">Set up Google Sheets first (above).</span>'; return; }
    var x = exp.config;
    if (!x) {
      // Offer the spreadsheet already linked for hours and pay: most often the one to write to.
      var hours = state.links.filter(function (l) { return l.purpose === 'shift_import'; })[0];
      var guess = hours ? 'https://docs.google.com/spreadsheets/d/' + hours.spreadsheetId + '/edit' : '';
      box.innerHTML = '<form class="sh-add" id="sh-x-form" autocomplete="off">'
        + '<div class="form-group sh-add-link"><label class="as-label" for="sh-x-link">Spreadsheet to write to</label>'
        + '<input class="as-input" id="sh-x-link" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…/edit" value="' + esc(guess) + '"></div>'
        + '<div class="form-group"><label class="as-label" for="sh-x-tab">Shift log tab</label><input class="as-input" id="sh-x-tab" maxlength="100" value="' + esc(exp.defaultTab) + '"></div>'
        + '<div class="form-group"><label class="as-label" for="sh-x-paid">Paid check tab</label><input class="as-input" id="sh-x-paid" maxlength="100" value="' + esc(exp.defaultPaidTab) + '"></div>'
        + '<button class="btn btn-ghost" type="submit" id="sh-x-go">Start writing</button></form>';
      return;
    }
    var status = x.lastError
      ? '<div class="sh-err">' + esc(x.lastError) + '</div>'
      : x.lastWrittenAt ? '<div class="text-muted fs-sm">Last written ' + esc(when(x.lastWrittenAt)) + ': ' + written(x) + '. Next within the hour.</div>' : '';
    box.innerHTML = '<div class="sh-x-on"><div>Writing to <strong>' + esc(x.fileTitle || 'the spreadsheet') + '</strong> &rsaquo; <strong>' + esc(x.tabTitle) + '</strong> and <strong>' + esc(x.paidTabTitle) + '</strong>' + status + '</div>'
      + '<div class="sh-row-actions">'
      + '<a class="btn btn-ghost btn-sm" href="' + esc(x.url) + '" target="_blank" rel="noopener">Shift log &#8599;</a>'
      + '<a class="btn btn-ghost btn-sm" href="' + esc(x.paidUrl) + '" target="_blank" rel="noopener">Paid check &#8599;</a>'
      + '<button class="btn btn-ghost btn-sm" data-action="export-run">Write now</button>'
      + '<button class="btn btn-danger-quiet btn-sm" data-action="export-stop">Stop</button></div></div>';
  }

  /** "3 new shifts added (120 in the log); 2 people not fully paid" */
  function written(x) {
    var s = plural(x.added || 0, 'new shift') + ' added (' + (x.rows || 0) + ' in the log)';
    if (x.unpaidPeople != null) s += '; ' + (x.unpaidPeople ? plural(x.unpaidPeople, 'person', 'people') + ' not fully paid' : 'everyone paid');
    return s;
  }

  async function loadExport() {
    try {
      var d = await AdminCore.fetchJSON(API + '/export');
      exp.config = d.export; exp.defaultTab = d.defaultTab || exp.defaultTab; exp.defaultPaidTab = d.defaultPaidTab || exp.defaultPaidTab;
    } catch (e) { el('sh-x-body').innerHTML = '<span class="text-error fs-sm">Could not load: ' + esc(e.message) + '</span>'; return; }
    renderExport();
  }

  async function startExport(btn) {
    var link = el('sh-x-link').value.trim(), tab = el('sh-x-tab').value.trim() || exp.defaultTab, paidTab = el('sh-x-paid').value.trim() || exp.defaultPaidTab;
    if (!link) { AdminCore.notify('Paste the spreadsheet\'s link', 'error'); return; }
    await AdminCore.withLoading(btn, async function () {
      try {
        var d = await AdminCore.fetchJSON(API + '/export', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: link, tabTitle: tab, paidTabTitle: paidTab }) });
        exp.config = d.export;
        AdminCore.notify('Done: ' + written(d.export), 'success');
      } catch (e) {
        AdminCore.notify('Could not write: ' + e.message, 'error');
        await loadExport();
        return;
      }
      renderExport();
    });
  }

  async function runExport(btn) {
    await AdminCore.withLoading(btn, async function () {
      try {
        var d = await AdminCore.fetchJSON(API + '/export/run', { method: 'POST' });
        exp.config = d.export;
        AdminCore.notify('Done: ' + written(d.export), 'success');
      } catch (e) { AdminCore.notify('Could not write: ' + e.message, 'error'); }
      await loadExport();
    });
  }

  async function stopExport() {
    var x = exp.config;
    if (!x) return;
    var ok = await AdminCore.confirm('Stop writing to "' + x.tabTitle + '" and "' + x.paidTabTitle + '"? Both tabs stay in the sheet as they are now; they are just not updated any more.', { title: 'Stop writing', ok: 'Stop', danger: true });
    if (!ok) return;
    try {
      await AdminCore.fetchJSON(API + '/export', { method: 'DELETE' });
      exp.config = null;
      renderExport();
      AdminCore.notify('Stopped. The tabs are left as they were.', 'success');
    } catch (e) { AdminCore.notify('Could not stop: ' + e.message, 'error'); }
  }

  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'sh-x-form') { e.preventDefault(); startExport(el('sh-x-go')); }
  });

  // ── Clicks ──────────────────────────────────────────────

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-open],[data-pull],[data-action]');
    if (!t) return;
    if (t.dataset.open) return void openSheet(t.dataset.open);
    if (t.dataset.pull) return void pull(t.dataset.pull, t);
    switch (t.dataset.action) {
      case 'copy-email':
        navigator.clipboard.writeText(state.email).then(function () { AdminCore.notify('Copied ' + state.email, 'success'); });
        break;
      case 'pull': pull(state.open.id, t); break;
      case 'save': saveSettings(t); break;
      case 'save-map': saveMapping(t); break;
      case 'preview': runImport(false, t); break;
      case 'import': runImport(true, t); break;
      case 'remove': removeSheet(t); break;
      case 'export-run': runExport(t); break;
      case 'export-stop': stopExport(); break;
    }
  });

  AdminCore.onRefresh(function () { return loadList().then(loadExport).then(function () { if (state.open) return openSheet(state.open.id); }); });
  loadList().then(loadExport).then(function () {
    AdminCore.stampUpdated();
    var id = new URLSearchParams(window.location.search).get('id');
    if (id) openSheet(id);
  });
})();
