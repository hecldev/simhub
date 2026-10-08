// Escape user-supplied text before embedding it in innerHTML. Stored scenario,
// programme and user content is authored by users and must never be treated as
// trusted markup. Safe for both element text and double/single-quoted attributes.
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// Short alias used throughout the render templates.
const esc = escapeHtml;

// Recursively escape every string in a data structure, returning a safe copy.
// Used for read-only display views (scenario detail, run HUD, debrief) where the
// whole object is interpolated into markup; numbers/booleans pass through, and
// digits are unaffected so numeric parsing (e.g. vitals) still works. Never use
// this for data feeding editable form fields that get saved back.
function deepEscape(value) {
  if (typeof value === 'string') return escapeHtml(value);
  if (Array.isArray(value)) return value.map(deepEscape);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = deepEscape(value[k]);
    return out;
  }
  return value;
}

// Convert one CSS oklch() colour to rgb()/rgba(). html2canvas (bundled in
// html2pdf) cannot parse oklch, so the PDF export swaps converted values in.
// Out-of-gamut colours are clamped to sRGB.
function oklchToRgb(match, lRaw, cRaw, hRaw, aRaw) {
  const L = lRaw.endsWith('%') ? parseFloat(lRaw) / 100 : parseFloat(lRaw);
  const C = cRaw.endsWith('%') ? parseFloat(cRaw) * 0.004 : parseFloat(cRaw);
  const h = (parseFloat(hRaw) || 0) * Math.PI / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);

  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;

  const toSrgb = (x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  };
  const r = toSrgb( 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);

  if (aRaw === undefined) return `rgb(${r}, ${g}, ${bl})`;
  const alpha = aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
  return `rgba(${r}, ${g}, ${bl}, ${alpha})`;
}

const OKLCH_PATTERN = /oklch\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+%?))?\s*\)/g;

// Every :root custom property whose value uses oklch(), rewritten to sRGB.
// Follows @import (tokens.css is imported by style.css). Cross-origin sheets
// (Google Fonts) throw on cssRules access and are skipped.
function srgbTokenOverrides() {
  const overrides = {};
  const collect = (sheet) => {
    let rules;
    try { rules = sheet.cssRules; } catch { return; }
    for (const rule of rules) {
      if (rule.styleSheet) { collect(rule.styleSheet); continue; }
      if (rule.selectorText !== ':root') continue;
      for (const prop of rule.style) {
        const value = rule.style.getPropertyValue(prop);
        if (prop.startsWith('--') && value.includes('oklch(')) {
          overrides[prop] = value.replace(OKLCH_PATTERN, oklchToRgb);
        }
      }
    }
  };
  for (const sheet of document.styleSheets) collect(sheet);
  return overrides;
}

const components = {
  activeProgrammeId: null,
  allScenarios: [],
  allProgrammes: [],
  currentFormTab: 'tab-general',

  // Ordered steps of the scenario editor wizard.
  EDITOR_TABS: ['tab-general', 'tab-outcomes', 'tab-patient', 'tab-setup', 'tab-progression', 'tab-debrief', 'tab-aspih'],

  // Initialize and load data
  async init() {
    this.renderSkeletons();
    try {
      this.allScenarios = await api.getScenarios();
      this.allProgrammes = await api.getProgrammes();
      this.renderDashboard();
      if (app.currentView === 'programme') this.renderProgrammeView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  // Shimmer placeholders shown while the catalog is being fetched
  renderSkeletons() {
    const container = document.getElementById('programmes-grid');
    if (!container) return;
    container.innerHTML = Array.from({ length: 3 }).map(() => `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-line w-30"></div>
        <div class="skeleton-line w-70"></div>
        <div class="skeleton-line w-100"></div>
        <div class="skeleton-line w-85"></div>
        <div class="sk-spacer"></div>
        <div class="skeleton-line w-100 h-btn"></div>
      </div>
    `).join('');
  },

  // Dashboard stat tiles: scenario/programme counts + review-due warning
  renderDashboardStats() {
    const strip = document.getElementById('dashboard-stats');
    if (!strip) return;

    // Parse DD/MM/YYYY review-due dates; count overdue or due within 90 days.
    const now = new Date();
    const soon = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
    const dueCount = this.allScenarios.filter(s => {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.nextReviewDue || '');
      if (!m) return false;
      const due = new Date(`${m[3]}-${m[2]}-${m[1]}`);
      return !isNaN(due) && due <= soon;
    }).length;

    const totalMinutes = this.allScenarios.reduce((sum, s) => sum + (parseInt(s.duration) || 0), 0);

    strip.innerHTML = `
      <div class="stat-tile">
        <span class="stat-label">Scenarios</span>
        <span class="stat-value">${this.allScenarios.length}</span>
      </div>
      <div class="stat-tile">
        <span class="stat-label">Programmes</span>
        <span class="stat-value">${this.allProgrammes.length}</span>
      </div>
      <div class="stat-tile">
        <span class="stat-label">Total run time</span>
        <span class="stat-value">${totalMinutes}<span class="stat-unit">min</span></span>
      </div>
      <div class="stat-tile ${dueCount > 0 ? 'stat-warn' : ''}">
        <span class="stat-label">Review due within 90 days</span>
        <span class="stat-value">${dueCount}</span>
      </div>
    `;
  },

  // --- 1. DASHBOARD: PROGRAMME CARDS ---

  // Scenarios belonging to a programme (from the cached lists).
  programmeScenarios(prog) {
    const ids = Array.isArray(prog?.scenarioIds) ? prog.scenarioIds : [];
    return this.allScenarios.filter(s => ids.includes(s.id));
  },

  minutesOf(scenarios) {
    return scenarios.reduce((sum, s) => sum + (parseInt(s.duration) || 0), 0);
  },

  scenarioMatches(s, q) {
    return [s.title, s.code, s.summary, s.targetLearners]
      .some(v => String(v || '').toLowerCase().includes(q));
  },

  renderDashboard() {
    this.renderDashboardStats();
    this.renderProgrammeCards();
  },

  // Re-fetch programmes and scenarios, then redraw whichever list is showing.
  async refreshDashboard() {
    try {
      this.allProgrammes = await api.getProgrammes();
      this.allScenarios = await api.getScenarios();
    } catch (err) {
      app.showToast('Failed to load programmes: ' + err.message, 'error');
      return;
    }
    this.renderDashboard();
    if (app.currentView === 'programme') this.renderProgrammeView();
  },

  renderProgrammeCards() {
    const grid = document.getElementById('programmes-grid');
    if (!grid) return;

    const q = (document.getElementById('programme-search')?.value || '').trim().toLowerCase();
    const programmes = this.allProgrammes.filter(p => !q
      || String(p.name || '').toLowerCase().includes(q)
      || String(p.description || '').toLowerCase().includes(q)
      || this.programmeScenarios(p).some(s => this.scenarioMatches(s, q)));

    const countEl = document.getElementById('programme-results-count');
    if (countEl) {
      const n = this.allProgrammes.length;
      countEl.textContent = q
        ? `${programmes.length} of ${n} programme${n === 1 ? '' : 's'}`
        : `${n} programme${n === 1 ? '' : 's'}`;
    }

    const cards = programmes.map(p => {
      const scenarios = this.programmeScenarios(p);
      const shown = scenarios.slice(0, 4);
      const more = scenarios.length - shown.length;
      const adminButtons = api.isAdmin() ? `
            <div class="programme-card-tools">
              <button class="icon-btn" onclick="components.openProgrammeModal('${esc(p.id)}')" aria-label="Edit ${esc(p.name)}" title="Edit programme">
                <i class="fa-solid fa-pen" aria-hidden="true"></i>
              </button>
              <button class="icon-btn danger" onclick="components.deleteProgramme('${esc(p.id)}')" aria-label="Delete ${esc(p.name)}" title="Delete programme">
                <i class="fa-solid fa-trash" aria-hidden="true"></i>
              </button>
            </div>` : '';

      return `
        <article class="panel programme-card">
          <div class="programme-card-head">
            <h3><button class="card-link" onclick="components.openProgramme('${esc(p.id)}')">${esc(p.name)}</button></h3>
            <span class="badge badge-neutral">${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'}</span>
          </div>
          <p class="programme-card-desc">${esc(p.description) || 'No description provided.'}</p>

          <ul class="programme-scenarios">
            ${shown.map(s => `
              <li class="programme-scenario-row">
                <span class="row-title"><span class="scenario-code">${esc(s.code)}</span> <span>${esc(s.title)}</span></span>
                <span class="text-xs muted nowrap">${esc(s.duration)} min</span>
              </li>
            `).join('') || '<li class="empty-note programme-scenario-row">No scenarios assigned yet.</li>'}
            ${more > 0 ? `<li class="programme-more">+ ${more} more</li>` : ''}
          </ul>

          <div class="programme-card-foot">
            <span class="text-xs text-2"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${this.minutesOf(scenarios)} min total</span>
            ${adminButtons}
          </div>
        </article>
      `;
    }).join('');

    // Scenarios outside every programme stay reachable through this card.
    const assigned = new Set(this.allProgrammes.flatMap(p => Array.isArray(p.scenarioIds) ? p.scenarioIds : []));
    const unassigned = this.allScenarios.filter(s => !assigned.has(s.id)).length;
    const allCard = `
        <article class="panel programme-card programme-card-all">
          <div class="programme-card-head">
            <h3><button class="card-link" onclick="components.openProgramme(null)">All scenarios</button></h3>
            <span class="badge badge-neutral">${this.allScenarios.length} scenario${this.allScenarios.length === 1 ? '' : 's'}</span>
          </div>
          <p class="programme-card-desc">Every scenario in the library${unassigned ? `, including ${unassigned} not yet in a programme` : ''}.</p>
          <div class="programme-card-foot">
            <span class="text-xs text-2"><i class="fa-solid fa-layer-group" aria-hidden="true"></i> Browse the full library</span>
          </div>
        </article>`;

    let lead = '';
    if (this.allProgrammes.length === 0) {
      lead = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-graduation-cap"></i></div>
          <h3>No programmes yet</h3>
          <p>${api.isAdmin() ? 'Group scenarios into a teaching track to see it here.' : 'An administrator can group scenarios into programmes.'}</p>
          ${api.isAdmin() ? '<button class="btn btn-primary" onclick="components.openProgrammeModal()"><i class="fa-solid fa-folder-plus" aria-hidden="true"></i> New programme</button>' : ''}
        </div>`;
    } else if (q && programmes.length === 0) {
      lead = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h3>No matching programmes</h3>
          <p>Try a different name, scenario title or code.</p>
        </div>`;
    }

    grid.innerHTML = lead + cards + allCard;
  },

  // Open one programme's scenario list (id null = every scenario).
  openProgramme(id) {
    const prog = id ? this.allProgrammes.find(p => p.id === id) : null;
    this.activeProgrammeId = prog ? id : null;
    const search = document.getElementById('scenario-search');
    if (search) search.value = '';
    app.navigate('programme');
  },

  // Kept for callers that still filter by programme.
  selectProgramme(id) {
    this.openProgramme(id);
  },

  renderProgrammeView() {
    // The programme may have been deleted since it was opened.
    const prog = this.activeProgrammeId ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
    if (!prog) this.activeProgrammeId = null;

    const scenarios = prog ? this.programmeScenarios(prog) : this.allScenarios;
    document.getElementById('catalog-title').innerText = prog ? prog.name : 'All scenarios';
    document.getElementById('catalog-description').innerText = prog
      ? (prog.description || 'Scenarios in this programme.')
      : 'Every scenario in the library.';

    const editBtn = document.getElementById('btn-edit-programme');
    if (editBtn) {
      editBtn.style.display = prog && api.isAdmin() ? '' : 'none';
      editBtn.onclick = () => this.openProgrammeModal(prog.id);
    }

    this.renderScenariosList(scenarios);
  },

  renderScenariosList(source = null) {
    const container = document.getElementById('scenarios-list');
    if (!container) return;

    if (!source) {
      const prog = this.activeProgrammeId ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
      source = prog ? this.programmeScenarios(prog) : this.allScenarios;
    }

    const searchQuery = (document.getElementById('scenario-search')?.value || '').trim().toLowerCase();
    const filtered = searchQuery ? source.filter(s => this.scenarioMatches(s, searchQuery)) : source;

    const countEl = document.getElementById('scenario-results-count');
    if (countEl) {
      countEl.textContent = searchQuery
        ? `${filtered.length} of ${source.length} scenario${source.length === 1 ? '' : 's'}`
        : `${source.length} scenario${source.length === 1 ? '' : 's'} · ${this.minutesOf(source)} min`;
    }

    if (filtered.length === 0) {
      const emptyCta = api.canCreateScenarios() && !searchQuery
        ? `<button class="btn btn-primary" onclick="app.navigate('scenario-form-new')"><i class="fa-solid fa-plus" aria-hidden="true"></i> New scenario</button>`
        : '';
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid ${searchQuery ? 'fa-magnifying-glass' : 'fa-file-medical'}"></i></div>
          <h3>${searchQuery ? 'No matching scenarios' : 'No scenarios here yet'}</h3>
          <p>${searchQuery ? 'Try a different title, code or keyword.' : (this.activeProgrammeId ? 'Assign scenarios to this programme to see them here.' : 'Scenarios you create will appear here.')}</p>
          ${emptyCta}
        </div>
      `;
      return;
    }

    container.innerHTML = filtered.map(s => `
      <article class="panel scenario-card">
        <div>
          <div class="scenario-card-header">
            <span class="scenario-code">${esc(s.code)}</span>
            <span class="scenario-modality" title="${esc(s.modality)}">${esc(s.modality)}</span>
          </div>
          <h3><button class="card-link" onclick="components.viewScenarioDetail('${esc(s.id)}')">${esc(s.title)}</button></h3>
          <p class="scenario-summary-text">${esc(s.summary) || 'No summary provided.'}</p>
        </div>

        <div class="scenario-meta-row">
          <span class="scenario-meta-item">
            <i class="fa-solid fa-users" aria-hidden="true"></i> ${esc(s.targetLearners) || 'Learners not specified'}
          </span>
          <span class="scenario-meta-item">
            <i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(s.duration)} min
          </span>
          <span class="scenario-meta-item">
            <i class="fa-regular fa-calendar" aria-hidden="true"></i> Reviewed ${esc(s.lastReviewed) || '—'}
          </span>
        </div>
      </article>
    `).join('');
  },

  filterScenarios() {
    this.renderScenariosList();
  },

  // Back from a scenario document to wherever it was opened from.
  backFromDetail() {
    app.navigate(this.detailReturnView === 'programme' ? 'programme' : 'dashboard');
  },

  async deleteProgramme(id) {
    const ok = await app.confirm({
      title: 'Delete this programme?',
      message: 'The programme grouping will be removed. Scenarios assigned to it will not be deleted.',
      confirmText: 'Delete Programme',
      danger: true
    });
    if (!ok) return;
    try {
      await api.deleteProgramme(id);
      app.showToast('Programme deleted successfully.', 'success');
      this.refreshDashboard();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  openProgrammeModal(progId = null) {
    const modal = document.getElementById('modal-container');
    const modalContent = document.getElementById('modal-card');
    if (!modal || !modalContent) return;

    const existing = progId ? this.allProgrammes.find(p => p.id === progId) : null;
    const activeIds = existing?.scenarioIds || [];

    const scenariosCheckboxes = this.allScenarios.map(s => `
      <label class="programme-scenario-option">
        <input type="checkbox" value="${esc(s.id)}" ${activeIds.includes(s.id) ? 'checked' : ''}>
        <span class="scenario-code">${esc(s.code)}</span>
        <span>${esc(s.title)}</span>
      </label>
    `).join('');

    modalContent.innerHTML = `
      ${this.modalHeader(existing ? 'Edit programme' : 'New programme')}

      <form id="programme-modal-form">
        <div class="form-group">
          <label for="prog-name">Name</label>
          <input type="text" id="prog-name" required value="${existing ? esc(existing.name) : ''}" placeholder="e.g. Foundation Year 1 induction">
        </div>
        <div class="form-group">
          <label for="prog-desc">Description</label>
          <textarea id="prog-desc" rows="3" placeholder="Who the programme is for and what it covers">${existing ? esc(existing.description || '') : ''}</textarea>
        </div>
        <fieldset class="form-group" style="border: 0;">
          <legend class="field-label">Scenarios</legend>
          <div class="programme-scenarios-select">
            ${scenariosCheckboxes || '<p class="empty-note">No scenarios yet. Create a scenario first.</p>'}
          </div>
        </fieldset>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save programme</button>
        </div>
      </form>
    `;

    // Bind via listener (not inline attribute interpolation) so the id is
    // passed as a real JS value rather than markup.
    document.getElementById('programme-modal-form')
      .addEventListener('submit', (e) => this.saveProgramme(e, existing ? existing.id : null));

    this.showModal('prog-name');
  },

  // Shared modal title row. The close button is omitted for modals that must
  // be completed (the forced first-login password change).
  modalHeader(title, closable = true) {
    return `
      <div class="modal-head">
        <h2 class="modal-title" id="modal-title">${esc(title)}</h2>
        ${closable ? `
        <button type="button" class="icon-btn" onclick="components.closeModal()" aria-label="Close">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>` : ''}
      </div>`;
  },

  // Open the modal, label it by its title, and move focus inside it.
  showModal(focusId = null, locked = false) {
    const modal = document.getElementById('modal-container');
    const card = document.getElementById('modal-card');
    if (!modal || !card) return;
    card.setAttribute('aria-labelledby', 'modal-title');
    if (locked) modal.dataset.locked = '1';
    else delete modal.dataset.locked;
    this._modalReturnFocus = document.activeElement;
    modal.style.display = 'flex';
    const target = (focusId && document.getElementById(focusId))
      || card.querySelector('input:not([type=hidden]):not(:disabled), select, textarea, button');
    setTimeout(() => target?.focus(), 0);
  },

  closeModal() {
    const modal = document.getElementById('modal-container');
    modal.style.display = 'none';
    delete modal.dataset.locked;
    this._modalReturnFocus?.focus?.();
    this._modalReturnFocus = null;
  },

  async saveProgramme(e, id) {
    e.preventDefault();
    const name = document.getElementById('prog-name').value;
    const description = document.getElementById('prog-desc').value;
    
    const checkboxes = document.querySelectorAll('.programme-scenarios-select input[type="checkbox"]:checked');
    const scenarioIds = Array.from(checkboxes).map(cb => cb.value);

    const progData = { name, description, scenarioIds };

    try {
      if (id) {
        await api.updateProgramme(id, progData);
        app.showToast('Programme updated successfully.', 'success');
      } else {
        await api.createProgramme(progData);
        app.showToast('Programme created successfully.', 'success');
      }
      this.closeModal();
      this.refreshDashboard();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },


  // --- 3. RENDER SCENARIO DETAILED REPORT SHEET ---
  
  // Programmes the current Editor is allocated to (from cached programme list).
  myEditableProgrammes() {
    const mine = api.myProgrammeIds();
    return this.allProgrammes.filter(p => mine.includes(p.id));
  },

  // Can the current user edit/delete this scenario? Admins always; Editors only
  // when the scenario belongs to one of their allocated programmes.
  canEditScenario(scenarioId) {
    if (api.isAdmin()) return true;
    if (!api.isEditor()) return false;
    const mine = api.myProgrammeIds();
    if (!mine.length) return false;
    return this.allProgrammes.some(p =>
      mine.includes(p.id) && Array.isArray(p.scenarioIds) && p.scenarioIds.includes(scenarioId));
  },

  async viewScenarioDetail(id) {
    try {
      // Display-only view: escape the entire scenario so any user-authored
      // field is safe to interpolate into markup below. The edit form fetches
      // its own raw copy separately, so this does not affect saving.
      const scenario = deepEscape(await api.getScenario(id));
      const container = document.getElementById('scenario-detail-content');
      if (!container) return;

      // Return to the programme list the scenario was opened from, if any.
      this.detailReturnView = app.currentView === 'programme' ? 'programme'
        : app.currentView === 'scenario-detail' ? this.detailReturnView : 'dashboard';
      const backProg = this.detailReturnView === 'programme' && this.activeProgrammeId
        ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
      document.getElementById('btn-detail-back-label').innerText = this.detailReturnView === 'programme'
        ? (backProg ? backProg.name : 'All scenarios') : 'Programmes';

      const pdfBtn = document.getElementById('btn-export-pdf');
      if (pdfBtn) pdfBtn.onclick = () => this.exportScenarioToPDF(id);

      // Edit/Delete are shown per-scenario: Admins for all, Editors only for
      // scenarios in their allocated programmes. This overrides the blanket
      // role gating applied at login for these two buttons.
      const canEdit = this.canEditScenario(id);
      const editBtn = document.getElementById('btn-edit-scenario');
      if (editBtn) {
        editBtn.onclick = () => this.editScenarioForm(id);
        editBtn.style.display = canEdit ? '' : 'none';
        if (canEdit) editBtn.removeAttribute('disabled');
      }

      const deleteBtn = document.getElementById('btn-delete-scenario');
      if (deleteBtn) {
        deleteBtn.onclick = () => this.deleteScenario(id);
        deleteBtn.style.display = canEdit ? '' : 'none';
        if (canEdit) deleteBtn.removeAttribute('disabled');
      }

      // Map dynamic lists
      const techOutcomes = scenario.learningOutcomes?.technical || [];
      const nonTechOutcomes = scenario.learningOutcomes?.nonTechnical || [];
      const handovers = scenario.handover || [];
      const facilitators = scenario.faculty?.facilitators || [];
      const SPs = scenario.faculty?.inScenarioRoles || [];
      const equipment = scenario.environment?.equipment || [];
      const medications = scenario.environment?.medications || [];
      const progression = scenario.progression || [];
      const versionHistory = scenario.versionHistory || [];

      // Section header with a mono index; the TOC reads only the h2 text.
      const sec = (n, title) => `
          <div class="detail-section-header">
            <span class="section-num" aria-hidden="true">${String(n).padStart(2, '0')}</span>
            <h2>${title}</h2>
          </div>`;
      const none = (text) => `<p class="empty-note">${text}</p>`;
      const vitalChip = (cls, label, value) => `
                  <div class="vital-chip ${cls}">
                    <span class="vital-chip-label">${label}</span>
                    <span class="vital-chip-value">${value}</span>
                  </div>`;

      let html = `
        <article class="panel detail-doc">
          <!-- Governance header -->
          <header class="doc-header">
            <div>
              <span class="scenario-code">${scenario.code}</span>
              <h1 class="doc-title">${scenario.title}</h1>
              <p class="doc-kicker">Scenario master document</p>
            </div>
            <dl class="doc-governance">
              <dt>Version</dt><dd>${scenario.version || '—'}</dd>
              <dt>Last reviewed</dt><dd>${scenario.lastReviewed || '—'}</dd>
              <dt>Review due</dt><dd>${scenario.nextReviewDue || '—'}</dd>
            </dl>
          </header>

          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Author(s)</th><td>${scenario.authors || 'Not specified'}</td></tr>
              <tr><th scope="row">Clinical reviewer</th><td>${scenario.clinicalReviewer || 'Not signed off'}</td></tr>
              <tr><th scope="row">Educational reviewer</th><td>${scenario.educationalReviewer || 'Not signed off'}</td></tr>
              <tr>
                <th scope="row">Based on a real case?</th>
                <td>
                  ${scenario.basedOnRealCase ? '<span class="badge badge-success"><i class="fa-solid fa-check" aria-hidden="true"></i> Yes</span>' : '<span class="badge badge-neutral">No</span>'}
                  ${scenario.realCaseNotes ? `<p class="text-sm text-2" style="margin-top:4px;">${scenario.realCaseNotes}</p>` : ''}
                </td>
              </tr>
            </tbody>
          </table>

          ${sec(1, 'Scenario overview')}
          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Summary</th><td>${scenario.overview?.summary || 'Not provided'}</td></tr>
              <tr><th scope="row">Target learners</th><td>${scenario.overview?.targetLearners || 'Not specified'}</td></tr>
              <tr><th scope="row">Pre-requisites</th><td>${scenario.overview?.prerequisites || 'None'}</td></tr>
              <tr><th scope="row">Modality</th><td>${scenario.overview?.modality || 'Not specified'}</td></tr>
              <tr><th scope="row">Location</th><td>${scenario.overview?.location || 'Not specified'}</td></tr>
              <tr><th scope="row">Scenario duration</th><td>${scenario.overview?.duration ?? '—'} min</td></tr>
              <tr><th scope="row">Debrief duration</th><td>${scenario.overview?.debriefDuration ?? '—'} min</td></tr>
              <tr><th scope="row">Total session time</th><td>${scenario.overview?.totalSessionTime ?? '—'} min, including prebrief</td></tr>
            </tbody>
          </table>

          ${sec(2, 'Learning outcomes')}
          <div class="outcomes-grid">
            <div class="card-inset">
              <h3>Technical / clinical</h3>
              <ul class="outcome-list">
                ${techOutcomes.map((o, index) => `
                  <li class="outcome-item">
                    <span class="outcome-num">${index + 1}.</span> ${o.outcome}
                    ${o.mapping ? `<br><span class="outcome-mapping">${o.mapping}</span>` : ''}
                  </li>
                `).join('') || none('No technical outcomes entered.')}
              </ul>
            </div>
            <div class="card-inset">
              <h3>Non-technical / behavioural</h3>
              <ul class="outcome-list">
                ${nonTechOutcomes.map((o, index) => `
                  <li class="outcome-item">
                    <span class="outcome-num">${index + 1}.</span> ${o.outcome}
                    ${o.mapping ? `<br><span class="outcome-mapping">${o.mapping}</span>` : ''}
                  </li>
                `).join('') || none('No non-technical outcomes entered.')}
              </ul>
            </div>
          </div>

          ${sec(3, 'Patient information')}
          <h3 class="doc-subhead">Demographics</h3>
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th>Name</th><th>Age</th><th>Sex</th><th>Weight</th><th>Identifier (MRN/NHS)</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td class="strong-cell">${scenario.patientInfo?.demographics?.name || 'Sam Phillips'}</td>
                  <td>${scenario.patientInfo?.demographics?.age || ''}</td>
                  <td>${scenario.patientInfo?.demographics?.sex || ''}</td>
                  <td>${scenario.patientInfo?.demographics?.weight || ''}</td>
                  <td class="mono">${scenario.patientInfo?.demographics?.identifier || 'Not provided'}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3 class="doc-subhead">Clinical background</h3>
          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Presenting complaint</th><td class="strong-cell">“${scenario.patientInfo?.background?.presentingComplaint || ''}”</td></tr>
              <tr><th scope="row">History of presenting complaint</th><td>${scenario.patientInfo?.background?.history || ''}</td></tr>
              <tr><th scope="row">Past medical history</th><td>${scenario.patientInfo?.background?.pastMedicalHistory || ''}</td></tr>
              <tr><th scope="row">Current medications</th><td>${scenario.patientInfo?.background?.currentMedications || ''}</td></tr>
              <tr><th scope="row">Allergies</th><td><span class="flag-text">${scenario.patientInfo?.background?.allergies || 'No known allergies'}</span></td></tr>
              <tr><th scope="row">Social / family history</th><td>${scenario.patientInfo?.background?.socialHistory || ''}</td></tr>
              <tr><th scope="row">Ideas, concerns, expectations</th><td>${scenario.patientInfo?.background?.ice || ''}</td></tr>
            </tbody>
          </table>

          ${sec(4, 'Learner handover (SBAR)')}
          ${handovers.map(h => `
            <div class="card-inset sbar-card">
              <h3 class="block-title"><i class="fa-solid fa-user-doctor" aria-hidden="true"></i> Handover to ${h.role}</h3>
              <div class="sbar-container">
                <div class="sbar-item"><span class="sbar-letter" aria-hidden="true">S</span><div><strong>Situation:</strong> ${h.situation}</div></div>
                <div class="sbar-item"><span class="sbar-letter" aria-hidden="true">B</span><div><strong>Background:</strong> ${h.background}</div></div>
                <div class="sbar-item"><span class="sbar-letter" aria-hidden="true">A</span><div><strong>Assessment:</strong> ${h.assessment}</div></div>
                <div class="sbar-item"><span class="sbar-letter" aria-hidden="true">R</span><div><strong>Recommendation:</strong> ${h.recommendation}</div></div>
              </div>
            </div>
          `).join('') || none('No handovers entered.')}

          ${sec(5, 'Faculty & roles')}
          <h3 class="doc-subhead">Facilitator team</h3>
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th style="width:200px;">Role</th><th>Responsibilities</th><th style="width:120px;">Required?</th></tr>
              </thead>
              <tbody>
                ${facilitators.map(f => `
                  <tr>
                    <td class="strong-cell">${f.role}</td>
                    <td>${f.responsibilities}</td>
                    <td><span class="badge ${f.required === 'Essential' ? 'badge-accent' : 'badge-neutral'}">${f.required}</span></td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="empty-note">No facilitators entered.</td></tr>'}
              </tbody>
            </table>
          </div>

          <h3 class="doc-subhead">In-scenario roles (confederates / simulated participants)</h3>
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th style="width:200px;">Role</th><th>Purpose in scenario</th><th>Key script / behaviours</th></tr>
              </thead>
              <tbody>
                ${SPs.map(sp => `
                  <tr>
                    <td class="strong-cell">${sp.role}</td>
                    <td>${sp.purpose}</td>
                    <td class="script-cell">${sp.script}</td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="empty-note">No simulated participant roles entered.</td></tr>'}
              </tbody>
            </table>
          </div>

          ${sec(6, 'Environment & equipment')}
          <h3 class="doc-subhead">Setup at scenario start</h3>
          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Location / setting</th><td>${scenario.environment?.setup?.location || ''}</td></tr>
              <tr><th scope="row">Simulator</th><td>${scenario.environment?.setup?.simulator || ''}</td></tr>
              <tr><th scope="row">Patient position</th><td>${scenario.environment?.setup?.position || ''}</td></tr>
              <tr><th scope="row">Monitor setup</th><td>${scenario.environment?.setup?.monitorSetup || ''}</td></tr>
              <tr><th scope="row">Vascular access</th><td>${scenario.environment?.setup?.vascularAccess || ''}</td></tr>
              <tr><th scope="row">Oxygen at start</th><td>${scenario.environment?.setup?.oxygenAtStart || ''}</td></tr>
              <tr><th scope="row">Fluids running</th><td>${scenario.environment?.setup?.fluidsRunning || ''}</td></tr>
              <tr><th scope="row">Moulage</th><td>${scenario.environment?.setup?.moulage || ''}</td></tr>
            </tbody>
          </table>

          <div class="outcomes-grid">
            <div class="card-inset">
              <h3>Equipment checklist</h3>
              <ul class="outcome-list">
                ${equipment.map(e => `
                  <li class="outcome-item outcome-row">
                    <span>${e.item} <span class="text-xs muted">· ${e.category}</span></span>
                    <span class="nowrap text-2">Qty ${e.qty}</span>
                  </li>
                `).join('') || none('No equipment checklist entered.')}
              </ul>
            </div>
            <div class="card-inset">
              <h3>Medications available</h3>
              <ul class="outcome-list">
                ${medications.map(m => `
                  <li class="outcome-item">
                    <strong>${m.drug}</strong> · ${m.route} (${m.strength})
                    ${m.notes ? `<p class="text-xs text-2" style="margin-top:2px;">${m.notes}</p>` : ''}
                  </li>
                `).join('') || none('No medications specified.')}
              </ul>
            </div>
          </div>

          ${sec(7, 'Scenario progression')}
          <div class="phase-stack">
            ${progression.map((p, index) => `
              <section class="phase-card">
                <div class="phase-head">
                  <h3><span class="phase-index">P${index + 1}</span>${p.phaseName}</h3>
                  <span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${p.duration}</span>
                </div>
                <p class="phase-trigger">Trigger: <strong>${p.trigger}</strong></p>

                <div class="vitals-row" aria-label="Target vital signs">
                  ${vitalChip('vital-hr', 'HR', p.vitals?.hr || '—')}
                  ${vitalChip('vital-rr', 'RR', p.vitals?.rr || '—')}
                  ${vitalChip('vital-spo2', 'SpO₂', `${p.vitals?.spo2 || '—'}%`)}
                  ${vitalChip('vital-bp', 'BP', p.vitals?.bp || '—')}
                  ${vitalChip('vital-temp', 'Temp', `${p.vitals?.temp || '—'}°C`)}
                  ${vitalChip('vital-gcs', 'GCS', p.vitals?.gcs || '—')}
                </div>

                <div class="split-2">
                  <div class="card-inset">
                    <h4 class="block-title"><i class="fa-solid fa-hospital-user" aria-hidden="true"></i> Presentation &amp; dialogue</h4>
                    <p class="block-text"><strong>Look:</strong> ${p.patientPresentation?.appearance || '—'}</p>
                    <p class="block-text"><strong>Mood:</strong> ${p.patientPresentation?.mood || '—'}</p>
                    ${p.patientPresentation?.keyLines ? `<p class="quote">“${p.patientPresentation.keyLines}”</p>` : ''}
                  </div>
                  <div class="card-inset">
                    <h4 class="block-title"><i class="fa-solid fa-vial" aria-hidden="true"></i> Investigations available</h4>
                    ${p.investigations?.map(i => `
                      <div class="kv-line"><strong>${i.name}:</strong> ${i.result}</div>
                    `).join('') || none('None in this phase.')}
                  </div>
                </div>

                <div class="split-2">
                  <div class="card-inset">
                    <h4 class="block-title is-success"><i class="fa-solid fa-check-double" aria-hidden="true"></i> Expected learner actions</h4>
                    <ul class="plain-list">
                      ${p.expectedActions?.map(a => `<li><strong>${a.role}:</strong> ${a.action}</li>`).join('') || '<li>None</li>'}
                    </ul>
                  </div>
                  <div class="card-inset">
                    <h4 class="block-title is-warning"><i class="fa-solid fa-life-ring" aria-hidden="true"></i> Cues &amp; rescue prompts</h4>
                    <ul class="plain-list">
                      ${p.cues?.map(c => `<li>${c.condition} → <strong>${c.cue}</strong></li>`).join('') || '<li>None</li>'}
                    </ul>
                  </div>
                </div>
              </section>
            `).join('') || none('No progression phases defined.')}
          </div>

          ${sec(8, 'Prebrief')}
          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Prebrief lead</th><td>${scenario.prebrief?.lead || 'Not specified'}</td></tr>
              <tr><th scope="row">Estimated duration</th><td>${scenario.prebrief?.duration || '10'} min</td></tr>
              <tr><th scope="row">Local variations / notes</th><td>${scenario.prebrief?.notes || 'None'}</td></tr>
              <tr>
                <th scope="row">ASPiH / safety checklist</th>
                <td>
                  <ul class="check-list">
                    ${scenario.prebrief?.checklist?.map(c => `
                      <li><i class="fa-solid fa-check" aria-hidden="true"></i> <span>${c}</span></li>
                    `).join('') || '<li>No checklist items saved.</li>'}
                  </ul>
                </td>
              </tr>
            </tbody>
          </table>

          ${sec(9, 'Debrief plan (PEARLS)')}
          <div class="debrief-guidance">
            <h4>Promoting Excellence and Reflective Learning in Simulation</h4>
            <p>Blended debriefing framework (Eppich &amp; Cheng, 2015). Focus on clinical reasoning, communication and crisis resource management.</p>
          </div>

          <div class="card-inset debrief-phase">
            <h4>1 · Reactions <span class="text-sm muted">≈ ${scenario.debrief?.reactions?.duration || '3'} min</span></h4>
            <p class="phase-purpose">Surface feelings and let the group decompress in a psychologically safe space.</p>
            <p class="prompt-line">“${scenario.debrief?.reactions?.question || ''}”</p>
          </div>
          <div class="card-inset debrief-phase">
            <h4>2 · Description <span class="text-sm muted">≈ ${scenario.debrief?.description?.duration || '3'} min</span></h4>
            <p class="phase-purpose">Establish a shared clinical baseline of what happened.</p>
            <p class="prompt-line">“${scenario.debrief?.description?.question || ''}”</p>
          </div>
          <div class="card-inset debrief-phase">
            <h4>3 · Analysis <span class="text-sm muted">≈ 20 min</span></h4>
            <p class="phase-purpose">Work through the key learning objectives, matching strategy to topic.</p>
            <div class="table-scroll" style="margin-bottom:0;">
              <table class="meta-table" style="background: var(--color-surface);">
                <thead>
                  <tr><th>Learning point</th><th style="width:160px;">Strategy</th><th>Suggested question / script</th></tr>
                </thead>
                <tbody>
                  ${scenario.debrief?.analysis?.map(a => `
                    <tr>
                      <td class="strong-cell">${a.point}</td>
                      <td><span class="badge badge-neutral">${a.strategy}</span></td>
                      <td class="script-cell">${a.question}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="3" class="empty-note">No analysis points created.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
          <div class="card-inset debrief-phase">
            <h4>4 · Summary <span class="text-sm muted">≈ ${scenario.debrief?.summary?.duration || '4'} min</span></h4>
            <p class="phase-purpose">Consolidate take-aways and lessons learned.</p>
            <p class="prompt-line">“${scenario.debrief?.summary?.question || ''}”</p>
            <span class="subhead" style="margin-top: var(--space-sm);">Faculty take-home points</span>
            <ul class="plain-list">
              ${scenario.debrief?.summary?.points?.map(p => `<li>${p}</li>`).join('') || '<li>None</li>'}
            </ul>
          </div>

          ${sec(10, 'ASPiH Standards 2023 mapping')}
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th>Standard domain</th><th>How it is covered</th><th style="width:130px;">Status</th></tr>
              </thead>
              <tbody>
                ${scenario.aspihMapping?.map(m => `
                  <tr>
                    <td class="strong-cell">${m.domain}</td>
                    <td class="text-2">${m.coveredBy}</td>
                    <td>${m.status ? '<span class="badge badge-success"><i class="fa-solid fa-check" aria-hidden="true"></i> Met</span>' : '<span class="badge badge-danger"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Not met</span>'}</td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="empty-note">No ASPiH mapping exists.</td></tr>'}
              </tbody>
            </table>
          </div>

          ${sec(11, 'Supporting materials & version history')}
          <table class="meta-table">
            <tbody>
              <tr><th scope="row">Clinical guidelines</th><td>${scenario.references?.guidelines || 'None'}</td></tr>
              <tr><th scope="row">Evidence base / papers</th><td>${scenario.references?.evidenceBase || 'None'}</td></tr>
              <tr><th scope="row">Pre-learning links</th><td>${scenario.references?.preLearning || 'None'}</td></tr>
              <tr><th scope="row">Related scenarios</th><td>${scenario.references?.relatedScenarios || 'None'}</td></tr>
            </tbody>
          </table>

          <h3 class="doc-subhead">Version history</h3>
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th style="width:90px;">Version</th><th style="width:130px;">Date</th><th style="width:180px;">Author</th><th>Summary of change</th></tr>
              </thead>
              <tbody>
                ${versionHistory.map(v => `
                  <tr>
                    <td class="mono strong-cell">${v.version}</td>
                    <td>${v.date}</td>
                    <td>${v.author}</td>
                    <td class="text-2">${v.change}</td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="empty-note">No version history recorded.</td></tr>'}
              </tbody>
            </table>
          </div>
        </article>
      `;

      // Wrap the document in a centered layout with a sticky table of
      // contents built from the section headers.
      container.innerHTML = `
        <div class="detail-layout">
          <nav class="detail-toc" id="detail-toc"></nav>
          <div class="detail-main">${html}</div>
        </div>
      `;

      const headers = container.querySelectorAll('.detail-section-header');
      const toc = document.getElementById('detail-toc');
      toc.setAttribute('aria-label', 'On this page');
      toc.innerHTML = '<span class="overline" style="padding-left: var(--space-xs);">On this page</span>' + Array.from(headers).map((h, i) => {
        h.id = `detail-sec-${i}`;
        const label = h.querySelector('h2')?.textContent || `Section ${i + 1}`;
        return `<a href="#detail-sec-${i}" data-target="detail-sec-${i}">${esc(label)}</a>`;
      }).join('');

      toc.querySelectorAll('a').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById(a.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));

      // Scroll-spy: highlight the TOC entry of the section in view
      if (this._detailObserver) this._detailObserver.disconnect();
      this._detailObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          toc.querySelectorAll('a').forEach(a =>
            a.classList.toggle('active', a.dataset.target === entry.target.id));
        });
      }, { rootMargin: '-90px 0px -65% 0px' });
      headers.forEach(h => this._detailObserver.observe(h));

      app.navigate('scenario-detail');

      // Auto-toggle admin only controls on details sheet
      app.applyRoleRestrictions();
    } catch (err) {
      app.showToast('Failed to load scenario details: ' + err.message, 'error');
    }
  },

  async deleteScenario(id) {
    const ok = await app.confirm({
      title: 'Delete this scenario?',
      message: 'It will be moved to the recycle bin, where an Admin can restore it or erase it permanently.',
      confirmText: 'Delete Scenario',
      danger: true
    });
    if (!ok) return;
    try {
      await api.deleteScenario(id);
      app.showToast('Scenario deleted successfully.', 'success');
      await this.init(); // reload lists
      app.navigate('dashboard');
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },


  // --- 4. SCENARIO EDITOR FORM (DYNAMIC BUILDER & WIZARD) ---

  async cancelForm() {
    const ok = await app.confirm({
      title: 'Discard unsaved edits?',
      message: 'Any changes made in the scenario editor will be lost.',
      confirmText: 'Discard',
      danger: true
    });
    if (ok) app.navigate('dashboard');
  },

  switchEditorTab(tabId) {
    this.currentFormTab = tabId;

    // Stepper states: current step is active, earlier steps show completed
    const currentIdx = this.EDITOR_TABS.indexOf(tabId);
    const tabs = document.querySelectorAll('#editor-tabs-container .editor-tab');
    tabs.forEach((tab, i) => {
      tab.classList.toggle('active', i === currentIdx);
      tab.classList.toggle('completed', i < currentIdx);
      tab.setAttribute('aria-selected', i === currentIdx ? 'true' : 'false');
      const num = tab.querySelector('.step-num');
      if (num) num.innerHTML = i < currentIdx ? '<i class="fa-solid fa-check"></i>' : String(i + 1);
    });

    // Toggle forms display
    const groups = document.querySelectorAll('.form-tab-group');
    groups.forEach(g => {
      if (g.id === tabId) {
        g.style.display = 'block';
      } else {
        g.style.display = 'none';
      }
    });

    // Update wizard button displays
    const prevBtn = document.getElementById('btn-prev-tab');
    const nextBtn = document.getElementById('btn-next-tab');

    if (currentIdx === 0) {
      prevBtn.style.visibility = 'hidden';
    } else {
      prevBtn.style.visibility = 'visible';
    }

    if (currentIdx === this.EDITOR_TABS.length - 1) {
      nextBtn.innerHTML = '<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Save scenario';
      nextBtn.onclick = () => this.saveScenario();
    } else {
      nextBtn.innerHTML = 'Next <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>';
      nextBtn.onclick = () => this.nextEditorTab();
    }
  },

  nextEditorTab() {
    const idx = this.EDITOR_TABS.indexOf(this.currentFormTab);
    if (idx < this.EDITOR_TABS.length - 1) {
      this.switchEditorTab(this.EDITOR_TABS[idx + 1]);
    }
  },

  prevEditorTab() {
    const idx = this.EDITOR_TABS.indexOf(this.currentFormTab);
    if (idx > 0) {
      this.switchEditorTab(this.EDITOR_TABS[idx - 1]);
    }
  },

  // Dynamic Repeaters management
  addTechOutcomeRow(outcome = '', mapping = '') {
    const container = document.getElementById('tech-outcomes-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-2';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Outcome Description</label>
        <input type="text" class="tech-outcome-desc" value="${esc(outcome)}" placeholder="e.g. Recognise acute PE">
      </div>
      <div class="form-group">
        <label>Curriculum Mapping</label>
        <input type="text" class="tech-outcome-map" value="${esc(mapping)}" placeholder="e.g. MBChB Y5 Acute Care">
      </div>
    `;
    container.appendChild(row);
  },

  addNonTechOutcomeRow(outcome = '', mapping = '') {
    const container = document.getElementById('nontech-outcomes-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-2';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Outcome Description</label>
        <input type="text" class="nontech-outcome-desc" value="${esc(outcome)}" placeholder="e.g. Deliver SBAR handover">
      </div>
      <div class="form-group">
        <label>Framework / Domain</label>
        <input type="text" class="nontech-outcome-map" value="${esc(mapping)}" placeholder="e.g. ANTS - Communication">
      </div>
    `;
    container.appendChild(row);
  },

  addSbarRow(role = '', situation = '', background = '', assessment = '', recommendation = '') {
    const container = document.getElementById('sbar-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Role Receiving Handover</label>
        <input type="text" class="sbar-role" value="${esc(role)}" placeholder="e.g. FY1 Doctor">
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>S - Situation</label>
          <textarea class="sbar-s" rows="2" placeholder="Who/what/where...">${esc(situation)}</textarea>
        </div>
        <div class="form-group">
          <label>B - Background</label>
          <textarea class="sbar-b" rows="2" placeholder="History/context...">${esc(background)}</textarea>
        </div>
      </div>
      <div class="form-row-2">
        <div class="form-group">
          <label>A - Assessment</label>
          <textarea class="sbar-a" rows="2" placeholder="Active concerns...">${esc(assessment)}</textarea>
        </div>
        <div class="form-group">
          <label>R - Recommendation</label>
          <textarea class="sbar-r" rows="2" placeholder="What is needed...">${esc(recommendation)}</textarea>
        </div>
      </div>
    `;
    container.appendChild(row);
  },

  addFacilitatorRow(role = '', responsibilities = '', required = 'Essential') {
    const container = document.getElementById('facilitators-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-3';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Faculty Role</label>
        <input type="text" class="fac-role" value="${esc(role)}" placeholder="e.g. Control room tech">
      </div>
      <div class="form-group">
        <label>Responsibilities</label>
        <input type="text" class="fac-resp" value="${esc(responsibilities)}" placeholder="What they do before/during...">
      </div>
      <div class="form-group">
        <label>Required?</label>
        <select class="fac-req">
          <option value="Essential" ${required === 'Essential' ? 'selected' : ''}>Essential</option>
          <option value="Desirable" ${required === 'Desirable' ? 'selected' : ''}>Desirable</option>
        </select>
      </div>
    `;
    container.appendChild(row);
  },

  addActorRow(role = '', purpose = '', script = '') {
    const container = document.getElementById('actors-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-2';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Confederate Role Name</label>
        <input type="text" class="actor-role" value="${esc(role)}" placeholder="e.g. Ward nurse, Relative">
      </div>
      <div class="form-group">
        <label>Purpose in Scenario</label>
        <input type="text" class="actor-purpose" value="${esc(purpose)}" placeholder="e.g. Provide rescue prompt if PE missed">
      </div>
      <div class="form-group span-all">
        <label>Key Script / Behaviours / Prompt Cues</label>
        <textarea class="actor-script" rows="2" placeholder="What lines they deliver...">${esc(script)}</textarea>
      </div>
    `;
    container.appendChild(row);
  },

  addEquipmentRow(category = 'Airway / Breathing', item = '', qty = '1') {
    const container = document.getElementById('equipment-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-3';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Category</label>
        <select class="equip-cat">
          <option value="Airway / Breathing" ${category === 'Airway / Breathing' ? 'selected' : ''}>Airway / Breathing</option>
          <option value="Circulation" ${category === 'Circulation' ? 'selected' : ''}>Circulation</option>
          <option value="Diagnostics" ${category === 'Diagnostics' ? 'selected' : ''}>Diagnostics</option>
          <option value="Personal Protective Equipment" ${category === 'Personal Protective Equipment' ? 'selected' : ''}>PPE</option>
          <option value="Other / Misc" ${category === 'Other / Misc' ? 'selected' : ''}>Other / Misc</option>
        </select>
      </div>
      <div class="form-group">
        <label>Item Name</label>
        <input type="text" class="equip-item" value="${esc(item)}" placeholder="e.g. 15L Non-rebreathe mask">
      </div>
      <div class="form-group">
        <label>Qty / Notes</label>
        <input type="text" class="equip-qty" value="${esc(qty)}" placeholder="e.g. 1, reservoir intact">
      </div>
    `;
    container.appendChild(row);
  },

  addMedicationRow(drug = '', route = 'SC', strength = '', notes = '') {
    const container = document.getElementById('medications-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-2';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Drug Name</label>
        <input type="text" class="med-drug" value="${esc(drug)}" placeholder="e.g. Enoxaparin">
      </div>
      <div class="form-group">
        <label>Route</label>
        <input type="text" class="med-route" value="${esc(route)}" placeholder="e.g. SC, IV bolus, PO">
      </div>
      <div class="form-group">
        <label>Strength Presented</label>
        <input type="text" class="med-strength" value="${esc(strength)}" placeholder="e.g. 40 mg / 0.4 mL">
      </div>
      <div class="form-group">
        <label>Clinical Notes</label>
        <input type="text" class="med-notes" value="${esc(notes)}" placeholder="e.g. Check weight and allergies first">
      </div>
    `;
    container.appendChild(row);
  },

  addDebriefAnalysisRow(point = '', strategy = 'Advocacy-Inquiry', question = '') {
    const container = document.getElementById('debrief-analysis-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-row-2">
        <div class="form-group">
          <label>Learning Point / Outcome Link</label>
          <input type="text" class="debrief-analysis-point" value="${esc(point)}" placeholder="e.g. Early recognition of VTE">
        </div>
        <div class="form-group">
          <label>Debrief Strategy</label>
          <select class="debrief-analysis-strategy">
            <option value="Advocacy-Inquiry" ${strategy === 'Advocacy-Inquiry' ? 'selected' : ''}>Advocacy-Inquiry (Blended)</option>
            <option value="Plus-Delta" ${strategy === 'Plus-Delta' ? 'selected' : ''}>Plus-Delta (Action focused)</option>
            <option value="Directive Feedback" ${strategy === 'Directive Feedback' ? 'selected' : ''}>Directive Feedback (Lecture/Review)</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>Suggested Question / Scenario Script Prompt</label>
        <textarea class="debrief-analysis-question" rows="2" placeholder="I noticed that... I am curious what you were weighing up?">${esc(question)}</textarea>
      </div>
    `;
    container.appendChild(row);
  },

  addVersionRow(version = '', date = '', author = '', change = '') {
    const container = document.getElementById('history-repeater');
    const row = document.createElement('div');
    row.className = 'repeater-card form-row-2';
    row.innerHTML = `
      <button type="button" class="icon-btn danger repeater-remove" onclick="this.parentElement.remove()" aria-label="Remove this entry" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      <div class="form-group">
        <label>Version</label>
        <input type="text" class="hist-ver" value="${esc(version)}" placeholder="e.g. 1.0">
      </div>
      <div class="form-group">
        <label>Date (DD/MM/YYYY)</label>
        <input type="text" class="hist-date" value="${esc(date)}" placeholder="e.g. 27/05/2026">
      </div>
      <div class="form-group">
        <label>Author</label>
        <input type="text" class="hist-auth" value="${esc(author)}" placeholder="e.g. Dr. Smith">
      </div>
      <div class="form-group">
        <label>Summary of Changes</label>
        <input type="text" class="hist-change" value="${esc(change)}" placeholder="e.g. Initial creation">
      </div>
    `;
    container.appendChild(row);
  },

  // Progression phases repeater is more nested, lets build a custom card
  addPhaseRow(phaseData = null) {
    const container = document.getElementById('phases-repeater');
    const phaseIndex = container.children.length;
    const p = phaseData || {
      phaseName: `Phase ${phaseIndex + 1}`,
      trigger: '',
      duration: '3-5 minutes',
      vitals: { hr: '', rr: '', spo2: '', bp: '', temp: '', gcs: '' },
      patientPresentation: { appearance: '', mood: '', communication: '', keyLines: '' },
      expectedActions: [],
      cues: [],
      investigations: []
    };

    const card = document.createElement('div');
    card.className = 'phase-editor';
    const subRow = (cls1, val1, ph1, cls2, val2, ph2, label) => `
                <div class="inline-row">
                  <input type="text" class="${cls1}" value="${esc(val1)}" placeholder="${ph1}" aria-label="${label} — first field">
                  <input type="text" class="${cls2} grow-2" value="${esc(val2)}" placeholder="${ph2}" aria-label="${label} — detail">
                  <button type="button" class="icon-btn" onclick="this.parentElement.remove()" aria-label="Remove ${label.toLowerCase()}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
                </div>`;
    const vitalField = (cls, key, label, ph) => `
        <div class="form-group">
          <label><span class="vital-dot ${cls}" aria-hidden="true"></span>${label}</label>
          <input type="text" class="phase-vital-${key}" value="${esc(p.vitals?.[key] || '')}" placeholder="${ph}">
        </div>`;
    card.innerHTML = `
      <div class="phase-editor-head">
        <h4>Phase</h4>
        <button type="button" class="btn btn-danger btn-sm" onclick="this.closest('.phase-editor').remove()">
          <i class="fa-solid fa-trash" aria-hidden="true"></i> Delete phase
        </button>
      </div>

      <div class="form-row-2">
        <div class="form-group">
          <label>Phase name</label>
          <input type="text" class="phase-name-input" value="${esc(p.phaseName)}" placeholder="e.g. Baseline, Deterioration, Resolution">
        </div>
        <div class="form-group">
          <label>Expected duration</label>
          <input type="text" class="phase-duration-input" value="${esc(p.duration)}" placeholder="e.g. 3–5 minutes">
        </div>
      </div>

      <div class="form-group">
        <label>Entry trigger</label>
        <input type="text" class="phase-trigger-input" value="${esc(p.trigger)}" placeholder="What starts this phase? e.g. oxygen applied, scenario starts">
      </div>

      <span class="subhead" style="margin-top: var(--space-md);">Target vitals for the simulator</span>
      <div class="form-row-6">
        ${vitalField('vital-hr', 'hr', 'HR (bpm)', '100')}
        ${vitalField('vital-rr', 'rr', 'RR (/min)', '24')}
        ${vitalField('vital-spo2', 'spo2', 'SpO₂ (%)', '91')}
        ${vitalField('vital-bp', 'bp', 'BP (mmHg)', '120/80')}
        ${vitalField('vital-temp', 'temp', 'Temp (°C)', '37.2')}
        ${vitalField('vital-gcs', 'gcs', 'GCS / AVPU', 'A/15')}
      </div>

      <div class="split-2">
        <div class="sub-block">
          <h5 class="block-title">Patient presentation</h5>
          <div class="form-group">
            <label>Appearance &amp; body language</label>
            <input type="text" class="phase-pres-appearance" value="${esc(p.patientPresentation?.appearance || '')}" placeholder="e.g. clutching chest, diaphoretic">
          </div>
          <div class="form-row-2">
            <div class="form-group">
              <label>Mood / affect</label>
              <input type="text" class="phase-pres-mood" value="${esc(p.patientPresentation?.mood || '')}" placeholder="e.g. anxious, cooperative">
            </div>
            <div class="form-group">
              <label>Communication</label>
              <input type="text" class="phase-pres-comm" value="${esc(p.patientPresentation?.communication || '')}" placeholder="e.g. short sentences">
            </div>
          </div>
          <div class="form-group">
            <label>Scripted patient lines</label>
            <textarea class="phase-pres-lines" rows="2" placeholder="What the patient says, e.g. “It hurts when I breathe in.”">${esc(p.patientPresentation?.keyLines || '')}</textarea>
          </div>
        </div>

        <div class="sub-block">
          <h5 class="block-title">Investigations available</h5>
          <div class="phase-investigations-repeater">
            ${(p.investigations || []).map(inv => subRow('inv-name', inv.name, 'e.g. 12-lead ECG', 'inv-result', inv.result, 'e.g. Sinus tachycardia', 'Investigation')).join('')}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addPhaseInvestigationRow(this)">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add investigation
          </button>
        </div>
      </div>

      <div class="split-2">
        <div class="sub-block">
          <h5 class="block-title is-success"><i class="fa-solid fa-check" aria-hidden="true"></i> Expected learner actions</h5>
          <div class="phase-actions-repeater">
            ${(p.expectedActions || []).map(act => subRow('act-role', act.role, 'e.g. Lead, Team', 'act-desc', act.action, 'e.g. Start 15 L O₂', 'Action')).join('')}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addPhaseExpectedActionRow(this)">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add expected action
          </button>
        </div>

        <div class="sub-block">
          <h5 class="block-title is-warning"><i class="fa-solid fa-life-ring" aria-hidden="true"></i> Rescue prompts &amp; cues</h5>
          <div class="phase-cues-repeater">
            ${(p.cues || []).map(cue => subRow('cue-cond', cue.condition, 'e.g. If no action after 5 min', 'cue-prompt', cue.cue, 'e.g. SP complains of calf pain', 'Prompt')).join('')}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addPhaseCueRow(this)">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add rescue prompt
          </button>
        </div>
      </div>
    `;
    container.appendChild(card);
  },

  // One compact two-field row inside a phase sub-block (investigation,
  // expected action or cue). Class names are what saveScenario() reads.
  addPhaseSubRow(btn, repeaterClass, cls1, ph1, cls2, ph2, label) {
    const container = btn.parentElement.querySelector(repeaterClass);
    const row = document.createElement('div');
    row.className = 'inline-row';
    row.innerHTML = `
      <input type="text" class="${cls1}" placeholder="${ph1}" aria-label="${label} — first field">
      <input type="text" class="${cls2} grow-2" placeholder="${ph2}" aria-label="${label} — detail">
      <button type="button" class="icon-btn" onclick="this.parentElement.remove()" aria-label="Remove ${label.toLowerCase()}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    `;
    container.appendChild(row);
    row.querySelector('input').focus();
  },

  addPhaseInvestigationRow(btn) {
    this.addPhaseSubRow(btn, '.phase-investigations-repeater', 'inv-name', 'e.g. ABG, ECG', 'inv-result', 'e.g. Result description', 'Investigation');
  },

  addPhaseExpectedActionRow(btn) {
    this.addPhaseSubRow(btn, '.phase-actions-repeater', 'act-role', 'e.g. Lead, Team', 'act-desc', 'e.g. Perform A–E assessment', 'Action');
  },

  addPhaseCueRow(btn) {
    this.addPhaseSubRow(btn, '.phase-cues-repeater', 'cue-cond', 'e.g. If PE missed at 5 min', 'cue-prompt', 'e.g. SP nurse asks: is the leg swollen?', 'Prompt');
  },

  // Build the Wizard markup dynamically
  buildScenarioWizardForm(existingData = null) {
    const content = document.getElementById('form-tabs-content');
    if (!content) return;

    // Reset tabs
    this.currentFormTab = 'tab-general';

    // Templates prefilled or blank
    const s = existingData || {
      id: '', code: '', title: '', version: '1.0', lastReviewed: '', nextReviewDue: '',
      authors: '', clinicalReviewer: '', educationalReviewer: '', basedOnRealCase: false, realCaseNotes: '',
      overview: { summary: '', targetLearners: '', prerequisites: '', modality: '', location: '', duration: 15, debriefDuration: 30, totalSessionTime: 60 },
      patientInfo: { demographics: { name: '', age: '', sex: '', weight: '', identifier: '' }, background: { presentingComplaint: '', history: '', pastMedicalHistory: '', currentMedications: '', allergies: '', socialHistory: '', ice: '' } },
      prebrief: { lead: '', duration: 10, notes: '', checklist: [] },
      debrief: { reactions: { question: '', duration: 3 }, description: { question: '', duration: 3 }, analysis: [], summary: { question: '', points: [], duration: 4 } },
      references: { guidelines: '', evidenceBase: '', preLearning: '', relatedScenarios: '' }
    };

    // Editors must place a NEW scenario into one of their allocated programmes
    // (they can only edit scenarios that live in their programmes). Admins
    // manage programme membership separately, so they don't see this selector.
    const showProgrammePicker = api.isEditor() && !existingData;
    const editorProgrammes = showProgrammePicker ? this.myEditableProgrammes() : [];
    const programmePickerHtml = showProgrammePicker ? `
        <div class="form-group">
          <label for="form-programme">Programme <span class="required-mark" aria-hidden="true">*</span> <span class="label-hint">— the new scenario is added to this programme</span></label>
          <select id="form-programme" required>
            ${editorProgrammes.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
          </select>
        </div>` : '';

    content.innerHTML = `
      <!-- TAB 1: GENERAL & GOVERNANCE -->
      <div id="tab-general" class="form-tab-group">
        <h3 class="form-section-title">Governance & identification</h3>
        ${programmePickerHtml}
        <div class="form-row-3">
          <div class="form-group">
            <label for="form-code">Scenario Code</label>
            <input type="text" id="form-code" value="${esc(s.code)}" placeholder="e.g. UHB-UG-PE-01">
          </div>
          <div class="form-group">
            <label for="form-title">Scenario Title</label>
            <input type="text" id="form-title" value="${esc(s.title)}" placeholder="e.g. Acute Pulmonary Embolism">
          </div>
          <div class="form-group">
            <label for="form-version">Version</label>
            <input type="text" id="form-version" value="${esc(s.version)}" placeholder="e.g. 1.0">
          </div>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-lastReviewed">Last Reviewed Date</label>
            <input type="text" id="form-lastReviewed" value="${esc(s.lastReviewed)}" placeholder="DD/MM/YYYY">
          </div>
          <div class="form-group">
            <label for="form-nextReviewDue">Next Review Due Date</label>
            <input type="text" id="form-nextReviewDue" value="${esc(s.nextReviewDue)}" placeholder="DD/MM/YYYY">
          </div>
        </div>

        <div class="form-group">
          <label for="form-authors">Author(s)</label>
          <input type="text" id="form-authors" value="${esc(s.authors)}" placeholder="Names, roles, institutions">
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-clinicalReviewer">Clinical Sign-Off Reviewer</label>
            <input type="text" id="form-clinicalReviewer" value="${esc(s.clinicalReviewer)}" placeholder="Name, role, date signed off">
          </div>
          <div class="form-group">
            <label for="form-educationalReviewer">Educational Sign-Off Reviewer</label>
            <input type="text" id="form-educationalReviewer" value="${esc(s.educationalReviewer)}" placeholder="Name, role, date signed off">
          </div>
        </div>

        <div class="option-card">
          <label class="check-row">
            <input type="checkbox" id="form-basedOnRealCase" ${s.basedOnRealCase ? 'checked' : ''} onchange="document.getElementById('real-case-notes-wrapper').style.display = this.checked ? 'block' : 'none'">
            <span>Based on a real clinical case?</span>
          </label>
          <div id="real-case-notes-wrapper" class="form-group" style="display: ${s.basedOnRealCase ? 'block' : 'none'};">
            <label for="form-realCaseNotes">Anonymisation / Sourcing Notes</label>
            <textarea id="form-realCaseNotes" rows="2" placeholder="e.g. Case anonymised from emergency admission at UHB.">${esc(s.realCaseNotes || '')}</textarea>
          </div>
        </div>

        <h3 class="form-section-title">Overview</h3>
        <div class="form-group">
          <label for="form-summary">Scenario Summary (At-A-Glance)</label>
          <textarea id="form-summary" rows="3" placeholder="2-3 sentences. Summarise what happens and what is being tested.">${esc(s.overview?.summary || '')}</textarea>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-targetLearners">Target Learners</label>
            <input type="text" id="form-targetLearners" value="${esc(s.overview?.targetLearners || '')}" placeholder="e.g. Final Year Medical Students, FY1s">
          </div>
          <div class="form-group">
            <label for="form-prerequisites">Pre-requisites</label>
            <input type="text" id="form-prerequisites" value="${esc(s.overview?.prerequisites || '')}" placeholder="e.g. E-learning Module 4, A-E prebriefing pack">
          </div>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-modality">Modality</label>
            <select id="form-modality">
              <option value="High-fidelity manikin" ${s.overview?.modality === 'High-fidelity manikin' ? 'selected' : ''}>High-fidelity manikin</option>
              <option value="Simulated participant / Actor" ${s.overview?.modality === 'Simulated participant / Actor' ? 'selected' : ''}>Simulated participant / Actor</option>
              <option value="Hybrid (Manikin + Actor)" ${s.overview?.modality === 'Hybrid (Manikin + Actor)' ? 'selected' : ''}>Hybrid (Manikin + Actor)</option>
              <option value="Low-fidelity task trainer" ${s.overview?.modality === 'Low-fidelity task trainer' ? 'selected' : ''}>Low-fidelity task trainer</option>
            </select>
          </div>
          <div class="form-group">
            <label for="form-location">Physical Location</label>
            <input type="text" id="form-location" value="${esc(s.overview?.location || '')}" placeholder="e.g. Sim Ward, Bed 2, ED Cubicle">
          </div>
        </div>

        <div class="form-row-3">
          <div class="form-group">
            <label for="form-duration">Scenario Run Time (min)</label>
            <input type="number" id="form-duration" value="${esc(s.overview?.duration || 15)}">
          </div>
          <div class="form-group">
            <label for="form-debriefDuration">Debrief Run Time (min)</label>
            <input type="number" id="form-debriefDuration" value="${esc(s.overview?.debriefDuration || 30)}">
          </div>
          <div class="form-group">
            <label for="form-totalSessionTime">Total Session Time (min)</label>
            <input type="number" id="form-totalSessionTime" value="${esc(s.overview?.totalSessionTime || 60)}">
          </div>
        </div>
      </div>

      <!-- TAB 2: LEARNING OUTCOMES -->
      <div id="tab-outcomes" class="form-tab-group" style="display:none;">
        <div class="form-section-head">
          <h3 class="form-section-title">Technical / clinical outcomes</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addTechOutcomeRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add outcome
          </button>
        </div>
        <div id="tech-outcomes-repeater">
          <!-- Populated dynamically -->
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">Non-technical / behavioural outcomes</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addNonTechOutcomeRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add outcome
          </button>
        </div>
        <div id="nontech-outcomes-repeater">
          <!-- Populated dynamically -->
        </div>
      </div>

      <!-- TAB 3: PATIENT INFO & SBAR -->
      <div id="tab-patient" class="form-tab-group" style="display:none;">
        <h3 class="form-section-title">Patient demographics</h3>
        <div class="form-row-3">
          <div class="form-group">
            <label for="form-patName">Patient Name</label>
            <input type="text" id="form-patName" value="${esc(s.patientInfo?.demographics?.name || '')}" placeholder="e.g. Sam Phillips">
          </div>
          <div class="form-group">
            <label for="form-patAge">Age</label>
            <input type="text" id="form-patAge" value="${esc(s.patientInfo?.demographics?.age || '')}" placeholder="e.g. 42 yrs">
          </div>
          <div class="form-group">
            <label for="form-patSex">Sex</label>
            <input type="text" id="form-patSex" value="${esc(s.patientInfo?.demographics?.sex || '')}" placeholder="e.g. M / F / Unisex">
          </div>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-patWeight">Weight (kg)</label>
            <input type="text" id="form-patWeight" value="${esc(s.patientInfo?.demographics?.weight || '')}" placeholder="e.g. 87 kg">
          </div>
          <div class="form-group">
            <label for="form-patIdentifier">Patient MRN / NHS Number</label>
            <input type="text" id="form-patIdentifier" value="${esc(s.patientInfo?.demographics?.identifier || '')}" placeholder="Optional identifier">
          </div>
        </div>

        <h3 class="form-section-title">Clinical background</h3>
        <div class="form-group">
          <label for="form-patPC">Presenting Complaint (Lay Words)</label>
          <input type="text" id="form-patPC" value="${esc(s.patientInfo?.background?.presentingComplaint || '')}" placeholder="What the patient complains of...">
        </div>
        <div class="form-group">
          <label for="form-patHistory">History of Presenting Complaint</label>
          <textarea id="form-patHistory" rows="3" placeholder="Detailed clinical timeline...">${esc(s.patientInfo?.background?.history || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-patPMH">Past Medical History</label>
          <textarea id="form-patPMH" rows="2" placeholder="List any previous conditions/surgeries...">${esc(s.patientInfo?.background?.pastMedicalHistory || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-patMeds">Current Medications</label>
          <textarea id="form-patMeds" rows="2" placeholder="Drugs, doses, frequencies...">${esc(s.patientInfo?.background?.currentMedications || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-patAllergies">Allergies & Reactions</label>
          <input type="text" id="form-patAllergies" value="${esc(s.patientInfo?.background?.allergies || '')}" placeholder="e.g. Penicillin (anaphylaxis)">
        </div>
        <div class="form-group">
          <label for="form-patSocial">Social & Family History</label>
          <textarea id="form-patSocial" rows="2" placeholder="Smoking, alcohol, support, occupation...">${esc(s.patientInfo?.background?.socialHistory || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-patICE">Ideas, Concerns, Expectations (ICE)</label>
          <textarea id="form-patICE" rows="2" placeholder="Optional. Highly useful for communication briefs...">${esc(s.patientInfo?.background?.ice || '')}</textarea>
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">Learner handovers (SBAR)</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addSbarRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add handover
          </button>
        </div>
        <div id="sbar-repeater">
          <!-- Populated dynamically -->
        </div>
      </div>

      <!-- TAB 4: FACULTY & SETUP -->
      <div id="tab-setup" class="form-tab-group" style="display:none;">
        <div class="form-section-head">
          <h3 class="form-section-title">Facilitator team</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addFacilitatorRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add facilitator
          </button>
        </div>
        <div id="facilitators-repeater">
          <!-- Populated dynamically -->
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">In-scenario confederate / SP roles</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addActorRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add role
          </button>
        </div>
        <div id="actors-repeater">
          <!-- Populated dynamically -->
        </div>

        <h3 class="form-section-title">Environment at scenario start</h3>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-setup-location">Location / Setting</label>
            <input type="text" id="form-setup-location" value="${esc(s.environment?.setup?.location || '')}" placeholder="e.g. Simulation Ward - Bay 2, curtains closed">
          </div>
          <div class="form-group">
            <label for="form-setup-simulator">Simulator Model</label>
            <input type="text" id="form-setup-simulator" value="${esc(s.environment?.setup?.simulator || '')}" placeholder="e.g. SimMan 3G / Actor with moulage">
          </div>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-setup-position">Patient Position</label>
            <input type="text" id="form-setup-position" value="${esc(s.environment?.setup?.position || '')}" placeholder="e.g. Semi-upright in bed, fully clothed">
          </div>
          <div class="form-group">
            <label for="form-setup-monitor">Monitor Setup</label>
            <input type="text" id="form-setup-monitor" value="${esc(s.environment?.setup?.monitorSetup || '')}" placeholder="e.g. Blank vitals monitor active">
          </div>
        </div>

        <div class="form-row-3">
          <div class="form-group">
            <label for="form-setup-access">Vascular Access</label>
            <input type="text" id="form-setup-access" value="${esc(s.environment?.setup?.vascularAccess || '')}" placeholder="e.g. 20G right ACF cannula patent">
          </div>
          <div class="form-group">
            <label for="form-setup-oxygen">Oxygen at Start</label>
            <input type="text" id="form-setup-oxygen" value="${esc(s.environment?.setup?.oxygenAtStart || '')}" placeholder="e.g. 2L/min via nasal cannula">
          </div>
          <div class="form-group">
            <label for="form-setup-fluids">Fluids Running</label>
            <input type="text" id="form-setup-fluids" value="${esc(s.environment?.setup?.fluidsRunning || '')}" placeholder="e.g. None / Normal saline running">
          </div>
        </div>

        <div class="form-group">
          <label for="form-setup-moulage">Moulage & Cosmetics Details</label>
          <input type="text" id="form-setup-moulage" value="${esc(s.environment?.setup?.moulage || '')}" placeholder="e.g. Swelling and redness on left calf, sweat on forehead">
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">Equipment checklist</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addEquipmentRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add item
          </button>
        </div>
        <div id="equipment-repeater">
          <!-- Populated dynamically -->
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">Medications available</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addMedicationRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add medication
          </button>
        </div>
        <div id="medications-repeater">
          <!-- Populated dynamically -->
        </div>
      </div>

      <!-- TAB 5: PROGRESSION -->
      <div id="tab-progression" class="form-tab-group" style="display:none;">
        <div class="form-section-head">
          <div>
            <h3 class="form-section-title">Progression phases</h3>
            <p>Build the scenario in steps, e.g. baseline → deterioration → resolution, each with its own trigger and target vitals.</p>
          </div>
          <button type="button" class="btn btn-secondary" onclick="components.addPhaseRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add phase
          </button>
        </div>
        
        <div id="phases-repeater">
          <!-- Populated dynamically -->
        </div>
      </div>

      <!-- TAB 6: PREBRIEF & DEBRIEF -->
      <div id="tab-debrief" class="form-tab-group" style="display:none;">
        <h3 class="form-section-title">Prebrief</h3>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-prebrief-lead">Prebrief Lead Facilitator</label>
            <input type="text" id="form-prebrief-lead" value="${esc(s.prebrief?.lead || '')}" placeholder="e.g. Lead Facilitator">
          </div>
          <div class="form-group">
            <label for="form-prebrief-duration">Prebrief Duration (min)</label>
            <input type="number" id="form-prebrief-duration" value="${esc(s.prebrief?.duration || 10)}">
          </div>
        </div>
        <div class="form-group">
          <label for="form-prebrief-notes">Prebrief Local Variations / Specific Notes</label>
          <textarea id="form-prebrief-notes" rows="2" placeholder="e.g. Focus on checking safety protocols for high fidelity manikin.">${esc(s.prebrief?.notes || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-prebrief-checklist">Safety & Contract Checklist (One item per line)</label>
          <textarea id="form-prebrief-checklist" rows="5" placeholder="Introductions and housekeeping&#10;Fiction contract&#10;Basic assumption&#10;Confidentiality&#10;Orientation to simulator">${esc((s.prebrief?.checklist || []).join('\n'))}</textarea>
        </div>

        <h3 class="form-section-title">PEARLS debrief guidance</h3>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-debrief-reactions">Phase 1 - Reactions Question</label>
            <input type="text" id="form-debrief-reactions" value="${esc(s.debrief?.reactions?.question || '')}" placeholder="e.g. How are you feeling?">
          </div>
          <div class="form-group">
            <label for="form-debrief-reactions-dur">Reactions Duration (min)</label>
            <input type="number" id="form-debrief-reactions-dur" value="${esc(s.debrief?.reactions?.duration || 3)}">
          </div>
        </div>

        <div class="form-row-2">
          <div class="form-group">
            <label for="form-debrief-desc">Phase 2 - Description Question</label>
            <input type="text" id="form-debrief-desc" value="${esc(s.debrief?.description?.question || '')}" placeholder="e.g. Can someone summarise the case?">
          </div>
          <div class="form-group">
            <label for="form-debrief-desc-dur">Description Duration (min)</label>
            <input type="number" id="form-debrief-desc-dur" value="${esc(s.debrief?.description?.duration || 3)}">
          </div>
        </div>

        <div class="form-section-head" style="margin-top: var(--space-sm);">
          <h4 class="field-label" style="margin:0;">Phase 3 — analysis questions</h4>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addDebriefAnalysisRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add question
          </button>
        </div>
        <div id="debrief-analysis-repeater">
          <!-- Populated dynamically -->
        </div>

        <div class="form-row-2 mt-md">
          <div class="form-group">
            <label for="form-debrief-sum">Phase 4 - Summary Closing Prompt</label>
            <input type="text" id="form-debrief-sum" value="${esc(s.debrief?.summary?.question || '')}" placeholder="e.g. What are the takeaway points?">
          </div>
          <div class="form-group">
            <label for="form-debrief-sum-dur">Summary Duration (min)</label>
            <input type="number" id="form-debrief-sum-dur" value="${esc(s.debrief?.summary?.duration || 4)}">
          </div>
        </div>
        <div class="form-group">
          <label for="form-debrief-sum-points">Core Faculty Take-Home Points (One item per line)</label>
          <textarea id="form-debrief-sum-points" rows="3" placeholder="Complete A-E check before escalation&#10;LMWH treatment dosing guidelines">${esc((s.debrief?.summary?.points || []).join('\n'))}</textarea>
        </div>
      </div>

      <!-- TAB 7: ASPIH & REFERENCES -->
      <div id="tab-aspih" class="form-tab-group" style="display:none;">
        <h3 class="form-section-title">ASPiH 2023 standards mapping</h3>
        
        <div class="aspih-list">
          ${[
            'Core values (safety, EDI, sustainability, excellence)',
            'Faculty — trained, competent, continuously developing',
            'Simulated participants trained for role',
            'Activity — needs-based, aligned learning outcomes',
            'Activity — evidence-informed design',
            'Activity — structured prebrief and debrief',
            'Resources — equipment and environment fit for purpose',
            'Governance — review, sign-off, version control'
          ].map((domain, index) => {
            const match = s.aspihMapping ? s.aspihMapping.find(m => m.domain === domain) : null;
            return `
              <div class="aspih-item">
                <div class="aspih-item-head">
                  <span id="aspih-label-${index}">${esc(domain)}</span>
                  <label class="check-row">
                    <input type="checkbox" class="aspih-cb" data-domain="${esc(domain)}" ${!match || match.status ? 'checked' : ''}>
                    <span>Met</span>
                  </label>
                </div>
                <input type="text" class="aspih-desc" data-domain="${esc(domain)}" value="${esc(match ? match.coveredBy : `Addresses requirements in relevant scenario protocols.`)}" class="input-sm" aria-labelledby="aspih-label-${index}">
              </div>
            `;
          }).join('')}
        </div>

        <h3 class="form-section-title">References & supporting materials</h3>
        <div class="form-group">
          <label for="form-ref-guidelines">Clinical Guidelines Referenced</label>
          <input type="text" id="form-ref-guidelines" value="${esc(s.references?.guidelines || '')}" placeholder="e.g. NICE NG158 PE Guidelines">
        </div>
        <div class="form-group">
          <label for="form-ref-evidence">Evidence Base / Key Papers</label>
          <input type="text" id="form-ref-evidence" value="${esc(s.references?.evidenceBase || '')}" placeholder="Author, title, year or DOI">
        </div>
        <div class="form-group">
          <label for="form-ref-prelearn">Pre-learning Links</label>
          <input type="text" id="form-ref-prelearn" value="${esc(s.references?.preLearning || '')}" placeholder="Moodle, intranet or article links">
        </div>
        <div class="form-group">
          <label for="form-ref-related">Related Scenarios</label>
          <input type="text" id="form-ref-related" value="${esc(s.references?.relatedScenarios || '')}" placeholder="IDs or titles of related exercises">
        </div>

        <div class="form-section-head">
          <h3 class="form-section-title">Version history</h3>
          <button type="button" class="btn btn-secondary btn-sm" onclick="components.addVersionRow()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Add version
          </button>
        </div>
        <div id="history-repeater">
          <!-- Populated dynamically -->
        </div>
      </div>
    `;

    // Populate arrays
    if (existingData) {
      document.getElementById('form-scenario-id').value = s.id;

      // Derive the repeater source lists from the scenario being edited.
      const techOutcomes = s.learningOutcomes?.technical || [];
      const nonTechOutcomes = s.learningOutcomes?.nonTechnical || [];
      const handovers = s.handover || [];
      const facilitators = s.faculty?.facilitators || [];
      const SPs = s.faculty?.inScenarioRoles || [];
      const equipment = s.environment?.equipment || [];
      const medications = s.environment?.medications || [];
      const progression = s.progression || [];
      const versionHistory = s.versionHistory || [];

      techOutcomes.forEach(o => this.addTechOutcomeRow(o.outcome, o.mapping));
      nonTechOutcomes.forEach(o => this.addNonTechOutcomeRow(o.outcome, o.mapping));
      handovers.forEach(h => this.addSbarRow(h.role, h.situation, h.background, h.assessment, h.recommendation));
      facilitators.forEach(f => this.addFacilitatorRow(f.role, f.responsibilities, f.required));
      SPs.forEach(sp => this.addActorRow(sp.role, sp.purpose, sp.script));
      equipment.forEach(e => this.addEquipmentRow(e.category, e.item, e.qty));
      medications.forEach(m => this.addMedicationRow(m.drug, m.route, m.strength, m.notes));
      progression.forEach(p => this.addPhaseRow(p));
      versionHistory.forEach(v => this.addVersionRow(v.version, v.date, v.author, v.change));
    } else {
      document.getElementById('form-scenario-id').value = '';
      // Seed initial blank repeaters for a better starting view
      this.addTechOutcomeRow();
      this.addNonTechOutcomeRow();
      this.addSbarRow('Lead Clinician / FY1');
      this.addFacilitatorRow('Session Director');
      this.addEquipmentRow();
      this.addPhaseRow();
      this.addVersionRow('1.0', new Date().toLocaleDateString('en-GB'), api.user?.name || 'Author', 'Initial version');
    }

    this.switchEditorTab('tab-general');
  },

  editScenarioForm(id) {
    api.getScenario(id).then(scenario => {
      document.getElementById('editor-title').innerText = `Edit: ${scenario.title}`;
      this.buildScenarioWizardForm(scenario);
      app.navigate('scenario-form');
    }).catch(err => app.showToast(err.message, 'error'));
  },

  newScenarioForm() {
    document.getElementById('editor-title').innerText = 'New scenario';
    this.buildScenarioWizardForm(null);
    app.navigate('scenario-form');
  },

  // Save / Submit form data
  async saveScenario() {
    const code = document.getElementById('form-code').value;
    const title = document.getElementById('form-title').value;
    
    if (!code || !title) {
      app.showToast('Scenario code and title are required!', 'error');
      this.switchEditorTab('tab-general');
      return;
    }

    const id = document.getElementById('form-scenario-id').value;

    // Pull Outcomes
    const technical = Array.from(document.querySelectorAll('#tech-outcomes-repeater .repeater-card')).map((row, idx) => ({
      id: idx + 1,
      outcome: row.querySelector('.tech-outcome-desc').value,
      mapping: row.querySelector('.tech-outcome-map').value
    }));

    const nonTechnical = Array.from(document.querySelectorAll('#nontech-outcomes-repeater .repeater-card')).map((row, idx) => ({
      id: idx + 1,
      outcome: row.querySelector('.nontech-outcome-desc').value,
      mapping: row.querySelector('.nontech-outcome-map').value
    }));

    // Pull SBAR Handover
    const handover = Array.from(document.querySelectorAll('#sbar-repeater .repeater-card')).map(row => ({
      role: row.querySelector('.sbar-role').value,
      situation: row.querySelector('.sbar-s').value,
      background: row.querySelector('.sbar-b').value,
      assessment: row.querySelector('.sbar-a').value,
      recommendation: row.querySelector('.sbar-r').value
    }));

    // Pull Faculty & setup
    const facilitators = Array.from(document.querySelectorAll('#facilitators-repeater .repeater-card')).map(row => ({
      role: row.querySelector('.fac-role').value,
      responsibilities: row.querySelector('.fac-resp').value,
      required: row.querySelector('.fac-req').value
    }));

    const inScenarioRoles = Array.from(document.querySelectorAll('#actors-repeater .repeater-card')).map(row => ({
      role: row.querySelector('.actor-role').value,
      purpose: row.querySelector('.actor-purpose').value,
      script: row.querySelector('.actor-script').value
    }));

    const equipment = Array.from(document.querySelectorAll('#equipment-repeater .repeater-card')).map(row => ({
      category: row.querySelector('.equip-cat').value,
      item: row.querySelector('.equip-item').value,
      qty: row.querySelector('.equip-qty').value
    }));

    const medications = Array.from(document.querySelectorAll('#medications-repeater .repeater-card')).map(row => ({
      drug: row.querySelector('.med-drug').value,
      route: row.querySelector('.med-route').value,
      strength: row.querySelector('.med-strength').value,
      notes: row.querySelector('.med-notes').value
    }));

    // Pull ASPiH
    const aspihMapping = Array.from(document.querySelectorAll('.aspih-cb')).map(cb => {
      const dom = cb.getAttribute('data-domain');
      // Fix: Querying standard class name and matching domain property in JS array iteration
      // This completely avoids DOMException syntax errors caused by parentheses in CSS attribute selectors
      const descInput = Array.from(document.querySelectorAll('.aspih-desc')).find(input => input.getAttribute('data-domain') === dom);
      return {
        domain: dom,
        coveredBy: descInput ? descInput.value : '',
        status: cb.checked
      };
    });

    // Pull Version History
    const versionHistory = Array.from(document.querySelectorAll('#history-repeater .repeater-card')).map(row => ({
      version: row.querySelector('.hist-ver').value,
      date: row.querySelector('.hist-date').value,
      author: row.querySelector('.hist-auth').value,
      change: row.querySelector('.hist-change').value
    }));

    // Pull Progression Phases
    const phases = Array.from(document.querySelectorAll('#phases-repeater > .phase-editor'));
    const progression = phases.map(card => {
      const phaseName = card.querySelector('.phase-name-input').value;
      const duration = card.querySelector('.phase-duration-input').value;
      const trigger = card.querySelector('.phase-trigger-input').value;

      const vitals = {
        hr: card.querySelector('.phase-vital-hr').value,
        rr: card.querySelector('.phase-vital-rr').value,
        spo2: card.querySelector('.phase-vital-spo2').value,
        bp: card.querySelector('.phase-vital-bp').value,
        temp: card.querySelector('.phase-vital-temp').value,
        gcs: card.querySelector('.phase-vital-gcs').value
      };

      const patientPresentation = {
        appearance: card.querySelector('.phase-pres-appearance').value,
        mood: card.querySelector('.phase-pres-mood').value,
        communication: card.querySelector('.phase-pres-comm').value,
        keyLines: card.querySelector('.phase-pres-lines').value
      };

      const investigations = Array.from(card.querySelectorAll('.phase-investigations-repeater > div')).map(row => ({
        name: row.querySelector('.inv-name').value,
        result: row.querySelector('.inv-result').value
      }));

      const expectedActions = Array.from(card.querySelectorAll('.phase-actions-repeater > div')).map(row => ({
        role: row.querySelector('.act-role').value,
        action: row.querySelector('.act-desc').value
      }));

      const cues = Array.from(card.querySelectorAll('.phase-cues-repeater > div')).map(row => ({
        condition: row.querySelector('.cue-cond').value,
        cue: row.querySelector('.cue-prompt').value
      }));

      return { phaseName, trigger, duration, vitals, patientPresentation, investigations, expectedActions, cues };
    });

    // Debrief data
    const p1Notes = document.getElementById('form-prebrief-checklist').value;
    const prebrief = {
      lead: document.getElementById('form-prebrief-lead').value,
      duration: parseInt(document.getElementById('form-prebrief-duration').value) || 10,
      notes: document.getElementById('form-prebrief-notes').value,
      checklist: p1Notes ? p1Notes.split('\n').filter(l => l.trim().length > 0) : []
    };

    const sumPointsNotes = document.getElementById('form-debrief-sum-points').value;
    const debrief = {
      reactions: {
        question: document.getElementById('form-debrief-reactions').value,
        duration: parseInt(document.getElementById('form-debrief-reactions-dur').value) || 3
      },
      description: {
        question: document.getElementById('form-debrief-desc').value,
        duration: parseInt(document.getElementById('form-debrief-desc-dur').value) || 3
      },
      analysis: Array.from(document.querySelectorAll('#debrief-analysis-repeater .repeater-card')).map(row => ({
        point: row.querySelector('.debrief-analysis-point').value,
        strategy: row.querySelector('.debrief-analysis-strategy').value,
        question: row.querySelector('.debrief-analysis-question').value
      })),
      summary: {
        question: document.getElementById('form-debrief-sum').value,
        points: sumPointsNotes ? sumPointsNotes.split('\n').filter(l => l.trim().length > 0) : [],
        duration: parseInt(document.getElementById('form-debrief-sum-dur').value) || 4
      }
    };

    // References
    const references = {
      guidelines: document.getElementById('form-ref-guidelines').value,
      evidenceBase: document.getElementById('form-ref-evidence').value,
      preLearning: document.getElementById('form-ref-prelearn').value,
      relatedScenarios: document.getElementById('form-ref-related').value
    };

    // Assemble final JSON scenario payload
    const payload = {
      id: id || `scenario_${Date.now()}`,
      code,
      title,
      version: document.getElementById('form-version').value,
      lastReviewed: document.getElementById('form-lastReviewed').value,
      nextReviewDue: document.getElementById('form-nextReviewDue').value,
      authors: document.getElementById('form-authors').value,
      clinicalReviewer: document.getElementById('form-clinicalReviewer').value,
      educationalReviewer: document.getElementById('form-educationalReviewer').value,
      basedOnRealCase: document.getElementById('form-basedOnRealCase').checked,
      realCaseNotes: document.getElementById('form-basedOnRealCase').checked ? document.getElementById('form-realCaseNotes').value : '',
      overview: {
        summary: document.getElementById('form-summary').value,
        targetLearners: document.getElementById('form-targetLearners').value,
        prerequisites: document.getElementById('form-prerequisites').value,
        modality: document.getElementById('form-modality').value,
        location: document.getElementById('form-location').value,
        duration: parseInt(document.getElementById('form-duration').value) || 15,
        debriefDuration: parseInt(document.getElementById('form-debriefDuration').value) || 30,
        totalSessionTime: parseInt(document.getElementById('form-totalSessionTime').value) || 60
      },
      learningOutcomes: { technical, nonTechnical },
      patientInfo: {
        demographics: {
          name: document.getElementById('form-patName').value,
          age: document.getElementById('form-patAge').value,
          sex: document.getElementById('form-patSex').value,
          weight: document.getElementById('form-patWeight').value,
          identifier: document.getElementById('form-patIdentifier').value
        },
        background: {
          presentingComplaint: document.getElementById('form-patPC').value,
          history: document.getElementById('form-patHistory').value,
          pastMedicalHistory: document.getElementById('form-patPMH').value,
          currentMedications: document.getElementById('form-patMeds').value,
          allergies: document.getElementById('form-patAllergies').value,
          socialHistory: document.getElementById('form-patSocial').value,
          ice: document.getElementById('form-patICE').value
        }
      },
      handover, faculty: { facilitators, inScenarioRoles },
      environment: {
        setup: {
          location: document.getElementById('form-setup-location').value,
          simulator: document.getElementById('form-setup-simulator').value,
          position: document.getElementById('form-setup-position').value,
          monitorSetup: document.getElementById('form-setup-monitor').value,
          vascularAccess: document.getElementById('form-setup-access').value,
          oxygenAtStart: document.getElementById('form-setup-oxygen').value,
          fluidsRunning: document.getElementById('form-setup-fluids').value,
          moulage: document.getElementById('form-setup-moulage').value
        },
        equipment, medications
      },
      progression, prebrief, debrief, aspihMapping, references, versionHistory
    };

    // Editors creating a scenario must attach it to one of their programmes;
    // the server validates this against their actual allocations.
    const programmeSelect = document.getElementById('form-programme');
    if (!id && programmeSelect) {
      if (!programmeSelect.value) {
        app.showToast('Please choose a programme for the new scenario.', 'error');
        this.switchEditorTab('tab-general');
        return;
      }
      payload.programmeId = programmeSelect.value;
    }

    try {
      if (id) {
        await api.updateScenario(id, payload);
        app.showToast('Scenario updated successfully!', 'success');
      } else {
        await api.createScenario(payload);
        app.showToast('Scenario created successfully!', 'success');
      }
      
      await this.init(); // reload local lists
      this.viewScenarioDetail(payload.id); // go to details view
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },


  // --- 10. USER ADMINISTRATION LIFECYCLE ---

  adminUsersState: {
    users: [],
    selected: new Set(),
    query: '',
    roleFilter: 'all'
  },

  async renderAdminUsersView() {
    const tbody = document.getElementById('admin-users-tbody');
    if (!tbody) return;

    try {
      this.adminUsersState.users = await api.getUsers();
      this.adminUsersState.selected.clear();
      this.renderUsersTable();
    } catch (err) {
      app.showToast('Failed to load users: ' + err.message, 'error');
    }
  },

  filterUsers() {
    this.adminUsersState.query = document.getElementById('user-search')?.value.toLowerCase() || '';
    this.adminUsersState.roleFilter = document.getElementById('user-role-filter')?.value || 'all';
    this.renderUsersTable();
  },

  visibleUsers() {
    const { users, query, roleFilter } = this.adminUsersState;
    return users
      .filter(u =>
        (roleFilter === 'all' || u.role === roleFilter) &&
        (!query || u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query)))
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  // Accounts with no sign-in this many days are flagged as stale (a prompt
  // to prune). Never-logged-in accounts are always treated as stale.
  STALE_LOGIN_DAYS: 90,

  // Absolute, compact date (e.g. "27 May 2026") or a fallback for missing data.
  formatDate(iso, fallback = 'Unknown') {
    if (!iso) return fallback;
    const d = new Date(iso);
    if (isNaN(d)) return fallback;
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  },

  // Full timestamp for the cell's tooltip.
  fullTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString();
  },

  daysSince(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return Infinity;
    return Math.floor((Date.now() - d.getTime()) / 86400000);
  },

  // Last-login cell: relative wording for recency, plus a "stale" amber cue
  // for accounts that have never signed in or are past the staleness window.
  lastLoginCell(iso) {
    if (!iso) {
      return '<span class="stale-account"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Never</span>';
    }
    const days = this.daysSince(iso);
    let text;
    if (days <= 0) text = 'Today';
    else if (days === 1) text = 'Yesterday';
    else if (days < 30) text = `${days} days ago`;
    else text = esc(this.formatDate(iso));
    return days >= this.STALE_LOGIN_DAYS
      ? `<span class="stale-account"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${text}</span>`
      : text;
  },

  renderUsersTable() {
    const tbody = document.getElementById('admin-users-tbody');
    if (!tbody) return;

    const state = this.adminUsersState;
    const visible = this.visibleUsers();
    const selfEmail = api.user.email.toLowerCase();

    // Selection only ever contains emails that still exist
    const known = new Set(state.users.map(u => u.email));
    state.selected.forEach(e => { if (!known.has(e)) state.selected.delete(e); });

    const countEl = document.getElementById('user-results-count');
    if (countEl) {
      countEl.textContent = visible.length === state.users.length
        ? `${visible.length} account${visible.length === 1 ? '' : 's'}`
        : `${visible.length} of ${state.users.length} accounts`;
    }

    if (visible.length === 0) {
      tbody.innerHTML = `
        <tr><td colspan="7" class="table-empty">No accounts match the current filters.</td></tr>`;
      this.updateBulkBar();
      return;
    }

    tbody.innerHTML = visible.map(u => {
      const isSelf = u.email.toLowerCase() === selfEmail;
      const checked = state.selected.has(u.email);
      const roleBadgeClass = u.role === 'Admin' ? 'badge badge-admin'
        : u.role === 'Editor' ? 'badge badge-editor' : 'badge badge-readonly';
      const allocCount = (u.role === 'Editor' && Array.isArray(u.programmeIds)) ? u.programmeIds.length : 0;
      const allocHint = u.role === 'Editor'
        ? `<div class="alloc-hint">${allocCount} programme${allocCount === 1 ? '' : 's'}</div>`
        : '';
      return `
        <tr class="${checked ? 'row-selected' : ''}${u.disabled ? ' row-disabled' : ''}">
          <td class="col-check">
            <input type="checkbox" class="user-row-cb" data-email="${esc(u.email)}" aria-label="Select ${esc(u.name)}"
              ${checked ? 'checked' : ''} ${isSelf ? 'disabled title="Your own account cannot be bulk-edited."' : ''}>
          </td>
          <td>
            <div class="user-cell">
              <span class="user-avatar" aria-hidden="true">${esc((u.name || '?').charAt(0).toUpperCase())}</span>
              <span class="user-name">${esc(u.name)}</span>${isSelf ? '<span class="you">(you)</span>' : ''}
              ${u.disabled ? '<span class="badge badge-disabled" title="This account cannot sign in until re-enabled."><i class="fa-solid fa-user-slash" aria-hidden="true"></i> Disabled</span>' : ''}
            </div>
          </td>
          <td class="mono">${esc(u.email)}</td>
          <td><span class="${roleBadgeClass}">${esc(u.role)}</span>${allocHint}</td>
          <td class="cell-muted" title="${esc(this.fullTimestamp(u.createdAt))}">${esc(this.formatDate(u.createdAt))}</td>
          <td class="nowrap" title="${esc(this.fullTimestamp(u.lastLogin))}">${this.lastLoginCell(u.lastLogin)}</td>
          <td class="col-actions">
            <button class="icon-btn" data-action="edit-user" data-email="${esc(u.email)}" title="Edit account" aria-label="Edit ${esc(u.name)}">
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
            </button>
            <button class="icon-btn danger" data-action="delete-user" data-email="${esc(u.email)}"
              ${isSelf ? 'disabled' : ''} title="${isSelf ? 'You cannot delete yourself.' : 'Delete account'}" aria-label="Delete ${esc(u.name)}">
              <i class="fa-solid fa-trash" aria-hidden="true"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    // Bind via data attributes + listeners: emails are user-authored, and
    // interpolating them into inline onclick JS strings is XSS-prone.
    tbody.querySelectorAll('.user-row-cb').forEach(cb =>
      cb.addEventListener('change', () => this.toggleUserSelection(cb.dataset.email, cb.checked)));
    tbody.querySelectorAll('[data-action="edit-user"]').forEach(btn =>
      btn.addEventListener('click', () => this.openUserModal(btn.dataset.email)));
    tbody.querySelectorAll('[data-action="delete-user"]').forEach(btn =>
      btn.addEventListener('click', () => this.deleteUser(btn.dataset.email)));

    // Header select-all applies to visible, selectable rows
    const selectAll = document.getElementById('user-select-all');
    if (selectAll) {
      const selectable = visible.filter(u => u.email.toLowerCase() !== selfEmail);
      selectAll.checked = selectable.length > 0 && selectable.every(u => state.selected.has(u.email));
      selectAll.onchange = () => {
        selectable.forEach(u => {
          if (selectAll.checked) state.selected.add(u.email);
          else state.selected.delete(u.email);
        });
        this.renderUsersTable();
      };
    }

    this.updateBulkBar();
  },

  toggleUserSelection(email, on) {
    if (on) this.adminUsersState.selected.add(email);
    else this.adminUsersState.selected.delete(email);
    this.renderUsersTable();
  },

  updateBulkBar() {
    const bar = document.getElementById('user-bulk-bar');
    const count = document.getElementById('bulk-selected-count');
    if (!bar || !count) return;
    const n = this.adminUsersState.selected.size;
    bar.style.display = n > 0 ? 'flex' : 'none';
    count.textContent = `${n} selected`;
  },

  async bulkSetRole() {
    const emails = Array.from(this.adminUsersState.selected);
    const role = document.getElementById('bulk-role-select').value;
    if (emails.length === 0) return;

    const ok = await app.confirm({
      title: `Change role for ${emails.length} account${emails.length === 1 ? '' : 's'}?`,
      message: `The selected account${emails.length === 1 ? '' : 's'} will be set to ${role}. Active sessions pick up the new role immediately.`,
      confirmText: 'Apply Role'
    });
    if (!ok) return;

    try {
      const result = await api.bulkUserAction('set-role', emails, role);
      this.reportBulkOutcome(result, 'updated');
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  async bulkSetDisabled(disabled) {
    const emails = Array.from(this.adminUsersState.selected);
    if (emails.length === 0) return;

    const noun = `${emails.length} account${emails.length === 1 ? '' : 's'}`;
    const ok = await app.confirm({
      title: `${disabled ? 'Disable' : 'Enable'} ${noun}?`,
      message: disabled
        ? 'Disabled accounts cannot sign in and their active sessions are revoked immediately. Accounts can be re-enabled at any time.'
        : `The selected account${emails.length === 1 ? '' : 's'} will be able to sign in again.`,
      confirmText: disabled ? 'Disable Accounts' : 'Enable Accounts',
      danger: disabled
    });
    if (!ok) return;

    try {
      const result = await api.bulkUserAction(disabled ? 'disable' : 'enable', emails);
      this.reportBulkOutcome(result, disabled ? 'disabled' : 'enabled');
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  async bulkDeleteUsers() {
    const emails = Array.from(this.adminUsersState.selected);
    if (emails.length === 0) return;

    const ok = await app.confirm({
      title: `Delete ${emails.length} account${emails.length === 1 ? '' : 's'}?`,
      message: 'The selected accounts will permanently lose access to SimHub and their sessions will be revoked. This cannot be undone.',
      confirmText: 'Delete Accounts',
      danger: true
    });
    if (!ok) return;

    try {
      const result = await api.bulkUserAction('delete', emails);
      this.reportBulkOutcome(result, 'deleted');
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  reportBulkOutcome(result, verb) {
    if (result.processed > 0) {
      app.showToast(`${result.processed} account${result.processed === 1 ? '' : 's'} ${verb}.`, 'success');
    }
    (result.skipped || []).forEach(s =>
      app.showToast(`${s.email}: ${s.reason}`, 'error'));
  },

  // Escape a value for a CSV cell (RFC 4180 double-quote style).
  csvQuote(v) {
    return `"${String(v).replace(/"/g, '""')}"`;
  },

  // Download the account list (no credentials) as a CSV file
  exportUsersCsv() {
    const users = this.adminUsersState.users;
    if (!users.length) {
      app.showToast('No users loaded to export.', 'error');
      return;
    }
    const csv = ['email,name,role,status,created,last_login',
      ...users.map(u => [
        u.email, u.name, u.role,
        u.disabled ? 'Disabled' : 'Active',
        u.createdAt || '',
        u.lastLogin || 'Never'
      ].map(v => this.csvQuote(v)).join(','))].join('\r\n');
    this.downloadFile(csv, `simhub_users_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
    app.showToast('User list exported.', 'success');
  },

  downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // --- Bulk add: paste one account per line, passwords auto-generated ---

  openBulkAddModal() {
    const modal = document.getElementById('modal-container');
    const modalContent = document.getElementById('modal-card');
    if (!modal || !modalContent) return;

    modalContent.innerHTML = `
      ${this.modalHeader('Bulk add users')}

      <form id="bulk-add-form">
        <div class="form-group">
          <label for="bulk-add-input">One account per line: <code>email, name, role</code></label>
          <textarea id="bulk-add-input" rows="8" required class="mono" aria-describedby="bulk-add-help"
            placeholder="jane.smith@simhub.local, Dr Jane Smith, Admin&#10;sam.taylor@simhub.local, Sam Taylor, Read-Only&#10;li.wei@simhub.local, Dr Li Wei"></textarea>
          <p class="form-help" id="bulk-add-help">
            Role is optional and defaults to <strong>Read-Only</strong>. A temporary password is
            generated for each account and shown once after creation.
          </p>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create accounts</button>
        </div>
      </form>
    `;

    document.getElementById('bulk-add-form')
      .addEventListener('submit', (e) => this.submitBulkAdd(e));

    this.showModal('bulk-add-input');
  },

  async submitBulkAdd(e) {
    e.preventDefault();
    const lines = document.getElementById('bulk-add-input').value
      .split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    const users = lines.map(line => {
      const [email = '', name = '', role = 'Read-Only'] = line.split(',').map(p => p.trim());
      return { email, name, role: role || 'Read-Only' };
    });

    try {
      const result = await api.bulkCreateUsers(users);
      this.showBulkAddResults(result);
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  // Show generated credentials once, with a CSV download for distribution
  showBulkAddResults(result) {
    const modal = document.getElementById('modal-container');
    const modalContent = document.getElementById('modal-card');
    if (!modal || !modalContent) return;

    const created = result.created || [];
    const skipped = result.skipped || [];

    modalContent.innerHTML = `
      ${this.modalHeader(`${created.length} account${created.length === 1 ? '' : 's'} created`)}

      ${created.length ? `
        <p class="modal-intro">
          <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
          Temporary passwords are shown <strong>only once</strong>. Download them now to distribute securely.
        </p>
        <div class="cred-list">
          ${created.map(c => `
            <div class="cred-row">
              <span>${esc(c.email)}</span>
              <code>${c.tempPassword ? esc(c.tempPassword) : '(password as supplied)'}</code>
            </div>
          `).join('')}
        </div>` : ''}

      ${skipped.length ? `
        <p class="text-sm flag-text" style="margin-bottom:6px;">${skipped.length} row${skipped.length === 1 ? '' : 's'} skipped:</p>
        <div class="skipped-list">
          ${skipped.map(s => `<div>${esc(s.email)} — ${esc(s.reason)}</div>`).join('')}
        </div>` : ''}

      <div class="modal-actions">
        ${created.length ? `
          <button type="button" class="btn btn-secondary" id="bulk-creds-download">
            <i class="fa-solid fa-download" aria-hidden="true"></i> Download credentials (CSV)
          </button>` : ''}
        <button type="button" class="btn btn-primary" onclick="components.closeModal()">Done</button>
      </div>
    `;

    const dl = document.getElementById('bulk-creds-download');
    if (dl) {
      dl.addEventListener('click', () => {
        const csv = ['email,name,role,temporary_password',
          ...created.map(c => [c.email, c.name, c.role, c.tempPassword || ''].map(v => this.csvQuote(v)).join(','))].join('\r\n');
        this.downloadFile(csv, `simhub_new_accounts_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
      });
    }

    this.showModal(created.length ? 'bulk-creds-download' : null);
  },

  async openUserModal(userEmail = null) {
    const modal = document.getElementById('modal-container');
    const modalContent = document.getElementById('modal-card');
    if (!modal || !modalContent) return;

    let existing = null;
    if (userEmail) {
      try {
        const users = await api.getUsers();
        existing = users.find(u => u.email.toLowerCase() === userEmail.toLowerCase());
      } catch (err) {
        app.showToast(err.message, 'error');
        return;
      }
    }

    // Programmes are needed to render Editor allocations; refresh if not cached.
    try {
      if (!this.allProgrammes || this.allProgrammes.length === 0) {
        this.allProgrammes = await api.getProgrammes();
      }
    } catch { /* allocation list will simply be empty */ }

    const isSelf = existing && existing.email.toLowerCase() === api.user.email.toLowerCase();
    const allocated = new Set(existing && Array.isArray(existing.programmeIds) ? existing.programmeIds : []);
    const isEditor = existing && existing.role === 'Editor';
    const programmeChecboxes = (this.allProgrammes || []).map(p => `
      <label class="prog-alloc-item">
        <input type="checkbox" class="user-programme-cb" value="${esc(p.id)}" ${allocated.has(p.id) ? 'checked' : ''}>
        <span>${esc(p.name)}</span>
      </label>`).join('') || '<p class="empty-note">No programmes exist yet. Create one first to allocate it.</p>';

    modalContent.innerHTML = `
      ${this.modalHeader(existing ? 'Edit user' : 'Add user')}

      <form id="user-modal-form">
        <div class="form-group">
          <label for="user-email">Email</label>
          <input type="email" id="user-email" required value="${existing ? esc(existing.email) : ''}" ${existing ? 'disabled' : ''} placeholder="e.g. nurse.smith@simhub.local">
        </div>
        <div class="form-group">
          <label for="user-name">Full name</label>
          <input type="text" id="user-name" required value="${existing ? esc(existing.name) : ''}" placeholder="e.g. Dr Jane Smith">
        </div>
        <div class="form-group">
          <label for="user-password">${existing ? 'New password' : 'Password'}</label>
          <div class="input-with-action">
            <input type="text" id="user-password" ${existing ? '' : 'required'} value="" autocomplete="new-password" placeholder="${existing ? 'Leave blank to keep the current password' : 'At least 8 characters'}">
            <button type="button" class="btn btn-secondary" id="user-password-generate" title="Generate a strong password">
              <i class="fa-solid fa-dice" aria-hidden="true"></i> Generate
            </button>
          </div>
        </div>
        <div class="form-group">
          <label for="user-role">Role</label>
          <select id="user-role" required ${isSelf ? 'disabled aria-describedby="user-role-help"' : ''} onchange="components.toggleProgrammeAllocation()">
            <option value="Admin" ${existing && existing.role === 'Admin' ? 'selected' : ''}>Admin — full read/write access</option>
            <option value="Editor" ${isEditor ? 'selected' : ''}>Editor — edits scenarios in allocated programmes</option>
            <option value="Read-Only" ${existing && existing.role === 'Read-Only' ? 'selected' : ''}>Read-Only — view and export scenarios</option>
          </select>
          ${isSelf ? '<p class="form-help" id="user-role-help">You can’t change your own role, so you can’t lock yourself out.</p>' : ''}
        </div>

        <fieldset class="form-group" id="user-programme-allocation" style="border: 0; display: ${isEditor ? 'block' : 'none'};">
          <legend class="field-label">Allocated programmes <span class="label-hint">— the Editor can create and edit scenarios in these</span></legend>
          <div class="prog-alloc-list">${programmeChecboxes}</div>
        </fieldset>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save changes' : 'Add user'}</button>
        </div>
      </form>
    `;

    // Bind via listener so the email is passed as a real JS value instead of
    // being interpolated into inline handler markup (stored-XSS vector).
    document.getElementById('user-modal-form')
      .addEventListener('submit', (e) => this.saveUser(e, existing ? existing.email : null));

    document.getElementById('user-password-generate').addEventListener('click', () => {
      const field = document.getElementById('user-password');
      field.value = this.generatePassword();
      field.select();
      navigator.clipboard?.writeText(field.value)
        .then(() => app.showToast('Password generated and copied to clipboard.', 'success'))
        .catch(() => app.showToast('Password generated — copy it before saving.', 'success'));
    });

    this.showModal(existing ? 'user-name' : 'user-email');
  },

  // Show the programme allocation list only when the Editor role is selected.
  toggleProgrammeAllocation() {
    const role = document.getElementById('user-role')?.value;
    const block = document.getElementById('user-programme-allocation');
    if (block) block.style.display = role === 'Editor' ? 'block' : 'none';
  },

  // Strong readable password from an unambiguous alphabet (matches server)
  generatePassword() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(14);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
  },

  // --- SELF-SERVICE PASSWORD CHANGE ---

  // forced=true is the first-login rotation: the account is on a provisional
  // password and the server blocks every other API call until it is changed,
  // so the modal offers no cancel/close route.
  openChangePasswordModal(forced = false) {
    const modal = document.getElementById('modal-container');
    const modalContent = document.getElementById('modal-card');
    if (!modal || !modalContent) return;

    this._forcedPasswordChange = forced;

    modalContent.innerHTML = `
      ${this.modalHeader(forced ? 'Set a new password' : 'Change password', !forced)}

      ${forced ? `
      <p class="modal-intro">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        Your account is using a provisional password. Choose your own password to continue.
      </p>` : ''}

      <form id="change-password-form">
        <div class="form-group">
          <label for="cp-current">Current password</label>
          <input type="password" id="cp-current" required autocomplete="current-password" placeholder="Enter your current password">
        </div>
        <div class="form-group">
          <label for="cp-new">New password</label>
          <div class="input-with-action">
            <input type="password" id="cp-new" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters">
            <button type="button" class="btn btn-secondary" id="cp-generate" title="Generate a strong password">
              <i class="fa-solid fa-dice" aria-hidden="true"></i> Generate
            </button>
          </div>
        </div>
        <div class="form-group">
          <label for="cp-confirm">Confirm new password</label>
          <input type="password" id="cp-confirm" required autocomplete="new-password" placeholder="Re-enter the new password">
        </div>

        <div class="modal-actions">
          ${forced ? '' : '<button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>'}
          <button type="submit" class="btn btn-primary">${forced ? 'Set password and continue' : 'Update password'}</button>
        </div>
      </form>
    `;

    document.getElementById('change-password-form')
      .addEventListener('submit', (e) => this.submitChangePassword(e));

    // Generate fills both fields and reveals them so the user can record the
    // value before saving.
    document.getElementById('cp-generate').addEventListener('click', () => {
      const pwd = this.generatePassword();
      const newField = document.getElementById('cp-new');
      const confirmField = document.getElementById('cp-confirm');
      newField.type = confirmField.type = 'text';
      newField.value = confirmField.value = pwd;
      navigator.clipboard?.writeText(pwd)
        .then(() => app.showToast('Password generated and copied to clipboard.', 'success'))
        .catch(() => app.showToast('Password generated — copy it before saving.', 'success'));
    });

    this.showModal('cp-current', forced);
  },

  async submitChangePassword(e) {
    e.preventDefault();
    const currentPassword = document.getElementById('cp-current').value;
    const newPassword = document.getElementById('cp-new').value;
    const confirmPassword = document.getElementById('cp-confirm').value;

    // Client-side guards mirror the server so the user gets instant feedback;
    // the server re-validates regardless.
    if (newPassword.length < 8) {
      app.showToast('New password must be at least 8 characters long.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      app.showToast('New password and confirmation do not match.', 'error');
      return;
    }
    if (newPassword === currentPassword) {
      app.showToast('New password must be different from your current password.', 'error');
      return;
    }

    try {
      await api.changeOwnPassword(currentPassword, newPassword);
      this.closeModal();
      app.showToast('Your password has been changed successfully.', 'success');

      // Completing a forced first-login rotation unblocks the rest of the
      // API, so boot the app now (onLoginSuccess deferred it).
      if (this._forcedPasswordChange) {
        this._forcedPasswordChange = false;
        if (api.user) {
          api.user.mustChangePassword = false;
          localStorage.setItem('simhub_user', JSON.stringify(api.user));
        }
        this.init();
        app.navigate('dashboard');
      }
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  async saveUser(e, existingEmail) {
    e.preventDefault();
    const name = document.getElementById('user-name').value;
    const password = document.getElementById('user-password').value;
    const roleSelect = document.getElementById('user-role');
    const role = roleSelect.value;

    // Allocations only matter for Editors; the server ignores them otherwise.
    const programmeIds = role === 'Editor'
      ? Array.from(document.querySelectorAll('.user-programme-cb:checked')).map(cb => cb.value)
      : [];

    try {
      if (existingEmail) {
        await api.updateUser(existingEmail, { name, password, role, programmeIds });
        app.showToast('Faculty user updated successfully.', 'success');

        if (existingEmail.toLowerCase() === api.user.email.toLowerCase()) {
          api.user.name = name;
          localStorage.setItem('simhub_user', JSON.stringify(api.user));
          document.getElementById('user-display-name').innerText = name;
        }
      } else {
        const email = document.getElementById('user-email').value;
        await api.createUser({ email, name, password, role, programmeIds });
        app.showToast('New faculty user created successfully.', 'success');
      }
      
      this.closeModal();
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  async deleteUser(email) {
    if (email.toLowerCase() === api.user.email.toLowerCase()) {
      app.showToast('Self-deletion is blocked to prevent system lockout.', 'error');
      return;
    }

    const ok = await app.confirm({
      title: 'Delete faculty account?',
      message: `${email} will permanently lose access to SimHub. This cannot be undone.`,
      confirmText: 'Delete Account',
      danger: true
    });
    if (!ok) return;

    try {
      await api.deleteUser(email);
      app.showToast('Faculty user deleted successfully.', 'success');
      this.renderAdminUsersView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  // --- 11. RECYCLE BIN LIFECYCLE ---

  async renderRecycleBinView() {
    const grid = document.getElementById('recycle-bin-grid');
    if (!grid) return;

    try {
      const scenarios = await api.getRecycleBin();
      
      if (scenarios.length === 0) {
        grid.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-trash-can"></i></div>
            <h3>The recycle bin is empty</h3>
            <p>Deleted scenarios appear here until they are restored or erased.</p>
          </div>
        `;
        return;
      }

      grid.innerHTML = scenarios.map(s => `
        <article class="panel scenario-card">
          <div>
            <div class="scenario-card-header">
              <span class="scenario-code">${esc(s.code)}</span>
              <span class="badge badge-danger">Deleted</span>
            </div>
            <h3>${esc(s.title)}</h3>
            <p class="scenario-summary-text">${esc(s.summary) || 'No summary provided.'}</p>
          </div>

          <div>
            <div class="scenario-meta-row">
              <span class="scenario-meta-item">
                <i class="fa-solid fa-user-pen" aria-hidden="true"></i> ${esc(s.authors) || 'Unknown author'}
              </span>
              <span class="scenario-meta-item">
                <i class="fa-regular fa-clock" aria-hidden="true"></i> Deleted ${esc(new Date(s.deletedAt).toLocaleString())}
              </span>
            </div>

            <div class="scenario-actions">
              <button class="btn btn-secondary btn-grow" onclick="components.restoreScenario('${esc(s.id)}')">
                <i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Restore
              </button>
              <button class="btn btn-danger" onclick="components.permanentlyDeleteScenario('${esc(s.id)}')">
                Erase
              </button>
            </div>
          </div>
        </article>
      `).join('');

    } catch (err) {
      app.showToast('Failed to load recycle bin: ' + err.message, 'error');
    }
  },

  async restoreScenario(id) {
    const ok = await app.confirm({
      title: 'Restore this scenario?',
      message: 'It will move back from the recycle bin into the active scenario library.',
      confirmText: 'Restore'
    });
    if (!ok) return;

    try {
      await api.restoreScenario(id);
      app.showToast('Scenario restored successfully.', 'success');
      
      this.allScenarios = await api.getScenarios();
      this.renderDashboard();

      this.renderRecycleBinView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  async permanentlyDeleteScenario(id) {
    const ok = await app.confirm({
      title: 'Permanently erase this scenario?',
      message: 'The file will be deleted from disk. This cannot be undone or recovered.',
      confirmText: 'Erase Permanently',
      danger: true
    });
    if (!ok) return;

    try {
      await api.permanentlyDeleteScenario(id);
      app.showToast('Scenario permanently erased from disk.', 'success');
      this.renderRecycleBinView();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  // --- 12. SCENARIO PDF EXPORT ---

  async exportScenarioToPDF(scenarioId) {
    const element = document.getElementById('scenario-detail-content');
    if (!element) return;
    
    app.showToast('Generating clinical PDF report...', 'success');
    
    // Add printing class to body to enforce high-contrast light styles and hide layout headers
    document.body.classList.add('pdf-printing');
    
    // html2canvas can't parse the oklch() design tokens, so pin sRGB equivalents
    // on <html> for the duration of the capture. The values are colour-exact, so
    // the page looks the same; the inline overrides are removed afterwards.
    const tokenOverrides = srgbTokenOverrides();
    const rootStyle = document.documentElement.style;
    for (const [prop, value] of Object.entries(tokenOverrides)) rootStyle.setProperty(prop, value);

    // Configure pdf options
    const opt = {
      margin:       [12, 15, 12, 15],
      filename:     `SimHub_Scenario_${scenarioId}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, logging: false, useCORS: true, letterRendering: true },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };
    
    try {
      // Execute capture & save directly on the active, correctly layouted DOM element
      await html2pdf().set(opt).from(element).save();
      app.showToast('Clinical PDF scenario exported successfully!', 'success');
    } catch (err) {
      console.error('PDF export error:', err);
      app.showToast('Failed to export PDF: ' + err.message, 'error');
    } finally {
      // Restore standard styles immediately
      document.body.classList.remove('pdf-printing');
      for (const prop of Object.keys(tokenOverrides)) rootStyle.removeProperty(prop);
    }
  },

  // --- 13. SYSTEM BACKUPS HANDLERS ---

  async exportBackup() {
    try {
      app.showToast('Generating scenario database export...', 'success');
      await api.exportBackup();
      app.showToast('Scenario database exported successfully!', 'success');
    } catch (err) {
      console.error('Backup export error:', err);
      app.showToast('Failed to export backup: ' + err.message, 'error');
    }
  },

  triggerImportBackup() {
    const fileInput = document.getElementById('backup-file-input');
    if (fileInput) {
      fileInput.value = ''; // Reset to ensure onchange fires for same file
      fileInput.click();
    }
  },

  handleImportBackup(event) {
    const file = event.target.files[0];
    if (!file) return;

    app.showToast('Reading backup file...', 'success');

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const backupData = JSON.parse(e.target.result);
        
        // Basic verification
        if (backupData.source !== 'SimHub' || !Array.isArray(backupData.scenarios)) {
          throw new Error('Invalid backup file format. Must be a valid SimHub backup.');
        }

        const ok = await app.confirm({
          title: `Import ${backupData.scenarios.length} scenario${backupData.scenarios.length === 1 ? '' : 's'}?`,
          message: 'Scenarios with matching IDs in the library will be overwritten by the backup contents.',
          confirmText: 'Import Backup',
          danger: true
        });
        if (!ok) return;

        app.showToast('Importing scenarios...', 'success');
        const result = await api.importBackup(backupData);

        app.showToast(`Successfully imported ${result.count} scenarios!`, 'success');
        
        // Refresh catalog data
        await this.init();
      } catch (err) {
        console.error('Backup import error:', err);
        app.showToast('Failed to import backup: ' + err.message, 'error');
      }
    };

    reader.onerror = () => {
      app.showToast('Failed to read the backup file.', 'error');
    };

    reader.readAsText(file);
  }
};
