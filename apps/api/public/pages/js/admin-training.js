/**
 * admin-training.js: People > Training. Every worker against every staff
 * course (src/config/training.ts), from /api/v1/ops/training. Read only:
 * staff take the courses in the staff area (My training) or the app.
 */
(function () {
  'use strict';

  var esc = AdminCore.escapeHtml;
  var data = null;

  function el(id) { return document.getElementById(id); }

  function day(iso) {
    return iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }) : '';
  }

  function matches(name) {
    var q = el('t-search').value.trim().toLowerCase();
    return !q || q.split(/\s+/).every(function (t) { return name.toLowerCase().indexOf(t) !== -1; });
  }

  async function load() {
    try {
      data = await AdminCore.fetchJSON('/api/v1/ops/training');
      var sel = el('t-course');
      var keep = sel.value;
      sel.innerHTML = '<option value="">All courses</option>' + data.modules.map(function (m) {
        return '<option value="' + esc(m.key) + '">' + esc(m.title) + '</option>';
      }).join('');
      sel.value = keep;
      render();
    } catch (e) {
      el('people-body').innerHTML = '<div class="empty-state">Failed to load: ' + esc(e.message) + '</div>';
    }
  }

  function cell(c) {
    if (c.status === 'passed') return '<td class="tr-cell tr-cell-passed" title="Passed ' + esc(day(c.passedAt)) + ' with ' + esc(c.passedScore) + '%' + (c.attempts > 1 ? ', ' + c.attempts + ' tries' : '') + '">✓</td>';
    if (c.status === 'outdated') return '<td class="tr-cell tr-cell-outdated" title="Passed an older version on ' + esc(day(c.passedAt)) + '">↻</td>';
    if (c.status === 'failed') return '<td class="tr-cell tr-cell-failed" title="' + c.attempts + (c.attempts === 1 ? ' try' : ' tries') + ', last ' + esc(c.lastScore) + '% on ' + esc(day(c.lastAttemptAt)) + '">✗</td>';
    return '<td class="tr-cell tr-cell-new" title="Not started">–</td>';
  }

  function visiblePeople() {
    var course = el('t-course').value;
    var show = el('t-show').value;
    var activeOnly = el('t-active').checked;
    return data.people.filter(function (p) {
      if (activeOnly && !p.active) return false;
      if (!matches(p.name)) return false;
      if (course && show) {
        var passed = p.courses[course].status === 'passed';
        if (show === 'passed' ? !passed : passed) return false;
      } else if (show) {
        var all = p.passed === data.modules.length;
        if (show === 'passed' ? !all : all) return false;
      }
      return true;
    });
  }

  function render() {
    var activeOnly = el('t-active').checked;
    var pool = data.people.filter(function (p) { return !activeOnly || p.active; });
    var first = data.modules.filter(function (m) { return m.startHere; })[0];
    var passes = 0;
    pool.forEach(function (p) { passes += p.passed; });
    el('k-staff').textContent = pool.length;
    el('k-staff-sub').textContent = activeOnly ? 'Active' : 'Including inactive';
    el('k-first').textContent = first ? pool.filter(function (p) { return p.courses[first.key].status === 'passed'; }).length : '-';
    el('k-passes').textContent = passes;
    el('k-passes-sub').textContent = 'Across ' + data.modules.length + ' courses';
    el('k-all').textContent = pool.filter(function (p) { return p.passed === data.modules.length; }).length;

    var picked = el('t-course').value;
    el('courses').innerHTML = data.modules.map(function (m) {
      var passed = pool.filter(function (p) { return p.courses[m.key].status === 'passed'; }).length;
      var pct = pool.length ? Math.round(passed / pool.length * 100) : 0;
      return '<button type="button" class="tr-admin-course" data-course="' + esc(m.key) + '" aria-pressed="' + (picked === m.key) + '">' +
        '<strong>' + esc(m.title) + '</strong>' +
        '<span class="tr-admin-meta">' + esc(m.forWho) + ' · ' + m.minutes + ' min · ' + m.questions + ' questions · v' + m.version + '</span>' +
        '<span>' + passed + ' of ' + pool.length + ' passed</span>' +
        '<span class="tr-admin-meter"><span style="width:' + pct + '%"></span></span>' +
      '</button>';
    }).join('');

    var rows = visiblePeople();
    if (!rows.length) {
      el('people-body').innerHTML = '<div class="empty-state">' + (data.people.length ? 'Nobody matches.' : 'No staff yet.') + '</div>';
      return;
    }
    var cols = picked ? data.modules.filter(function (m) { return m.key === picked; }) : data.modules;
    el('people-body').innerHTML = '<table class="tr-admin-table"><thead><tr><th>Name</th>' +
      cols.map(function (m) { return '<th class="tr-cell" title="' + esc(m.title) + '">' + esc(m.short) + '</th>'; }).join('') +
      '<th class="num">Passed</th><th>Last try</th><th></th></tr></thead><tbody>' +
      rows.map(function (p) {
        return '<tr><td class="tr-admin-name"><strong>' + esc(p.name) + '</strong>' + (p.active ? '' : ' <span class="badge badge-muted">Inactive</span>') + '</td>' +
          cols.map(function (m) { return cell(p.courses[m.key]); }).join('') +
          '<td class="num">' + p.passed + '/' + data.modules.length + '</td>' +
          '<td class="text-muted fs-sm">' + esc(day(p.lastAttemptAt)) + '</td>' +
          '<td><a class="btn btn-ghost btn-sm" href="/admin-staff-profile?id=' + encodeURIComponent(p.id) + '" title="Open in Staff">Open</a></td></tr>';
      }).join('') + '</tbody></table>';
  }

  function exportCsv() {
    var lines = visiblePeople().map(function (p) {
      var row = { Name: p.name, Active: p.active ? 'Yes' : 'No', Passed: p.passed + '/' + data.modules.length };
      data.modules.forEach(function (m) {
        var c = p.courses[m.key];
        row[m.title] = c.status === 'passed' ? 'Passed ' + day(c.passedAt) + ' (' + c.passedScore + '%)'
          : c.status === 'outdated' ? 'Older version ' + day(c.passedAt)
          : c.status === 'failed' ? 'Not passed (' + c.lastScore + '%)' : '';
      });
      return row;
    });
    AdminCore.exportCSV(lines, 'training-' + new Date().toISOString().slice(0, 10));
  }

  el('t-search').addEventListener('input', AdminCore.debounce(function () { if (data) render(); }, 150));
  ['t-course', 't-show', 't-active'].forEach(function (id) {
    el(id).addEventListener('change', function () { if (data) render(); });
  });

  document.addEventListener('click', function (e) {
    var c = e.target.closest('[data-course]');
    if (c && data) {
      el('t-course').value = el('t-course').value === c.dataset.course ? '' : c.dataset.course;
      render();
      return;
    }
    var a = e.target.closest('[data-action="export-csv"]');
    if (a && data) exportCsv();
  });

  AdminCore.checkAuth().then(function (s) { if (s) load().then(AdminCore.stampUpdated); });
  AdminCore.onRefresh(function () { return load(); });
}());
