// Import from iRIS (Admins): drop any number of iRIS briefing PDFs, read
// their text in the browser with pdf.js (served from SimHub; loaded only
// here), have the server map each to a scenario, review the result, choose a
// programme per file, and import them as drafts with the PDF attached.
//
// Each file is independent: one that can't be read doesn't stop the others.
// Nothing is written until "Import" is pressed; the review table is a dry run.

/* global api, app, components, esc */

const irisImport = {
  rows: [],
  pdfjs: null,
  seq: 0,
  busy: false,
  defaultProgrammeId: null,

  // From the dashboard menu or a programme's page (which preselects it).
  open(programmeId = null) {
    this.defaultProgrammeId = programmeId || null;
    app.navigate('iris-import');
  },

  // --- Page ------------------------------------------------------------------

  render() {
    const root = document.getElementById('iris-import-root');
    if (!root) return;
    if (!root.dataset.ready) {
      root.dataset.ready = '1';
      root.innerHTML = `
        <div class="import-drop" id="iris-drop" tabindex="0" role="button" aria-describedby="iris-drop-help">
          <span class="import-drop-icon" aria-hidden="true"><i class="fa-solid fa-file-pdf"></i></span>
          <span class="import-drop-title">Drop iRIS briefing PDFs here</span>
          <span class="import-drop-sub" id="iris-drop-help">or <span class="link-text">choose files</span>. "All / Technical Briefing" exports from iRIS, as many at once as you like. The PDFs are read in this browser and sent only to this SimHub server.</span>
          <input type="file" id="iris-files" accept="application/pdf,.pdf" multiple class="sr-only" tabindex="-1">
        </div>
        <section class="panel table-panel import-panel" id="iris-review" hidden aria-labelledby="iris-review-title">
          <div class="import-toolbar">
            <h2 class="section-title" id="iris-review-title">Check before importing</h2>
            <div class="import-bulk">
              <label for="iris-all-programme" class="import-bulk-label">Programme for every row</label>
              <select id="iris-all-programme" class="toolbar-select"></select>
              <button type="button" class="btn btn-secondary btn-sm" id="iris-apply-all">Apply to all</button>
            </div>
          </div>
          <p class="import-intro">Each row is one PDF, read but not yet saved. Edit a code if you'd rather use your own, choose the programme each scenario belongs to, and open <strong>Details</strong> to see what was read and anything to check. Imported scenarios arrive as <strong>drafts</strong>: hidden from Read-Only users until someone checks the clinical content and marks them ready, when they join their programme.</p>
          <div class="table-wrap">
            <table class="data-table import-table">
              <thead>
                <tr>
                  <th>Briefing</th>
                  <th>Code</th>
                  <th>Read</th>
                  <th>Programme</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody id="iris-rows"></tbody>
            </table>
          </div>
          <div class="import-actions">
            <span class="results-count" id="iris-summary" aria-live="polite"></span>
            <button type="button" class="btn btn-secondary" id="iris-clear">Clear list</button>
            <button type="button" class="btn btn-primary" id="iris-import-btn" disabled><i class="fa-solid fa-file-import" aria-hidden="true"></i> <span id="iris-import-label">Import</span></button>
          </div>
        </section>
        <p class="sr-only" id="iris-live" role="status" aria-live="polite"></p>`;
      this.bind(root);
    }
    this.fillProgrammeSelects();
    this.renderRows();
  },

  bind(root) {
    const drop = root.querySelector('#iris-drop');
    const input = root.querySelector('#iris-files');
    const pick = () => input.click();
    drop.addEventListener('click', pick);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    input.addEventListener('change', () => { this.addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
    drop.addEventListener('drop', (e) => this.addFiles(e.dataTransfer?.files));
    root.querySelector('#iris-apply-all').addEventListener('click', () => {
      const id = root.querySelector('#iris-all-programme').value;
      this.rows.forEach(r => { if (!r.done) r.programmeId = id || null; });
      this.renderRows();
    });
    root.querySelector('#iris-clear').addEventListener('click', () => { if (!this.busy) { this.rows = []; this.renderRows(); } });
    root.querySelector('#iris-import-btn').addEventListener('click', () => this.importAll());
    root.querySelector('#iris-rows').addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-row]');
      const row = tr && this.rows.find(r => r.id === tr.dataset.row);
      if (!row) return;
      if (e.target.matches('.import-code')) { row.code = e.target.value; row.error = null; this.updateSummary(); }
    });
    root.querySelector('#iris-rows').addEventListener('change', (e) => {
      const tr = e.target.closest('tr[data-row]');
      const row = tr && this.rows.find(r => r.id === tr.dataset.row);
      if (row && e.target.matches('.import-programme')) row.programmeId = e.target.value || null;
    });
    root.querySelector('#iris-rows').addEventListener('click', (e) => {
      const remove = e.target.closest('[data-remove]');
      if (remove && !this.busy) { this.rows = this.rows.filter(r => r.id !== remove.dataset.remove); this.renderRows(); }
      const openBtn = e.target.closest('[data-open-scenario]');
      if (openBtn) components.viewScenarioDetail(openBtn.dataset.openScenario);
      const retry = e.target.closest('[data-retry]');
      if (retry) { const row = this.rows.find(r => r.id === retry.dataset.retry); if (row) this.processRow(row); }
    });
  },

  programmeOptions(selected) {
    const list = [...(components.allProgrammes || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return `<option value="">Not in a programme yet</option>${list.map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;
  },

  fillProgrammeSelects() {
    const all = document.getElementById('iris-all-programme');
    if (all) all.innerHTML = this.programmeOptions(this.defaultProgrammeId);
  },

  // --- Files in ------------------------------------------------------------------

  addFiles(fileList) {
    const files = [...(fileList || [])].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    const skipped = [...(fileList || [])].length - files.length;
    if (skipped) app.showToast(`${skipped} file${skipped === 1 ? ' is' : 's are'} not PDF${skipped === 1 ? '' : 's'} and ${skipped === 1 ? 'was' : 'were'} left out.`, 'warning');
    for (const file of files) {
      if (this.rows.some(r => r.file.name === file.name && r.file.size === file.size && !r.done)) continue;
      const row = { id: `r${++this.seq}`, file, status: 'queued', code: '', programmeId: this.defaultProgrammeId, pages: null, preview: null, notes: [], duplicateOf: null, errors: [], error: null, done: null };
      this.rows.push(row);
      this.processRow(row);
    }
    this.renderRows();
  },

  async loadPdfjs() {
    if (!this.pdfjs) {
      const mod = await import('/vendor/pdfjs/pdf.min.mjs');
      mod.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      this.pdfjs = mod;
    }
    return this.pdfjs;
  },

  // The PDF's text as pages of lines, each line's runs with their x position
  // so the server can tell iRIS's columns apart.
  async readPdf(file) {
    const pdfjs = await this.loadPdfjs();
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true }).promise;
    const pages = [];
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        const items = content.items
          .filter(i => typeof i.str === 'string' && i.str.trim())
          .map(i => ({ x: i.transform[4], y: i.transform[5], w: i.width || 0, h: i.height || Math.abs(i.transform[3]) || 9, str: i.str }));
        items.sort((a, b) => (b.y - a.y) || (a.x - b.x));
        const lines = [];
        for (const it of items) {
          const line = lines[lines.length - 1];
          if (line && Math.abs(line.y - it.y) <= Math.max(2.5, it.h * 0.35)) line.items.push(it);
          else lines.push({ y: it.y, items: [it] });
        }
        pages.push(lines.map(line => {
          line.items.sort((a, b) => a.x - b.x);
          const parts = [];
          for (const it of line.items) {
            const last = parts[parts.length - 1];
            const gap = last ? it.x - last.end : Infinity;
            if (last && gap < 9) {
              last.text += (gap < 0.8 && !/\s$/.test(last.text) && !/^\s/.test(it.str) ? '' : ' ') + it.str;
              last.end = it.x + it.w;
            } else parts.push({ x: it.x, end: it.x + it.w, text: it.str });
          }
          return { text: parts.map(p => p.text).join(' ').replace(/\s+/g, ' ').trim(), parts: parts.map(p => ({ x: Math.round(p.x * 10) / 10, text: p.text.replace(/\s+/g, ' ').trim() })) };
        }).filter(l => l.text));
        page.cleanup();
      }
    } finally {
      await doc.destroy();
    }
    return pages;
  },

  async processRow(row) {
    row.status = 'reading'; row.error = null;
    this.renderRows();
    try {
      if (row.file.size > 25 * 1024 * 1024) throw new Error('This PDF is larger than 25 MB, the most SimHub attaches to a scenario.');
      row.pages = row.pages || await this.readPdf(row.file);
      row.status = 'checking';
      this.renderRows();
      const result = await api.parseIris({ fileName: row.file.name, pages: row.pages });
      row.code = row.code || result.code;
      row.suggestedCode = result.suggestedCode;
      row.preview = result.preview;
      row.notes = result.notes || [];
      row.duplicateOf = result.duplicateOf;
      row.errors = result.errors || [];
      row.status = 'ready';
    } catch (err) {
      row.status = 'failed';
      row.error = err.message || 'This file could not be read.';
    }
    this.renderRows();
  },

  // --- Review table --------------------------------------------------------------

  renderRows() {
    const panel = document.getElementById('iris-review');
    const body = document.getElementById('iris-rows');
    if (!panel || !body) return;
    panel.hidden = this.rows.length === 0;
    body.innerHTML = this.rows.map(r => this.rowHtml(r)).join('');
    this.updateSummary();
  },

  rowHtml(r) {
    const p = r.preview;
    const read = p ? `
      <div class="import-read">
        <strong class="import-title">${esc(p.title || 'Untitled')}</strong>
        <span class="import-meta">${[p.patient ? `Patient ${esc(p.patient)}` : '', p.targetLearners ? esc(p.targetLearners.split(' (')[0]) : '', `${p.phases.length} phase${p.phases.length === 1 ? '' : 's'}`, `${p.duration} min run · ${p.debriefDuration} min debrief`].filter(Boolean).join(' · ')}</span>
        <details class="import-details">
          <summary>Details${r.notes.length ? ` · ${r.notes.length} to check` : ''}</summary>
          ${this.detailsHtml(r)}
        </details>
      </div>` : (r.error ? `<span class="import-error"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(r.error)}</span>` : '<span class="muted">—</span>');
    const status = r.done
      ? `<span class="badge badge-success"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Imported</span> <button type="button" class="link-btn" data-open-scenario="${esc(r.done.id)}">Open ›</button>`
      : r.status === 'reading' ? '<span class="badge badge-neutral"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Reading PDF</span>'
      : r.status === 'checking' ? '<span class="badge badge-neutral"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Checking</span>'
      : r.status === 'importing' ? '<span class="badge badge-neutral"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Importing</span>'
      : r.status === 'failed' ? `<span class="badge badge-danger"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Not read</span> <button type="button" class="link-btn" data-retry="${esc(r.id)}">Try again</button>`
      : r.error ? `<span class="badge badge-danger"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Not imported</span><span class="import-error-line">${esc(r.error)}</span>`
      : r.duplicateOf ? `<span class="badge badge-warning" title="A scenario with the same title already exists: ${esc(r.duplicateOf.code)}"><i class="fa-solid fa-clone" aria-hidden="true"></i> Possible duplicate</span>`
      : r.notes.length ? `<span class="badge badge-warning"><i class="fa-solid fa-list-check" aria-hidden="true"></i> Ready · check ${r.notes.length}</span>`
      : '<span class="badge badge-success"><i class="fa-solid fa-check" aria-hidden="true"></i> Ready</span>';
    const locked = !!r.done || r.status !== 'ready';
    return `
      <tr data-row="${esc(r.id)}" class="${r.done ? 'is-done' : ''}">
        <td class="import-file">
          <span class="import-file-name" title="${esc(r.file.name)}">${esc(r.file.name)}</span>
          <span class="import-file-size">${this.sizeText(r.file.size)}${r.pages ? ` · ${r.pages.length} page${r.pages.length === 1 ? '' : 's'}` : ''}</span>
          ${!r.done && !this.busy ? `<button type="button" class="icon-btn danger import-remove" data-remove="${esc(r.id)}" aria-label="Remove ${esc(r.file.name)} from the list" title="Remove"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>` : ''}
        </td>
        <td class="import-code-cell">
          <label class="sr-only" for="code-${esc(r.id)}">Scenario code</label>
          <input type="text" id="code-${esc(r.id)}" class="import-code" value="${esc(r.code)}" ${locked ? 'disabled' : ''} maxlength="60" spellcheck="false" aria-invalid="${r.error && /code/i.test(r.error) ? 'true' : 'false'}">
        </td>
        <td>${read}</td>
        <td>
          <label class="sr-only" for="prog-${esc(r.id)}">Programme</label>
          <select id="prog-${esc(r.id)}" class="toolbar-select import-programme" ${locked ? 'disabled' : ''}>${this.programmeOptions(r.programmeId)}</select>
        </td>
        <td class="import-status">${status}</td>
      </tr>`;
  },

  detailsHtml(r) {
    const p = r.preview;
    const c = p.counts;
    const facts = [
      ['Authors', p.authors || '—'], ['Authored', p.created ? simRules.formatDate(p.created) : '—'],
      ['Learning outcomes', `${c.technical} technical · ${c.nonTechnical} non-technical`],
      ['Handover', c.handover ? `${c.handover} SBAR` : 'none read'],
      ['Faculty', `${c.facilitators} role${c.facilitators === 1 ? '' : 's'} · ${c.roles} in-scenario`],
      ['Room', `${c.equipment} equipment · ${c.medications} drugs`],
      ['Debrief', `${c.debriefPoints} analysis point${c.debriefPoints === 1 ? '' : 's'}`]
    ];
    const vitals = (v) => ['hr', 'rr', 'spo2', 'bp', 'temp'].map(k => v[k] ? `${{ hr: 'HR', rr: 'RR', spo2: 'SpO₂', bp: 'BP', temp: 'T' }[k]} ${esc(v[k])}` : '').filter(Boolean).join(' · ') || 'no readings';
    return `
      <div class="import-facts">${facts.map(([k, v]) => `<span><span class="import-fact-label">${k}</span>${esc(v)}</span>`).join('')}</div>
      <ol class="import-phases">${p.phases.map(ph => `<li><strong>${esc(ph.name)}</strong> <span class="muted">${vitals(ph.vitals)}</span></li>`).join('') || '<li class="muted">No phases read.</li>'}</ol>
      ${r.duplicateOf ? `<p class="import-note warn"><i class="fa-solid fa-clone" aria-hidden="true"></i> A scenario with this title already exists: <span class="scenario-code">${esc(r.duplicateOf.code)}</span> ${esc(r.duplicateOf.title)}. Importing makes a second one.</p>` : ''}
      ${r.notes.length ? `<ul class="import-notes">${r.notes.map(n => `<li><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${esc(n)}</li>`).join('')}</ul>` : '<p class="import-note ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Every section was read.</p>'}
      ${p.missing.length ? `<p class="import-note">Still needed before it can be marked ready: ${esc(p.missing.map(m => (m && m.label) || simRules.fieldLabel(m && m.path ? m.path : m)).join(', '))}.</p>` : ''}`;
  },

  sizeText(bytes) {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  },

  updateSummary() {
    const ready = this.rows.filter(r => r.status === 'ready' && !r.done);
    const done = this.rows.filter(r => r.done).length;
    const btn = document.getElementById('iris-import-btn');
    const label = document.getElementById('iris-import-label');
    const summary = document.getElementById('iris-summary');
    if (btn) btn.disabled = this.busy || ready.length === 0 || ready.some(r => !String(r.code).trim());
    if (label) label.textContent = ready.length ? `Import ${ready.length} scenario${ready.length === 1 ? '' : 's'} as draft${ready.length === 1 ? '' : 's'}` : 'Import';
    if (summary) summary.textContent = [done ? `${done} imported` : '', ready.length ? `${ready.length} ready` : '', this.rows.filter(r => r.status === 'failed').length ? `${this.rows.filter(r => r.status === 'failed').length} not read` : ''].filter(Boolean).join(' · ');
  },

  // --- Import --------------------------------------------------------------------

  async importAll() {
    if (this.busy) return;
    const todo = this.rows.filter(r => r.status === 'ready' && !r.done);
    if (!todo.length) return;
    this.busy = true;
    this.renderRows();
    let ok = 0, failed = 0;
    for (const row of todo) {
      row.status = 'importing'; row.error = null;
      this.renderRows();
      try {
        const pdf = await this.base64(row.file);
        const result = await api.importIris({ fileName: row.file.name, pages: row.pages, code: String(row.code).trim(), programmeId: row.programmeId, pdf });
        row.done = result.scenario;
        row.status = 'ready';
        if (Array.isArray(result.notes) && result.notes.length) row.notes = [...new Set([...row.notes, ...result.notes])];
        ok++;
      } catch (err) {
        row.status = 'ready';
        row.error = err.message || 'The import failed.';
        failed++;
      }
      this.renderRows();
    }
    this.busy = false;
    this.renderRows();
    const live = document.getElementById('iris-live');
    const msg = `${ok} scenario${ok === 1 ? '' : 's'} imported as draft${ok === 1 ? '' : 's'}${failed ? `, ${failed} not imported` : ''}.`;
    if (live) live.textContent = msg;
    if (ok) {
      await components.refreshDashboard();
      app.showToast(msg, failed ? 'warning' : 'success', 8000, { label: 'See drafts', onClick: () => app.navigate('dashboard') });
    } else {
      app.showToast(msg, 'error');
    }
  },

  base64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('The PDF could not be read.'));
      reader.readAsDataURL(file);
    });
  }
};
