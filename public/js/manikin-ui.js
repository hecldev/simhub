// Manikin programming in the app: the scenario page's Manikin tab (each
// phase as a manikin state, the export check, Export for LLEAP and earlier
// versions), bulk export, importing LLEAP themes, and the Manikin panel in
// each phase of the editor. The rules live in public/js/manikin.js
// (window.simManikin), shared with the server and exporters.
//
// The methods are added to `components`, so they share its cached library
// and helpers (modals, toasts, escaping).

Object.assign(components, {

  // --- Formatting ----------------------------------------------------------

  // A value for display: escaped, with its unit muted.
  mkValue(key, value, model) {
    const p = simManikin.PARAM[key];
    if (value === undefined) return '';
    if (simManikin.kindOf(key) !== 'number') return esc(simManikin.valueLabel(key, value, model));
    return `${esc(String(value))}${p.unit ? `<span class="mk-unit"> ${esc(p.unit)}</span>` : ''}`;
  },

  mkModelLabel(scenario) {
    return simManikin.modelLabel(simManikin.settings(scenario).model);
  },

  // Problems as a callout: danger when something blocks the export, warning
  // when it exports but needs a look, success when it's ready.
  mkCheckHtml(problems) {
    const errors = problems.filter(p => p.level === 'error');
    const warnings = problems.filter(p => p.level !== 'error');
    if (!problems.length) {
      return `<p class="mk-check is-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Ready to export. Every phase is a complete manikin state.</p>`;
    }
    const list = (items) => `<ul>${items.map(p => `<li>${esc(p.message)}</li>`).join('')}</ul>`;
    return `
      ${errors.length ? `
      <div class="mk-check is-error" role="note">
        <p class="mk-check-title"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${errors.length === 1 ? 'One thing to fix' : `${errors.length} things to fix`} before this can be exported</p>
        ${list(errors)}
      </div>` : ''}
      ${warnings.length ? `
      <div class="mk-check is-warning" role="note">
        <p class="mk-check-title"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Check before running</p>
        ${list(warnings)}
      </div>` : ''}`;
  },

  // Settings down the side, phases across. Values carried from an earlier
  // phase are muted and marked, so it's clear what each phase changes.
  mkStateTable(scenario) {
    const states = simManikin.states(scenario);
    if (!states.length) return '';
    const model = simManikin.settings(scenario).model;
    const blocking = (s, key) => s.problems.some(x => x.key === key && x.level === 'error');
    const used = simManikin.PARAMS.filter(p => states.some(s => s.values[p.key] !== undefined || blocking(s, p.key)));
    const groups = simManikin.GROUPS.map(g => ({ ...g, params: used.filter(p => p.group === g.key) })).filter(g => g.params.length);
    const head = states.map(s => `<th scope="col"><span class="phase-index">P${s.index + 1}</span> ${esc(vitals.phaseLabel({ phaseName: s.name }, s.index))}</th>`).join('');
    const cell = (s, p) => {
      const v = s.values[p.key];
      if (blocking(s, p.key)) return `<td class="mk-cell is-problem"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> <span class="sr-only">Problem: </span>Fix in editor</td>`;
      if (v === undefined) return '<td class="mk-cell is-empty"><span aria-label="Not set">—</span></td>';
      if (s.derived[p.key]) return `<td class="mk-cell is-fixed">${this.mkValue(p.key, v, model)} <span class="mk-fixed-note">${esc(s.derived[p.key])}</span></td>`;
      const carried = s.carriedKeys.includes(p.key);
      return `<td class="mk-cell${carried ? ' is-carried' : ''}">${this.mkValue(p.key, v, model)}${carried ? '<span class="sr-only"> (unchanged from the previous phase)</span>' : ''}</td>`;
    };
    const rows = groups.map(g => `
      <tr class="mk-group"><th scope="rowgroup" colspan="${states.length + 1}">${esc(g.label)}</th></tr>
      ${g.params.map(p => `<tr><th scope="row">${esc(p.label)}</th>${states.map(s => cell(s, p)).join('')}</tr>`).join('')}`).join('');
    return `
      <div class="mk-table-wrap">
        <table class="mk-table">
          <thead><tr><th scope="col"><span class="sr-only">Setting</span></th>${head}</tr></thead>
          <tbody>
            ${rows}
            <tr class="mk-group"><th scope="rowgroup" colspan="${states.length + 1}">When the operator applies the phase</th></tr>
            <tr><th scope="row">Values change</th>${states.map(s => `<td class="mk-cell">${esc(simManikin.trendLabel(s.trendSeconds))}</td>`).join('')}</tr>
            <tr><th scope="row">Operator notes</th>${states.map(s => `<td class="mk-cell mk-notes">${s.notes ? esc(s.notes) : '<span aria-label="None">—</span>'}</td>`).join('')}</tr>
          </tbody>
        </table>
      </div>
      <p class="mk-legend"><span class="mk-swatch is-carried" aria-hidden="true">72</span> Grey values are unchanged from the phase before; each phase still sends them, so the operator can jump to any phase. The first phase starts the manikin from its defaults, so anything not listed is at its normal setting.</p>`;
  },

  // One line under a phase's observations in the scenario document. Takes an
  // already-escaped phase (the document's deepEscape'd copy).
  // `bare` returns just the settings and notes, for a labelled row.
  mkDocLine(p, model, { bare = false } = {}) {
    const m = p.manikin || {};
    const settings = m.settings || {};
    const parts = simManikin.SETTINGS
      .filter(x => settings[x.key] !== undefined && settings[x.key] !== '')
      .map(x => {
        const kind = simManikin.kindOf(x.key);
        if (x.key === 'rhythm') return simManikin.valueLabel(x.key, settings[x.key], model);
        if (kind === 'choice') return `${x.label} ${simManikin.valueLabel(x.key, settings[x.key], model).toLowerCase()}`;
        if (kind === 'toggle') return `${x.label} ${settings[x.key] ? 'on' : 'off'}`;
        return `${x.short || x.label} ${settings[x.key]}${x.unit ? ` ${x.unit}` : ''}`;
      });
    if (m.trendSeconds) parts.push(`values change ${simManikin.trendLabel(m.trendSeconds).toLowerCase()}`);
    if (!parts.length && !m.notes) return '';
    if (bare) return `${parts.length ? `<span class="mk-settings">${parts.join(' · ')}</span>` : ''}${m.notes ? `<span class="mk-notes">Operator notes: ${m.notes}</span>` : ''}`;
    return `<p class="phase-trigger mk-doc-line"><i class="fa-solid fa-heart-pulse" aria-hidden="true"></i> Manikin: ${parts.length ? `<strong>${parts.join(' · ')}</strong>` : ''}${m.notes ? `${parts.length ? '. ' : ''}Operator notes: ${m.notes}` : ''}</p>`;
  },

  // --- Scenario page: Manikin tab --------------------------------------------

  async renderManikinPanel(raw) {
    const root = document.getElementById('manikin-root');
    if (!root) return;
    this.manikin = { scenarioId: raw.id, raw, versions: null, chosen: 'current' };
    root.innerHTML = this.manikinPanelHtml(raw, null);
    this.bindManikinPanel(root);
    try {
      const versions = await api.getVersions(raw.id);
      if (this.manikin?.scenarioId !== raw.id) return;
      this.manikin.versions = versions;
      root.innerHTML = this.manikinPanelHtml(raw, versions);
    } catch {
      // Versions are extra; the panel works without them.
    }
  },

  manikinPanelHtml(raw, versions) {
    const states = simManikin.states(raw);
    const problems = simManikin.exportProblems(raw);
    const blocked = problems.some(p => p.level === 'error');
    const canEdit = this.canEditScenario(raw.id);
    const snapshots = versions?.snapshots || [];
    const current = String(raw.version || '').trim();
    return `
      <section class="mk-card" aria-labelledby="mk-title">
        <header class="mk-head">
          <div>
            <h2 class="mk-title" id="mk-title">Manikin programming</h2>
            <p class="mk-sub">${esc(this.mkModelLabel(raw))} · ${states.length ? `${states.length} phase${states.length === 1 ? '' : 's'}, each a frame the operator applies in LLEAP Manual mode` : 'No phases yet'}</p>
          </div>
          <div class="mk-actions">
            ${canEdit ? `<button type="button" class="btn btn-ghost btn-sm" data-mk="edit"><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit phases</button>` : ''}
            <button type="button" class="btn btn-primary" data-mk="export" ${blocked ? 'aria-disabled="true"' : ''}><i class="fa-solid fa-file-export" aria-hidden="true"></i> Export for LLEAP</button>
          </div>
        </header>
        ${this.mkCheckHtml(problems)}
        ${states.length ? this.mkStateTable(raw) : `
        <div class="empty-state mk-empty">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-heart-pulse"></i></div>
          <h3>No phases to program</h3>
          <p>Each phase in Scenario progression becomes a patient state on the manikin.</p>
          ${canEdit ? '<button type="button" class="btn btn-secondary" data-mk="edit">Add phases in the editor</button>' : ''}
        </div>`}
        <p class="mk-how"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> The export is an LLEAP theme (.thx) named after the scenario’s code and title, with the scenario’s PDFs and images as learner documents. Copy it into the themes folder on the LLEAP laptop; a newer export of the same scenario replaces the old file.</p>
      </section>

      <section class="mk-card" aria-labelledby="mk-versions-title">
        <header class="mk-head">
          <div>
            <h2 class="mk-title" id="mk-versions-title">Versions</h2>
            <p class="mk-sub">Changing the version number in Governance keeps a copy of the version before it. Earlier versions can be exported to rerun them as they were.</p>
          </div>
        </header>
        <ul class="mk-versions">
          <li class="mk-version is-current">
            <span class="mk-version-label">${current ? `Version ${esc(current)}` : 'No version number'}</span>
            <span class="badge badge-success">Current</span>
            <span class="mk-version-meta">${states.length} phase${states.length === 1 ? '' : 's'}</span>
          </li>
          ${versions === null ? '<li class="mk-version mk-version-loading">Loading earlier versions…</li>' : ''}
          ${snapshots.map(s => `
          <li class="mk-version">
            <span class="mk-version-label">Version ${esc(s.version)}</span>
            <span class="mk-version-meta">Replaced by ${esc(s.supersededBy || 'a newer version')} on ${esc(this.formatFileDate(s.frozenAt))}${s.frozenBy ? ` by ${esc(s.frozenBy)}` : ''}</span>
            <span class="mk-version-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-mk="compare" data-seq="${s.seq}">Compare with current</button>
              <button type="button" class="btn btn-secondary btn-sm" data-mk="export-version" data-seq="${s.seq}"><i class="fa-solid fa-file-export" aria-hidden="true"></i> Export</button>
            </span>
          </li>`).join('')}
          ${versions && !snapshots.length ? '<li class="mk-version mk-version-none">No earlier versions kept yet.</li>' : ''}
        </ul>
      </section>`;
  },

  bindManikinPanel(root) {
    if (root.dataset.bound) return;
    root.dataset.bound = '1';
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mk]');
      if (!b || !this.manikin) return;
      const id = this.manikin.scenarioId;
      switch (b.dataset.mk) {
        case 'export': this.exportForLleap(id, null, b); break;
        case 'export-version': this.exportForLleap(id, b.dataset.seq, b); break;
        case 'compare': this.openVersionCompare(id, b.dataset.seq); break;
        case 'edit': this.editScenarioForm(id).then(() => this.goToStep('tab-progression')); break;
      }
    });
  },

  async exportForLleap(id, seq, button) {
    if (button?.getAttribute('aria-disabled') === 'true') {
      app.showToast('Fix the problems listed above before exporting.', 'error');
      document.querySelector('.mk-check.is-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (button) button.disabled = true;
    try {
      const { name } = await api.exportLleap(id, seq);
      app.showToast(`Downloaded ${name}`, 'success');
    } catch (err) {
      app.showToast(err.problems?.length ? `Can’t export: ${err.problems[0].message}` : `Export failed: ${err.message}`, 'error', 6000);
    } finally {
      if (button) button.disabled = false;
    }
  },

  async openVersionCompare(id, seq) {
    const card = document.getElementById('modal-card');
    if (!card || !this.manikin) return;
    let snap;
    try {
      snap = await api.getVersion(id, seq);
    } catch (err) {
      app.showToast('Couldn’t load that version: ' + err.message, 'error');
      return;
    }
    const diff = simManikin.compare(snap.scenario, this.manikin.raw);
    const now = String(this.manikin.raw.version || '').trim() || 'current';
    card.classList.add('is-wide');
    card.innerHTML = `
      ${this.modalHeader(`Version ${snap.version} compared with ${now}`)}
      <p class="modal-lede">Manikin settings only, phase by phase. Other changes to the scenario aren’t listed.</p>
      ${diff.length ? diff.map(d => `
        <section class="mk-diff">
          <h3 class="mk-diff-title"><span class="phase-index">P${d.phase + 1}</span> ${esc(d.name)}${d.added ? ' <span class="badge badge-accent">New phase</span>' : d.removed ? ' <span class="badge badge-neutral">Removed</span>' : ''}</h3>
          ${d.changes.length ? `
          <table class="data-table mk-diff-table">
            <thead><tr><th scope="col">Setting</th><th scope="col">Version ${esc(snap.version)}</th><th scope="col">Version ${esc(now)}</th></tr></thead>
            <tbody>${d.changes.map(c => `<tr><th scope="row">${esc(c.label)}</th><td>${esc(c.from)}</td><td>${esc(c.to)}</td></tr>`).join('')}</tbody>
          </table>` : ''}
        </section>`).join('') : '<p class="mk-check is-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> The manikin settings are the same in both versions.</p>'}
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button>
        <button type="button" class="btn btn-primary" id="mk-compare-export"><i class="fa-solid fa-file-export" aria-hidden="true"></i> Export version ${esc(snap.version)}</button>
      </div>`;
    document.getElementById('mk-compare-export').addEventListener('click', (e) => this.exportForLleap(id, seq, e.currentTarget));
    this.showModal();
  },

  // --- Bulk export -------------------------------------------------------------

  // Export several scenarios as one ZIP. Lists them first, with what will be
  // skipped and why, so nothing goes missing silently.
  async openBulkLleapExport(ids, { title = null } = {}) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const scenarios = ids.map(id => this.allScenarios.find(s => s.id === id)).filter(Boolean);
    if (!scenarios.length) {
      app.showToast('There are no scenarios to export.', 'error');
      return;
    }
    card.classList.add('is-wide');
    card.innerHTML = `
      ${this.modalHeader(title || `Export ${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'} for LLEAP`)}
      <p class="modal-lede">Checking each scenario…</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button></div>`;
    this.showModal();

    const checked = await Promise.all(scenarios.map(async (s) => {
      try {
        const raw = await api.getScenario(s.id);
        return { s, problems: simManikin.exportProblems(raw), phases: (raw.progression || []).length };
      } catch (err) {
        return { s, problems: [{ level: 'error', message: err.message }], phases: 0 };
      }
    }));
    // The dialog may have been closed while the scenarios were checked.
    if (document.getElementById('modal-container')?.style.display === 'none') return;
    const ready = checked.filter(c => !c.problems.some(p => p.level === 'error'));
    const blocked = checked.filter(c => c.problems.some(p => p.level === 'error'));
    const row = (c) => {
      const errors = c.problems.filter(p => p.level === 'error');
      const warnings = c.problems.filter(p => p.level !== 'error');
      return `
        <li class="mk-bulk-row">
          <span class="mk-bulk-name"><span class="scenario-code">${esc(c.s.code)}</span> ${esc(c.s.title)}${c.s.status === 'draft' ? ' <span class="badge badge-draft">Draft</span>' : ''}</span>
          ${errors.length ? `<span class="mk-bulk-status is-error"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Skipped: ${esc(errors[0].message)}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}</span>`
            : warnings.length ? `<span class="mk-bulk-status is-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(warnings[0].message)}</span>`
            : `<span class="mk-bulk-status is-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${c.phases} phase${c.phases === 1 ? '' : 's'}</span>`}
        </li>`;
    };
    card.innerHTML = `
      ${this.modalHeader(title || `Export ${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'} for LLEAP`)}
      <p class="modal-lede">${ready.length
        ? `Downloads one ZIP with ${ready.length} theme file${ready.length === 1 ? '' : 's'} (.thx) and a manifest.csv listing each file and its version. Unzip it into the themes folder on the LLEAP laptop; files with the same name replace the older exports.`
        : 'None of these scenarios can be exported yet. Fix the problems listed, then try again.'}</p>
      <ul class="mk-bulk-list">${[...blocked, ...ready].map(row).join('')}</ul>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
        ${ready.length ? `<button type="button" class="btn btn-primary" id="mk-bulk-go"><i class="fa-solid fa-file-zipper" aria-hidden="true"></i> Download ${ready.length} theme${ready.length === 1 ? '' : 's'}</button>` : ''}
      </div>`;
    document.getElementById('mk-bulk-go')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing…';
      try {
        const { name, headers } = await api.exportLleapBundle(ready.map(c => c.s.id));
        this.closeModal();
        const skipped = Number(headers.get('X-Export-Skipped') || 0);
        app.showToast(`Downloaded ${name}${skipped ? ` (${skipped} skipped; see manifest.csv)` : ''}`, 'success', 5000);
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = `<i class="fa-solid fa-file-zipper" aria-hidden="true"></i> Download ${ready.length} theme${ready.length === 1 ? '' : 's'}`;
        app.showToast('Export failed: ' + err.message, 'error', 6000);
      }
    });
    setTimeout(() => (document.getElementById('mk-bulk-go') || card.querySelector('button'))?.focus(), 0);
  },

  // Every scenario on the programme page (one programme, or the library).
  exportProgrammeForLleap() {
    const prog = this.activeProgrammeId ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
    const scenarios = prog ? this.programmeScenarios(prog) : this.allScenarios;
    this.openBulkLleapExport(scenarios.map(s => s.id), { title: `Export ${prog ? `“${prog.name}”` : 'the library'} for LLEAP` });
  },

  // --- Import ------------------------------------------------------------------

  // Import one or more .thx files as drafts. Editors import into one of their
  // programmes; Admins may choose one or none.
  openLleapImport(programmeId = null) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const mine = api.isAdmin() ? this.allProgrammes : this.allProgrammes.filter(p => api.myProgrammeIds().includes(p.id));
    const preset = mine.some(p => p.id === programmeId) ? programmeId : (api.isAdmin() ? '' : mine[0]?.id || '');
    card.classList.remove('is-wide');
    card.innerHTML = `
      ${this.modalHeader('Import LLEAP themes')}
      <p class="modal-lede">Each theme (.thx) becomes a draft scenario: patient, learner brief, objectives, equipment, phases with their observations and manikin settings, and the learner documents as files. Check and complete each one before marking it ready.</p>
      <form id="mk-import-form" novalidate>
        <div class="form-group">
          <label for="mk-import-files">Theme files</label>
          <input type="file" id="mk-import-files" accept=".thx,.scx" multiple required>
        </div>
        <div class="form-group">
          <label for="mk-import-prog">Programme${api.isAdmin() ? ' <span class="label-hint">(optional)</span>' : ''}</label>
          <select id="mk-import-prog">
            ${api.isAdmin() ? '<option value="">Not in a programme</option>' : ''}
            ${mine.map(p => `<option value="${esc(p.id)}" ${p.id === preset ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <p class="form-help">Drafts join their programme once they’re marked ready for use.</p>
        </div>
        <div id="mk-import-results" aria-live="polite"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal" id="mk-import-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="mk-import-go"><i class="fa-solid fa-file-import" aria-hidden="true"></i> Import</button>
        </div>
      </form>`;
    const form = document.getElementById('mk-import-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const files = [...document.getElementById('mk-import-files').files];
      const prog = document.getElementById('mk-import-prog').value || null;
      if (!files.length) {
        app.showToast('Choose at least one .thx file.', 'error');
        return;
      }
      if (!api.isAdmin() && !prog) {
        app.showToast('Choose one of your programmes.', 'error');
        return;
      }
      const go = document.getElementById('mk-import-go');
      go.disabled = true;
      const out = document.getElementById('mk-import-results');
      const results = [];
      for (const [i, file] of files.entries()) {
        out.innerHTML = `<p class="form-help">Importing ${i + 1} of ${files.length}: ${esc(file.name)}…</p>`;
        try {
          results.push({ file, ok: true, ...(await api.importLleap(file, prog)) });
        } catch (err) {
          results.push({ file, ok: false, error: err.message });
        }
      }
      const ok = results.filter(r => r.ok);
      out.innerHTML = `
        <ul class="mk-bulk-list">${results.map(r => `
          <li class="mk-bulk-row">
            <span class="mk-bulk-name">${esc(r.file.name)}</span>
            ${r.ok ? `<span class="mk-bulk-status is-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Draft “${esc(r.scenario.code)}” created with ${r.files} file${r.files === 1 ? '' : 's'}. <a href="#/scenarios/${encodeURIComponent(r.scenario.id)}" data-click="components.closeModal">Open</a></span>
              ${r.notes?.length ? `<ul class="mk-notes-list">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`
              : `<span class="mk-bulk-status is-error"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${esc(r.error)}</span>`}
          </li>`).join('')}
        </ul>`;
      go.hidden = true;
      document.getElementById('mk-import-cancel').textContent = 'Done';
      if (ok.length) {
        app.showToast(`Imported ${ok.length} of ${results.length} theme${results.length === 1 ? '' : 's'} as drafts.`, ok.length === results.length ? 'success' : 'error', 5000);
        await this.refreshDashboard();
      }
    });
    this.showModal('mk-import-files');
  },

  // --- Editor: Manikin panel in each phase -------------------------------------

  // The simulator chosen in the editor (the Progression step's select).
  editorManikinModel() {
    return document.getElementById('form-manikin-model')?.value || this._editorManikinModel || simManikin.DEFAULT_MODEL;
  },

  // One field. Settings the model lacks are shown only when they hold a value,
  // marked so the author can clear them.
  mkFieldHtml(p, value, uid, model) {
    const id = `${uid}-mk-${p.key}`;
    const s = simManikin.support(p.key, model);
    const kind = s?.kind || simManikin.kindOf(p.key);
    const has = value !== undefined && value !== null && value !== '';
    const missing = s ? '' : `<span class="mk-field-note">Not on ${esc(simManikin.modelLabel(model))}</span>`;
    const optional = s?.optional?.length ? ` title="Needs the optional ${esc(s.optional.join(', '))} feature"` : '';
    const label = `<label for="${id}"${optional}>${esc(kind === 'number' ? (p.short || p.label) : p.label)}${kind === 'number' && p.unit ? ` <span class="unit-hint">${esc(p.unit)}</span>` : ''}</label>`;
    const cls = `form-group mk-field ${kind === 'number' ? 'w-xs' : p.key === 'rhythm' ? 'w-md' : 'w-sm'}${s ? '' : ' is-unsupported'}`;
    if (kind === 'toggle') {
      return `
        <div class="${cls}">${label}
          <select id="${id}" class="phase-mk" data-mk-key="${p.key}" data-mk-kind="toggle">
            <option value="">Unchanged</option>
            <option value="true" ${value === true ? 'selected' : ''}>On</option>
            <option value="false" ${value === false ? 'selected' : ''}>Off</option>
          </select>${missing}
        </div>`;
    }
    if (kind === 'choice') {
      const choices = s?.choices || [];
      // A value the model doesn't offer stays selected; the note says so.
      const stray = has && !choices.some(c => c.value === value) ? `<option value="${esc(value)}" selected>${esc(simManikin.valueLabel(p.key, value))}</option>` : '';
      const strayNote = stray && s ? `<span class="mk-field-note">Not available on ${esc(simManikin.modelLabel(model))}</span>` : '';
      return `
        <div class="${cls}">${label}
          <select id="${id}" class="phase-mk" data-mk-key="${p.key}" data-mk-kind="choice">
            <option value="">Unchanged</option>
            ${choices.map(c => `<option value="${esc(c.value)}" ${c.value === value ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
            ${stray}
          </select>${missing}${strayNote}
        </div>`;
    }
    const range = s && s.min !== undefined ? `${s.min}–${s.max}` : '';
    const title = [range && `Accepts ${range}`, p.hint].filter(Boolean).join('. ');
    return `
      <div class="${cls}">${label}
        <input type="text" inputmode="decimal" id="${id}" class="phase-mk" data-mk-key="${p.key}" data-mk-kind="number" value="${has ? esc(String(value)) : ''}" placeholder="${range ? esc(range) : '—'}"${title ? ` title="${esc(title)}"` : ''}>${missing}
      </div>`;
  },

  phaseManikinHtml(p, uid, model = this.editorManikinModel()) {
    const m = p.manikin || {};
    const settings = m.settings || {};
    const set = (x) => settings[x.key] !== undefined && settings[x.key] !== '';
    const shown = (x) => simManikin.support(x.key, model) || set(x);
    const primary = simManikin.SETTINGS.filter(x => x.primary && shown(x));
    const more = simManikin.SETTINGS.filter(x => !x.primary && shown(x));
    const moreSet = more.filter(set).length;
    const trend = Number.isInteger(m.trendSeconds) ? m.trendSeconds : 0;
    const trendChoices = simManikin.TREND_CHOICES.includes(trend) ? simManikin.TREND_CHOICES : [...simManikin.TREND_CHOICES, trend].sort((a, b) => a - b);
    const groups = simManikin.GROUPS.map(g => ({ ...g, params: more.filter(x => x.group === g.key) })).filter(g => g.params.length);
    return `
        <details class="phase-manikin">
          <summary>
            <span class="phase-mk-title"><i class="fa-solid fa-heart-pulse" aria-hidden="true"></i> Manikin</span>
            <span class="phase-mk-summary"></span>
            <i class="fa-solid fa-chevron-down phase-mk-chevron" aria-hidden="true"></i>
          </summary>
          <div class="phase-mk-body">
          <p class="form-help mk-model-line">${esc(this.manikinModelHelp(model))}</p>
          <p class="form-help mk-readout" aria-live="polite"></p>
          <div class="mk-fields">
            ${primary.map(x => this.mkFieldHtml(x, settings[x.key], uid, model)).join('')}
            <div class="form-group mk-field w-sm">
              <label for="${uid}-mk-trend">Values change</label>
              <select id="${uid}-mk-trend" class="phase-mk-trend">
                ${trendChoices.map(sec => `<option value="${sec}" ${sec === trend ? 'selected' : ''}>${esc(simManikin.trendLabel(sec))}</option>`).join('')}
              </select>
            </div>
          </div>
          <details class="mk-more"${moreSet ? ' open' : ''}>
            <summary>More settings <span class="label-hint mk-more-count">${moreSet ? `(${moreSet} set)` : `(${groups.map(g => esc(g.label.toLowerCase())).join(', ')})`}</span></summary>
            ${groups.map(g => `
            <div class="mk-group-block" role="group" aria-labelledby="${uid}-mkg-${g.key}">
              <p class="mk-group-title" id="${uid}-mkg-${g.key}">${esc(g.label)}</p>
              <div class="mk-fields">${g.params.map(x => this.mkFieldHtml(x, settings[x.key], uid, model)).join('')}</div>
            </div>`).join('')}
          </details>
          <div class="form-group">
            <label for="${uid}-mk-notes">Operator notes <span class="label-hint">(shown with this phase in LLEAP)</span></label>
            <textarea id="${uid}-mk-notes" class="phase-mk-notes auto-grow" rows="1" maxlength="4000" placeholder="e.g. Patient coughs when oxygen is applied">${esc(m.notes || '')}</textarea>
          </div>
          </div>
        </details>`;
  },

  // The phase's manikin block, or undefined when nothing is set.
  collectPhaseManikin(card) {
    const settings = {};
    card.querySelectorAll('.phase-mk').forEach(el => {
      const key = el.dataset.mkKey;
      const raw = el.value.trim();
      if (!simManikin.PARAM[key] || !raw) return;
      if (el.dataset.mkKind === 'toggle') settings[key] = raw === 'true';
      else if (el.dataset.mkKind === 'choice') settings[key] = raw;
      else {
        const r = simManikin.readNumber(raw, '');
        // Unreadable numbers are kept as typed so validation reports them.
        settings[key] = r.state === 'ok' ? r.value : raw;
      }
    });
    const trendSeconds = Number(card.querySelector('.phase-mk-trend')?.value || 0);
    const notes = card.querySelector('.phase-mk-notes')?.value || '';
    if (!Object.keys(settings).length && !trendSeconds && !notes.trim()) return undefined;
    return { trendSeconds, notes, settings };
  },

  // Under the Manikin heading: what this phase will set from its
  // observations, and anything that can't be used.
  refreshPhaseManikin(card) {
    const out = card.querySelector('.mk-readout');
    if (!out) return;
    const model = this.editorManikinModel();
    const { values, problems } = simManikin.ownValues(this.collectPhase(card), model);
    const shown = ['hr', 'bpSys', 'rr', 'spo2', 'temp'].filter(k => values[k] !== undefined);
    const fmt = (k) => k === 'bpSys'
      ? `BP ${values.bpSys}${values.bpDia !== undefined ? `/${values.bpDia}` : ''}`
      : `${simManikin.PARAM[k].short} ${values[k]}${simManikin.PARAM[k].unit === '%' ? '%' : ''}`;
    const dep = values.rhythm && simManikin.support('hr', model)?.byRhythm?.[values.rhythm];
    const fixed = dep && dep.min === dep.max ? ` With this rhythm the manikin's heart rate is ${dep.min}.`
      : dep ? ` With this rhythm the heart rate can be ${dep.min}–${dep.max}.` : '';
    out.classList.toggle('is-problem', problems.some(p => p.level === 'error'));
    out.innerHTML = problems.length
      ? problems.map(p => `<span class="mk-readout-problem is-${p.level}"><i class="fa-solid ${p.level === 'error' ? 'fa-circle-exclamation' : 'fa-triangle-exclamation'}" aria-hidden="true"></i> ${esc(p.message)}</span>`).join('')
      : `${shown.length ? `From the observations above: ${shown.map(fmt).join(' · ')}.` : 'No observations above yet.'}${esc(fixed)} Anything left blank stays as the previous phase set it.`;
    const count = card.querySelector('.mk-more-count');
    const n = [...card.querySelectorAll('.mk-more .phase-mk')].filter(el => el.value.trim()).length;
    if (count && n) count.textContent = `(${n} set)`;
    // The folded summary: problems first, otherwise what this phase sets
    // beyond its observations.
    const errors = problems.filter(p => p.level === 'error').length;
    const warnings = problems.length - errors;
    card.dataset.mkProblem = errors ? 'error' : warnings ? 'warning' : '';
    const summary = card.querySelector('.phase-mk-summary');
    if (summary) {
      const m = this.collectPhaseManikin(card);
      const set = Object.keys(m?.settings || {});
      const rhythm = m?.settings?.rhythm ? simManikin.valueLabel('rhythm', m.settings.rhythm) : '';
      const others = set.filter(k => k !== 'rhythm').length;
      const parts = [
        rhythm,
        others && `${others} ${rhythm ? 'more ' : ''}setting${others === 1 ? '' : 's'}`,
        m?.trendSeconds && simManikin.trendLabel(m.trendSeconds).toLowerCase(),
        m?.notes?.trim() && 'operator notes'
      ].filter(Boolean);
      const flag = errors ? `<span class="phase-mk-flag is-error"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${errors} to fix</span>`
        : warnings ? `<span class="phase-mk-flag is-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${warnings} to check</span>` : '';
      const text = parts.length ? esc(parts.join(' · ')) : 'Follows the observations';
      const html = `${flag}<span class="phase-mk-set${parts.length ? '' : ' muted'}">${text}</span>`;
      if (summary.dataset.html !== html) { summary.dataset.html = html; summary.innerHTML = html; }
    }
  },

  // A new simulator: redraw every phase's panel for it, keeping the values.
  onManikinModelChange() {
    const model = this.editorManikinModel();
    this._editorManikinModel = model;
    this.phaseCards().forEach(card => {
      const fieldset = card.querySelector('.phase-manikin');
      if (!fieldset) return;
      const open = fieldset.querySelector('.mk-more')?.open;
      const holder = document.createElement('div');
      holder.innerHTML = this.phaseManikinHtml({ manikin: this.collectPhaseManikin(card) }, card.dataset.uid, model);
      const next = holder.firstElementChild;
      next.open = fieldset.open;
      if (open) next.querySelector('.mk-more').open = true;
      fieldset.replaceWith(next);
      this.refreshPhaseManikin(card);
    });
    const help = document.getElementById('form-manikin-model-help');
    if (help) help.textContent = this.manikinModelHelp(model);
    this.refreshPhaseHeads();
  },

  manikinModelHelp(model) {
    const n = simManikin.SETTINGS.filter(p => simManikin.support(p.key, model)).length;
    return `Each phase is exported to LLEAP as one patient state for ${simManikin.modelLabel(model)}, which has ${n} settings besides the observations.`;
  },

  // Simulator choice at the top of the Progression step.
  manikinModelHtml(s) {
    const model = simManikin.settings(s).model;
    this._editorManikinModel = model;
    return `
        <div class="mk-model">
          <label for="form-manikin-model">Simulator</label>
          <select id="form-manikin-model" data-change="components.onManikinModelChange" aria-describedby="form-manikin-model-help">
            ${simManikin.MODELS.map(m => `<option value="${esc(m.key)}" ${m.key === model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
          </select>
          <p class="sr-only" id="form-manikin-model-help">${esc(this.manikinModelHelp(model))}</p>
        </div>`;
  }
});
