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
      this.allCategories = await api.getCategories();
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
    this.renderGreeting();
    this.renderDashboardStats();
    this.renderDraftsPanel();
    this.renderProgrammeCards();
  },

  // Drafts waiting for review (only drafts this user can edit are listed by the server).
  renderDraftsPanel() {
    const box = document.getElementById('dashboard-drafts');
    if (!box) return;
    const drafts = this.allScenarios.filter(s => s.status === 'draft')
      .sort((a, b) => String(b.review?.createdAt || '').localeCompare(String(a.review?.createdAt || '')));
    box.hidden = drafts.length === 0;
    if (!drafts.length) { box.innerHTML = ''; return; }
    const progName = (id) => this.allProgrammes.find(p => p.id === id)?.name;
    box.innerHTML = `
      <section class="drafts-panel" aria-labelledby="drafts-title">
        <div class="drafts-head">
          <span class="drafts-icon" aria-hidden="true"><i class="fa-solid fa-file-circle-exclamation"></i></span>
          <div>
            <h2 class="drafts-title" id="drafts-title">${drafts.length} draft${drafts.length === 1 ? '' : 's'} to review</h2>
            <p class="drafts-sub">Created through the API. Check the clinical content, then approve ${drafts.length === 1 ? 'it' : 'them'} for use.</p>
          </div>
        </div>
        <ul class="drafts-list">
          ${drafts.map(d => {
            const r = d.review || {};
            const meta = [r.apiKeyName ? `“${r.apiKeyName}”` : 'API', r.createdBy, r.createdAt ? this.formatFileDate(r.createdAt) : '', progName(r.intendedProgrammeId) ? `for ${progName(r.intendedProgrammeId)}` : '']
              .filter(Boolean).join(' · ');
            return `
            <li>
              <button type="button" class="drafts-item" data-open-draft="${esc(d.id)}">
                <span class="scenario-code">${esc(d.code)}</span>
                <span class="drafts-item-text">
                  <span class="drafts-item-title">${esc(d.title)}</span>
                  <span class="drafts-item-meta">${esc(meta)}</span>
                </span>
                <span class="drafts-item-go">Review <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
              </button>
            </li>`;
          }).join('')}
        </ul>
      </section>`;
    box.querySelectorAll('[data-open-draft]').forEach(b => b.addEventListener('click', () => this.viewScenarioDetail(b.dataset.openDraft)));
  },

  // Dashboard title: today's date over a time-of-day greeting.
  renderGreeting() {
    const now = new Date();
    const hour = now.getHours();
    const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
    const first = String(api.user?.name || '').trim().split(/\s+/)[0];
    const greeting = document.getElementById('dash-greeting');
    const date = document.getElementById('dash-date');
    if (greeting) greeting.textContent = `Good ${part}${first ? `, ${first}` : ''}`;
    if (date) date.textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  },

  // Re-fetch programmes and scenarios, then redraw whichever list is showing.
  async refreshDashboard() {
    try {
      this.allProgrammes = await api.getProgrammes();
      this.allScenarios = await api.getScenarios();
      this.allCategories = await api.getCategories();
    } catch (err) {
      app.showToast('Failed to load programmes: ' + err.message, 'error');
      return;
    }
    this.renderDashboard();
    if (app.currentView === 'programme') this.renderProgrammeView();
    if (app.currentView === 'planner') this.renderPlanner();
  },

  renderProgrammeCards() {
    const grid = document.getElementById('programmes-grid');
    if (!grid) return;
    this.renderCategoryTabs();
    const active = this.activeCategory;
    const categoryOf = (p) => this.programmeCategory(p)?.id || 'none';

    const q = (document.getElementById('programme-search')?.value || '').trim().toLowerCase();
    const programmes = this.allProgrammes.filter(p => (active === 'all' || categoryOf(p) === active) && (!q
      || String(p.name || '').toLowerCase().includes(q)
      || String(p.description || '').toLowerCase().includes(q)
      || this.programmeScenarios(p).some(s => this.scenarioMatches(s, q))))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));

    const countEl = document.getElementById('programme-results-count');
    if (countEl) {
      const n = active === 'all' ? this.allProgrammes.length : this.allProgrammes.filter(p => categoryOf(p) === active).length;
      countEl.textContent = q
        ? `${programmes.length} of ${n} programme${n === 1 ? '' : 's'}`
        : `${n} programme${n === 1 ? '' : 's'}`;
    }

    const cardFor = (p) => {
      const scenarios = this.programmeScenarios(p);
      const category = this.programmeCategory(p);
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
        <article class="panel programme-card ${category ? `has-category cat-${esc(category.color)}` : ''}">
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
    };

    // "All" groups programmes under their categories (in category order);
    // a category tab shows just its programmes.
    let cards;
    const categories = this.allCategories || [];
    if (active === 'all' && categories.length) {
      const groups = [...categories, { id: 'none', name: 'Uncategorised' }]
        .map(g => ({ g, items: programmes.filter(p => categoryOf(p) === g.id) }))
        .filter(x => x.items.length);
      cards = groups.map(({ g, items }) => `
        <h3 class="programme-group-head ${g.color ? `cat-${esc(g.color)}` : ''}">
          ${g.color ? '<span class="cat-dot" aria-hidden="true"></span>' : ''}${esc(g.name)}
          <span class="programme-group-count">${items.length}</span>
        </h3>
        ${items.map(cardFor).join('')}`).join('');
    } else {
      cards = programmes.map(cardFor).join('');
    }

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
    const activeCat = (this.allCategories || []).find(c => c.id === active);
    if (active !== 'all' && !q && programmes.length === 0) {
      lead = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-folder-open"></i></div>
          <h3>No programmes in ${esc(activeCat ? activeCat.name : 'this category')} yet</h3>
          <p>${api.isAdmin() ? 'Choose this category when you create or edit a programme.' : 'Programmes an administrator adds to this category appear here.'}</p>
          ${api.isAdmin() ? '<button class="btn btn-primary" onclick="components.openProgrammeModal()"><i class="fa-solid fa-folder-plus" aria-hidden="true"></i> New programme</button>' : ''}
        </div>`;
    } else if (this.allProgrammes.length === 0) {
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

    grid.innerHTML = lead + cards + (active === 'all' ? allCard : '');
  },

  // --- 1a. PROGRAMME CATEGORIES ---
  // Coloured tabs above the programme grid. "All" groups programmes by
  // category; each category tab filters to its programmes. The chosen tab is
  // remembered per browser.

  CATEGORY_COLOURS: [
    ['blue', 'Blue'], ['green', 'Green'], ['orange', 'Orange'], ['purple', 'Purple'],
    ['pink', 'Pink'], ['cyan', 'Cyan'], ['amber', 'Amber'], ['red', 'Red']
  ],

  programmeCategory(prog) {
    return (this.allCategories || []).find(c => c.id === prog?.categoryId) || null;
  },

  get activeCategory() {
    if (this._activeCategory === undefined) {
      try { this._activeCategory = localStorage.getItem('simhub.programmeCategory') || 'all'; } catch { this._activeCategory = 'all'; }
    }
    const valid = this._activeCategory === 'all' || this._activeCategory === 'none'
      || (this.allCategories || []).some(c => c.id === this._activeCategory);
    return valid ? this._activeCategory : 'all';
  },

  set activeCategory(id) {
    this._activeCategory = id;
    try { localStorage.setItem('simhub.programmeCategory', id); } catch { /* per-browser only */ }
  },

  renderCategoryTabs() {
    const bar = document.getElementById('programme-category-bar');
    const tabsEl = document.getElementById('programme-category-tabs');
    if (!bar || !tabsEl) return;
    const categories = this.allCategories || [];
    const isAdmin = api.isAdmin();
    bar.hidden = !categories.length && !isAdmin;
    if (bar.hidden) return;

    const countIn = (id) => this.allProgrammes.filter(p => (this.programmeCategory(p)?.id || 'none') === id).length;
    const uncategorised = countIn('none');
    const tabs = categories.length ? [
      { id: 'all', name: 'All', count: this.allProgrammes.length },
      ...categories.map(c => ({ ...c, count: countIn(c.id) })),
      ...(uncategorised ? [{ id: 'none', name: 'Uncategorised', count: uncategorised }] : [])
    ] : [];
    const active = this.activeCategory;

    tabsEl.innerHTML = tabs.length ? tabs.map(t => `
      <button type="button" role="tab" class="cat-tab ${t.color ? `cat-${esc(t.color)}` : ''}" data-cat="${esc(t.id)}"
              aria-selected="${t.id === active}" aria-controls="programmes-grid" tabindex="${t.id === active ? 0 : -1}">
        ${t.color ? '<span class="cat-dot" aria-hidden="true"></span>' : ''}
        <span class="cat-tab-name">${esc(t.name)}</span>
        <span class="cat-count">${t.count}</span>
      </button>`).join('')
      : '<p class="category-hint">Group programmes into categories to show them here as coloured tabs.</p>';

    const buttons = [...tabsEl.querySelectorAll('.cat-tab')];
    const select = (btn, focus = false) => {
      this.activeCategory = btn.dataset.cat;
      this.renderProgrammeCards();
      if (focus) document.querySelector(`#programme-category-tabs [data-cat="${CSS.escape(btn.dataset.cat)}"]`)?.focus();
    };
    buttons.forEach((btn, i) => {
      btn.addEventListener('click', () => select(btn));
      btn.addEventListener('keydown', (e) => {
        const next = e.key === 'ArrowRight' ? buttons[(i + 1) % buttons.length]
          : e.key === 'ArrowLeft' ? buttons[(i - 1 + buttons.length) % buttons.length]
          : e.key === 'Home' ? buttons[0] : e.key === 'End' ? buttons[buttons.length - 1] : null;
        if (!next) return;
        e.preventDefault();
        select(next, true);
      });
    });
  },

  async reloadCategories() {
    try {
      this.allCategories = await api.getCategories();
      this.allProgrammes = await api.getProgrammes();
    } catch (err) {
      app.showToast('Failed to load categories: ' + err.message, 'error');
    }
    this.renderDashboard();
    if (app.currentView === 'planner') this.renderPlanner();
  },

  // Create (no category) or edit a category. `onDone` lets the Manage dialog
  // take over again afterwards.
  openCategoryModal(category = null, onDone = null) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const used = (this.allCategories || []).map(c => c.color);
    const colour = category ? category.color : (this.CATEGORY_COLOURS.find(([c]) => !used.includes(c)) || this.CATEGORY_COLOURS[0])[0];
    card.innerHTML = `
      ${this.modalHeader(category ? 'Edit category' : 'New category')}
      <form id="category-form">
        <div class="form-group">
          <label for="category-name">Name</label>
          <input type="text" id="category-name" required maxlength="40" placeholder="e.g. Undergraduate, Foundation, Nursing" value="${category ? esc(category.name) : ''}">
        </div>
        <fieldset class="form-group" style="border: 0;">
          <legend class="field-label">Colour</legend>
          <div class="swatches">
            ${this.CATEGORY_COLOURS.map(([c, label]) => `
              <label class="swatch cat-${c}" title="${label}">
                <input type="radio" name="category-colour" value="${c}" ${c === colour ? 'checked' : ''}>
                <span class="swatch-dot" aria-hidden="true"></span>
                <span class="sr-only">${label}</span>
              </label>`).join('')}
          </div>
        </fieldset>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="category-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${category ? 'Save category' : 'Create category'}</button>
        </div>
      </form>`;
    document.getElementById('category-cancel').addEventListener('click', () => (onDone ? onDone() : this.closeModal()));
    document.getElementById('category-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('category-name').value;
      const color = card.querySelector('input[name="category-colour"]:checked')?.value;
      try {
        const saved = category
          ? await api.updateCategory(category.id, { name, color })
          : await api.createCategory(name, color);
        await this.reloadCategories();
        if (!category) this.activeCategory = saved.id;
        this.renderProgrammeCards();
        if (onDone) onDone(); else this.closeModal();
      } catch (err) {
        app.showToast(err.message, 'error');
      }
    });
    this.showModal('category-name');
  },

  openManageCategories() {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const categories = this.allCategories || [];
    const countIn = (id) => this.allProgrammes.filter(p => p.categoryId === id).length;
    card.innerHTML = `
      ${this.modalHeader('Manage categories')}
      <p class="modal-intro">Categories group programmes into coloured tabs on the programmes page. Deleting one keeps its programmes; they become uncategorised.</p>
      ${categories.length ? `
      <ul class="cat-manage-list">
        ${categories.map((c, i) => `
          <li class="cat-manage-row cat-${esc(c.color)}" data-id="${esc(c.id)}">
            <span class="cat-dot" aria-hidden="true"></span>
            <span class="cat-manage-text">
              <span class="cat-manage-name">${esc(c.name)}</span>
              <span class="cat-manage-meta">${countIn(c.id)} programme${countIn(c.id) === 1 ? '' : 's'}</span>
            </span>
            <span class="cat-manage-tools">
              <button type="button" class="icon-btn" data-cat-action="up" aria-label="Move ${esc(c.name)} earlier" title="Move earlier" ${i === 0 ? 'disabled' : ''}><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn" data-cat-action="down" aria-label="Move ${esc(c.name)} later" title="Move later" ${i === categories.length - 1 ? 'disabled' : ''}><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn" data-cat-action="edit" aria-label="Rename or recolour ${esc(c.name)}" title="Rename or recolour"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
              <button type="button" class="icon-btn danger" data-cat-action="delete" aria-label="Delete ${esc(c.name)}" title="Delete"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </span>
          </li>`).join('')}
      </ul>` : '<p class="empty-note">No categories yet.</p>'}
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="cat-manage-new"><i class="fa-solid fa-plus" aria-hidden="true"></i> New category</button>
        <button type="button" class="btn btn-primary" onclick="components.closeModal()">Done</button>
      </div>`;
    const back = () => this.openManageCategories();
    document.getElementById('cat-manage-new').addEventListener('click', () => this.openCategoryModal(null, back));
    card.querySelectorAll('[data-cat-action]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.closest('.cat-manage-row').dataset.id;
      const category = categories.find(c => c.id === id);
      const action = btn.dataset.catAction;
      if (action === 'edit') return this.openCategoryModal(category, back);
      if (action === 'delete') {
        const n = countIn(id);
        const ok = await app.confirm({
          title: `Delete “${category.name}”?`,
          message: n ? `Its ${n} programme${n === 1 ? '' : 's'} will be kept and become uncategorised.` : 'No programmes are in this category.',
          confirmText: 'Delete category',
          danger: true
        });
        if (ok) {
          try { await api.deleteCategory(id); await this.reloadCategories(); } catch (err) { app.showToast(err.message, 'error'); }
        }
        return back();
      }
      const ids = categories.map(c => c.id);
      const i = ids.indexOf(id);
      const j = action === 'up' ? i - 1 : i + 1;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      try {
        await api.reorderCategories(ids);
        await this.reloadCategories();
      } catch (err) {
        app.showToast(err.message, 'error');
      }
      back();
      card.querySelector(`.cat-manage-row[data-id="${CSS.escape(id)}"] [data-cat-action="${action}"]:not(:disabled)`)?.focus();
    }));
    this.showModal();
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
            ${s.status === 'draft'
              ? '<span class="badge badge-warning"><i class="fa-solid fa-file-circle-exclamation" aria-hidden="true"></i> Draft</span>'
              : `<span class="scenario-modality" title="${esc(s.modality)}">${esc(s.modality)}</span>`}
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
    app.navigate(['programme', 'planner'].includes(this.detailReturnView) ? this.detailReturnView : 'dashboard');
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

    const scenariosCheckboxes = this.allScenarios.filter(s => s.status !== 'draft').map(s => `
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
        ${(this.allCategories || []).length ? `
        <div class="form-group">
          <label for="prog-category">Category</label>
          <select id="prog-category">
            <option value="">No category</option>
            ${this.allCategories.map(c => `<option value="${esc(c.id)}" ${(existing ? existing.categoryId : this.activeCategory) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </div>` : ''}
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
    const checked = Array.from(checkboxes).map(cb => cb.value);
    // Keep the programme's existing order (set in the organiser); new ones go last.
    const existing = id ? (this.allProgrammes.find(p => p.id === id)?.scenarioIds || []) : [];
    const scenarioIds = [...existing.filter(sid => checked.includes(sid)), ...checked.filter(sid => !existing.includes(sid))];

    const progData = { name, description, scenarioIds };
    const categorySelect = document.getElementById('prog-category');
    if (categorySelect) progData.categoryId = categorySelect.value || null;
    else if (id) progData.categoryId = this.allProgrammes.find(p => p.id === id)?.categoryId || null;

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

      // Return to the list or organiser the scenario was opened from, if any.
      this.detailReturnView = ['programme', 'planner'].includes(app.currentView) ? app.currentView
        : app.currentView === 'scenario-detail' ? this.detailReturnView : 'dashboard';
      const backProg = this.detailReturnView === 'programme' && this.activeProgrammeId
        ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
      document.getElementById('btn-detail-back-label').innerText = this.detailReturnView === 'programme'
        ? (backProg ? backProg.name : 'All scenarios')
        : this.detailReturnView === 'planner' ? 'Organiser' : 'Programmes';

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

      const ov = scenario.overview || {};
      const demo = scenario.patientInfo?.demographics || {};
      const bg = scenario.patientInfo?.background || {};
      const setup = scenario.environment?.setup || {};

      // Section groups mirror the editor's seven steps. Each group has a colour
      // key (the --sec-* tokens) shown on the section rule, the header band and
      // the table of contents. The colour is never the only cue: the first
      // section of each group also names the group.
      const GROUPS = {
        general:     'General & governance',
        outcomes:    'Learning outcomes',
        patient:     'Patient & SBAR',
        setup:       'Faculty & setup',
        progression: 'Progression',
        debrief:     'Prebrief & debrief',
        governance:  'ASPiH & references'
      };
      let lastGroup = null;
      const section = (n, group, title, body) => {
        const label = GROUPS[group];
        const showGroup = group !== lastGroup && !title.toLowerCase().includes(label.toLowerCase());
        lastGroup = group;
        return `
          <section class="doc-section sec-${group}" data-group="${group}">
            <div class="detail-section-header">
              <span class="section-meta"><span class="section-num">${String(n).padStart(2, '0')}</span>${showGroup ? `<span class="section-group">${label}</span>` : ''}</span>
              <h2>${title}</h2>
            </div>
            ${body}
          </section>`;
      };
      const none = (text) => `<p class="empty-note">${text}</p>`;
      const vitalChip = (cls, label, value) => `
                  <div class="vital-chip ${cls}">
                    <span class="vital-chip-label">${label}</span>
                    <span class="vital-chip-value">${value}</span>
                  </div>`;
      const vitalsRow = (v = {}) => `
                <div class="vitals-row" aria-label="Target vital signs">
                  ${vitalChip('vital-hr', 'HR', v.hr || '—')}
                  ${vitalChip('vital-rr', 'RR', v.rr || '—')}
                  ${vitalChip('vital-spo2', 'SpO₂', `${v.spo2 || '—'}%`)}
                  ${vitalChip('vital-bp', 'BP', v.bp || '—')}
                  ${vitalChip('vital-temp', 'Temp', `${v.temp || '—'}°C`)}
                  ${vitalChip('vital-gcs', 'GCS', v.gcs || '—')}
                </div>`;
      // Labelled facts in a responsive grid; `wide` spans the full row.
      const fact = (label, value, wide = false) => `
            <div class="fact${wide ? ' fact-wide' : ''}"><dt>${label}</dt><dd>${value || '—'}</dd></div>`;
      const stat = (label, value, unit) => `
            <div class="doc-stat"><span class="doc-stat-label">${label}</span><span class="doc-stat-value">${value ?? '—'}</span><span class="doc-stat-unit">${unit}</span></div>`;
      const timings = `
          <div class="doc-stats">
            ${stat('Scenario', ov.duration, 'min')}
            ${stat('Debrief', ov.debriefDuration, 'min')}
            ${stat('Total, incl. prebrief', ov.totalSessionTime, 'min')}
          </div>`;

      // Allergies are a safety flag: shown in red with an icon and the word
      // "Allergies", unless none are recorded.
      const allergies = (bg.allergies || '').trim();
      const hasAllergy = allergies && !/^(nkda|nka|none|no known)/i.test(allergies);
      const patientCard = () => `
          <div class="patient-card">
            <div class="patient-id">
              <span class="patient-avatar" aria-hidden="true"><i class="fa-solid fa-user"></i></span>
              <div>
                <p class="patient-name">${demo.name || 'Unnamed patient'}</p>
                <p class="patient-meta">${[demo.age, demo.sex, demo.weight].filter(Boolean).join(' · ') || 'Demographics not entered'}</p>
                ${demo.identifier ? `<p class="patient-meta mono">${demo.identifier}</p>` : ''}
              </div>
            </div>
            ${hasAllergy
              ? `<p class="allergy-alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span><strong>Allergies:</strong> ${allergies}</span></p>`
              : `<p class="allergy-none"><i class="fa-solid fa-check" aria-hidden="true"></i> No known allergies</p>`}
          </div>
          ${bg.presentingComplaint ? `
          <div class="presenting">
            <span class="fact-label">Presenting complaint</span>
            <p>“${bg.presentingComplaint}”</p>
          </div>` : ''}`;

      const sbarBlock = (h) => `
            <div class="sbar-card">
              <h3 class="block-title"><i class="fa-solid fa-user-doctor" aria-hidden="true"></i> Handover to ${h.role || 'learner'}</h3>
              <dl class="sbar-list">
                <div class="sbar-row"><dt><span class="sbar-letter" aria-hidden="true">S</span>Situation</dt><dd>${h.situation || '—'}</dd></div>
                <div class="sbar-row"><dt><span class="sbar-letter" aria-hidden="true">B</span>Background</dt><dd>${h.background || '—'}</dd></div>
                <div class="sbar-row"><dt><span class="sbar-letter" aria-hidden="true">A</span>Assessment</dt><dd>${h.assessment || '—'}</dd></div>
                <div class="sbar-row"><dt><span class="sbar-letter" aria-hidden="true">R</span>Recommendation</dt><dd>${h.recommendation || '—'}</dd></div>
              </dl>
            </div>`;
      const sbarAll = handovers.map(sbarBlock).join('') || none('No handovers entered.');

      const docHeader = (kicker) => `
          <header class="doc-header">
            <div>
              <span class="scenario-code">${scenario.code}</span>
              <h1 class="doc-title">${scenario.title}</h1>
              <p class="doc-kicker">${kicker}</p>
            </div>
            <dl class="doc-governance">
              <dt>Version</dt><dd>${scenario.version || '—'}</dd>
              <dt>Last reviewed</dt><dd>${scenario.lastReviewed || '—'}</dd>
              <dt>Review due</dt><dd>${scenario.nextReviewDue || '—'}</dd>
            </dl>
          </header>`;

      // --- Brief: the one-page faculty view ---
      const firstPhase = progression[0];
      const briefHtml = `
        <article class="panel detail-doc brief-doc">
          ${docHeader('Faculty brief')}

          <div class="brief-grid">
            <section class="brief-block sec-patient" aria-labelledby="brief-patient">
              <h2 class="brief-title" id="brief-patient">Patient</h2>
              ${patientCard()}
              <dl class="fact-grid fact-grid-1">
                ${fact('Past medical history', bg.pastMedicalHistory)}
                ${fact('Current medications', bg.currentMedications)}
              </dl>
            </section>
            <section class="brief-block sec-general" aria-labelledby="brief-scenario">
              <h2 class="brief-title" id="brief-scenario">Scenario</h2>
              <p class="doc-lead">${ov.summary || 'No summary provided.'}</p>
              ${timings}
              <dl class="fact-grid">
                ${fact('Target learners', ov.targetLearners, true)}
                ${fact('Modality', ov.modality)}
                ${fact('Location', ov.location)}
              </dl>
            </section>
          </div>

          ${firstPhase ? `
          <section class="brief-block sec-progression" aria-labelledby="brief-obs">
            <h2 class="brief-title" id="brief-obs">Starting observations</h2>
            <p class="brief-sub">${firstPhase.phaseName || 'Phase 1'}${progression.length > 1 ? ` <span class="muted">(${progression.length} phases in total)</span>` : ''}</p>
            ${vitalsRow(firstPhase.vitals)}
          </section>` : ''}

          <section class="brief-block sec-patient" aria-labelledby="brief-sbar">
            <h2 class="brief-title" id="brief-sbar">SBAR handover</h2>
            ${sbarAll}
          </section>
        </article>
      `;

      // --- Full document ---
      let html = `
        <article class="panel detail-doc">
          ${docHeader('Scenario master document')}

          ${section(1, 'general', 'Scenario overview', `
          <p class="doc-lead">${ov.summary || 'Not provided'}</p>
          ${timings}
          <dl class="fact-grid">
            ${fact('Target learners', ov.targetLearners || 'Not specified', true)}
            ${fact('Pre-requisites', ov.prerequisites || 'None', true)}
            ${fact('Modality', ov.modality || 'Not specified')}
            ${fact('Location', ov.location || 'Not specified')}
          </dl>

          <h3 class="doc-subhead">Authorship &amp; sign-off</h3>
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
          </table>`)}

          ${section(2, 'outcomes', 'Learning outcomes', `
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
          </div>`)}

          ${section(3, 'patient', 'Patient information', `
          ${patientCard()}
          <h3 class="doc-subhead">Clinical background</h3>
          <dl class="fact-grid">
            ${fact('History of presenting complaint', bg.history, true)}
            ${fact('Past medical history', bg.pastMedicalHistory)}
            ${fact('Current medications', bg.currentMedications)}
            ${fact('Social / family history', bg.socialHistory)}
            ${fact('Ideas, concerns, expectations', bg.ice)}
          </dl>`)}

          ${section(4, 'patient', 'Learner handover (SBAR)', sbarAll)}

          ${section(5, 'setup', 'Faculty & roles', `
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
          </div>`)}

          ${section(6, 'setup', 'Environment & equipment', `
          <h3 class="doc-subhead">Setup at scenario start</h3>
          <dl class="fact-grid fact-grid-4">
            ${fact('Location / setting', setup.location)}
            ${fact('Simulator', setup.simulator)}
            ${fact('Patient position', setup.position)}
            ${fact('Monitor setup', setup.monitorSetup)}
            ${fact('Vascular access', setup.vascularAccess)}
            ${fact('Oxygen at start', setup.oxygenAtStart)}
            ${fact('Fluids running', setup.fluidsRunning)}
            ${fact('Moulage', setup.moulage)}
          </dl>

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
          </div>`)}

          ${section(7, 'progression', 'Scenario progression', `
          ${progression.length > 1 ? `
          <ol class="phase-outline" aria-label="Phases">
            ${progression.map((p, index) => `
              <li><button type="button" class="phase-jump" data-target="detail-phase-${index}">
                <span class="phase-index">P${index + 1}</span><span class="phase-jump-name">${p.phaseName}</span><span class="muted nowrap">${p.duration}</span>
              </button></li>
            `).join('')}
          </ol>` : ''}
          <div class="phase-stack">
            ${progression.map((p, index) => `
              <section class="phase-card" id="detail-phase-${index}">
                <div class="phase-head">
                  <h3><span class="phase-index">P${index + 1}</span>${p.phaseName}</h3>
                  <span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${p.duration}</span>
                </div>
                <p class="phase-trigger">Trigger: <strong>${p.trigger}</strong></p>

                ${vitalsRow(p.vitals)}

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
          </div>`)}

          ${section(8, 'debrief', 'Prebrief', `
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
          </table>`)}

          ${section(9, 'debrief', 'Debrief plan (PEARLS)', `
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
          </div>`)}

          ${section(10, 'governance', 'ASPiH Standards 2023 mapping', `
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
          </div>`)}

          ${section(11, 'governance', 'Supporting materials & version history', `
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
          </div>`)}
        </article>
      `;

      // Three tab panels: the one-page brief, the full document in a centred
      // layout with a sticky table of contents, and the scenario's files.
      const review = scenario.review || {};
      const draftBanner = review.status === 'draft' ? `
        <div class="draft-banner" role="note">
          <i class="fa-solid fa-file-circle-exclamation" aria-hidden="true"></i>
          <div class="draft-banner-text">
            <strong>Draft — needs clinical review before use.</strong>
            <span>Created through the API${review.apiKeyName ? ` with the key “${review.apiKeyName}”` : ''}${review.createdBy ? ` by ${review.createdBy}` : ''}${review.createdAt ? ` on ${this.formatFileDate(review.createdAt)}` : ''}${this.allProgrammes.find(p => p.id === review.intendedProgrammeId) ? `, for ${esc(this.allProgrammes.find(p => p.id === review.intendedProgrammeId).name)}` : ''}. Check every dose, observation and result before approving it.</span>
          </div>
          ${canEdit ? '<button type="button" class="btn btn-primary btn-sm" id="btn-approve-draft"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Approve for use</button>' : ''}
        </div>` : '';

      container.innerHTML = `${draftBanner}
        <div class="detail-panel" id="detail-panel-brief" role="tabpanel" aria-labelledby="detail-tab-brief">
          <div class="brief-wrap">${briefHtml}</div>
        </div>
        <div class="detail-panel" id="detail-panel-full" role="tabpanel" aria-labelledby="detail-tab-full" hidden>
          <div class="detail-layout">
            <nav class="detail-toc" id="detail-toc"></nav>
            <div class="detail-main">${html}</div>
          </div>
        </div>
        <div class="detail-panel" id="detail-panel-files" role="tabpanel" aria-labelledby="detail-tab-files" hidden>
          <div class="files-wrap" id="files-root"></div>
        </div>
      `;

      // TOC entries carry their group's colour key on the left rule.
      const sections = container.querySelectorAll('#detail-panel-full .doc-section');
      const headers = [];
      const toc = document.getElementById('detail-toc');
      toc.setAttribute('aria-label', 'On this page');
      toc.innerHTML = '<span class="overline" style="padding-left: var(--space-xs);">On this page</span>' + Array.from(sections).map((s, i) => {
        const h = s.querySelector('.detail-section-header');
        h.id = `detail-sec-${i}`;
        headers.push(h);
        const label = h.querySelector('h2')?.textContent || `Section ${i + 1}`;
        return `<a href="#detail-sec-${i}" data-target="detail-sec-${i}" class="sec-${s.dataset.group}" title="${esc(GROUPS[s.dataset.group])}"><span>${esc(label)}</span></a>`;
      }).join('');

      const jumpTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toc.querySelectorAll('a').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault();
        jumpTo(a.dataset.target);
      }));
      container.querySelectorAll('.phase-jump').forEach(b => b.addEventListener('click', () => jumpTo(b.dataset.target)));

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

      document.getElementById('btn-approve-draft')?.addEventListener('click', () => this.approveDraft(id, review.intendedProgrammeId));

      this.bindDetailViewSwitch();
      // A newly opened scenario starts on the remembered document view; the
      // Files tab is only kept when re-rendering the same scenario.
      const sameScenario = this.files?.scenarioId === id;
      this.setDetailView(this.detailView === 'files' && !sameScenario
        ? this.savedDetailView()
        : (this.detailView || this.savedDetailView()));
      this.loadScenarioFiles(id, canEdit);

      app.navigate('scenario-detail');

      // Auto-toggle admin only controls on details sheet
      app.applyRoleRestrictions();
    } catch (err) {
      app.showToast('Failed to load scenario details: ' + err.message, 'error');
    }
  },

  async approveDraft(id, intendedProgrammeId) {
    const prog = this.allProgrammes.find(p => p.id === intendedProgrammeId);
    const ok = await app.confirm({
      title: 'Approve this scenario for use?',
      message: `Confirm you’ve checked the clinical content: doses, observations, results and cues.${prog ? ` It will be added to ${prog.name}.` : ''}`,
      confirmText: 'Approve for use'
    });
    if (!ok) return;
    try {
      await api.approveScenario(id);
      await this.refreshDashboard();
      await this.viewScenarioDetail(id);
      if (prog) app.showToast(`Approved and added to ${prog.name}.`, 'success');
    } catch (err) {
      app.showToast('Couldn’t approve the scenario: ' + err.message, 'error');
    }
  },

  // Brief / Full document / Files switch on the scenario page. The last
  // document view is a per-browser convenience (Files is never the default),
  // so storage failures fall back to the brief.
  DETAIL_VIEWS: ['brief', 'full', 'files'],

  savedDetailView() {
    try { return localStorage.getItem('simhub.detailView') === 'full' ? 'full' : 'brief'; } catch { return 'brief'; }
  },

  setDetailView(view, focusTab = false) {
    this.detailView = this.DETAIL_VIEWS.includes(view) ? view : 'brief';
    this.DETAIL_VIEWS.forEach(v => {
      const on = v === this.detailView;
      const tab = document.getElementById(`detail-tab-${v}`);
      if (tab) {
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        if (on && focusTab) tab.focus();
      }
      const panel = document.getElementById(`detail-panel-${v}`);
      if (panel) panel.hidden = !on;
    });
    if (this.detailView !== 'files') {
      try { localStorage.setItem('simhub.detailView', this.detailView); } catch { /* per-browser only */ }
    }
    // Export PDF exports the open document view; there is nothing to export from Files.
    const pdfBtn = document.getElementById('btn-export-pdf');
    if (pdfBtn) {
      pdfBtn.disabled = this.detailView === 'files';
      pdfBtn.title = this.detailView === 'files' ? 'Open Brief or Full document to export a PDF' : '';
    }
  },

  bindDetailViewSwitch() {
    const bar = document.getElementById('detail-view-switch');
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';
    bar.querySelectorAll('[role="tab"]').forEach(tab => {
      tab.addEventListener('click', () => {
        if (tab.dataset.view === this.detailView) return;
        this.setDetailView(tab.dataset.view);
        window.scrollTo({ top: 0 });
      });
    });
    // Arrow keys move between the tabs (WAI-ARIA tabs pattern).
    bar.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const views = this.DETAIL_VIEWS;
      const i = views.indexOf(this.detailView);
      const next = e.key === 'Home' ? views[0] : e.key === 'End' ? views[views.length - 1]
        : views[(i + (e.key === 'ArrowRight' ? 1 : views.length - 1)) % views.length];
      this.setDetailView(next, true);
      window.scrollTo({ top: 0 });
    });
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
    this.renderApiKeys();
  },

  // --- API KEYS ---

  async renderApiKeys() {
    const tbody = document.getElementById('api-keys-tbody');
    if (!tbody) return;
    let keys;
    try {
      keys = await api.getApiKeys();
    } catch (err) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty"></td></tr>';
      tbody.querySelector('td').textContent = `Couldn’t load API keys: ${err.message}`;
      return;
    }
    if (!keys.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">No API keys yet. Create one to connect an AI assistant or script.</td></tr>';
      return;
    }
    const date = (iso) => iso ? this.formatFileDate(iso) : '';
    tbody.innerHTML = keys
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(k => `
        <tr>
          <td class="strong-cell">${esc(k.name)}</td>
          <td>
            <span class="user-name">${esc(k.userName)}</span>
            ${k.userRole ? `<span class="badge ${k.userRole === 'Admin' ? 'badge-admin' : k.userRole === 'Editor' ? 'badge-editor' : 'badge-readonly'}">${esc(k.userRole)}</span>` : ''}
          </td>
          <td class="mono">${esc(k.prefix)}…</td>
          <td class="cell-muted">${date(k.createdAt)}${k.createdBy ? `<div class="alloc-hint">by ${esc(k.createdBy)}</div>` : ''}</td>
          <td class="cell-muted">${k.lastUsedAt ? date(k.lastUsedAt) : 'Never'}</td>
          <td class="col-actions">
            <button class="icon-btn danger" data-revoke-key="${esc(k.id)}" aria-label="Revoke ${esc(k.name)}" title="Revoke key">
              <i class="fa-solid fa-ban" aria-hidden="true"></i>
            </button>
          </td>
        </tr>`).join('');
    tbody.querySelectorAll('[data-revoke-key]').forEach(btn => btn.addEventListener('click', () => {
      const key = keys.find(k => k.id === btn.dataset.revokeKey);
      if (key) this.revokeApiKey(key);
    }));
  },

  openApiKeyModal() {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const users = (this.adminUsersState.users || []).filter(u => !u.disabled);
    const me = api.user?.email;
    card.innerHTML = `
      ${this.modalHeader('New API key')}
      <p class="modal-intro">The key acts as the chosen user, with their role and programme access. Scenarios it creates arrive as drafts that need approving.</p>
      <form id="api-key-form">
        <div class="form-group">
          <label for="api-key-name">Name</label>
          <input type="text" id="api-key-name" required maxlength="80" placeholder="e.g. Claude Desktop – Tom">
          <p class="form-help">Say where it’s used, so you know what you’re revoking later.</p>
        </div>
        <div class="form-group">
          <label for="api-key-user">Acts as</label>
          <select id="api-key-user">
            ${users.map(u => `<option value="${esc(u.email)}" ${u.email === me ? 'selected' : ''}>${esc(u.name)} · ${esc(u.role)}</option>`).join('')}
          </select>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create key</button>
        </div>
      </form>`;
    document.getElementById('api-key-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const created = await api.createApiKey(document.getElementById('api-key-user').value, document.getElementById('api-key-name').value);
        this.showNewApiKey(created);
        this.renderApiKeys();
      } catch (err) {
        app.showToast(err.message, 'error');
      }
    });
    this.showModal('api-key-name');
  },

  // Show a new key once, with a ready-made Claude Desktop config.
  showNewApiKey(created) {
    const card = document.getElementById('modal-card');
    const config = JSON.stringify({
      mcpServers: {
        simhub: {
          command: 'node',
          args: ['/path/to/simhub/mcp/simhub-mcp.js'],
          env: { SIMHUB_URL: window.location.origin, SIMHUB_API_KEY: created.key }
        }
      }
    }, null, 2);
    card.innerHTML = `
      ${this.modalHeader('Copy your API key', false)}
      <p class="modal-intro"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> This is the only time the key is shown. Store it somewhere safe; treat it like a password.</p>
      <div class="secret-row">
        <code class="secret-value" id="api-key-value"></code>
        <button type="button" class="btn btn-secondary btn-sm" data-copy="api-key-value"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>
      </div>
      <h3 class="field-label" style="margin-top: var(--space-md);">Connect Claude Desktop</h3>
      <p class="form-help" style="margin: 0 0 var(--space-2xs);">Add this to Claude Desktop’s <span class="mono">claude_desktop_config.json</span>, with the real path to SimHub’s <span class="mono">mcp</span> folder. See <span class="mono">mcp/README.md</span>.</p>
      <div class="secret-row secret-block">
        <pre class="secret-value" id="api-key-config"></pre>
        <button type="button" class="btn btn-secondary btn-sm" data-copy="api-key-config"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" onclick="components.closeModal()">Done</button>
      </div>`;
    document.getElementById('api-key-value').textContent = created.key;
    document.getElementById('api-key-config').textContent = config;
    card.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(document.getElementById(btn.dataset.copy).textContent);
        app.showToast('Copied to the clipboard.', 'success');
      } catch {
        app.showToast('Couldn’t copy automatically. Select the text and copy it.', 'error');
      }
    }));
    this.showModal(null, true);
  },

  async revokeApiKey(key) {
    const ok = await app.confirm({
      title: 'Revoke this API key?',
      message: `“${key.name}” stops working immediately. Anything using it will need a new key.`,
      confirmText: 'Revoke key',
      danger: true
    });
    if (!ok) return;
    try {
      await api.revokeApiKey(key.id);
      this.renderApiKeys();
    } catch (err) {
      app.showToast(err.message, 'error');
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

  // --- 1b. PROGRAMME ORGANISER ---
  // Board (a column per programme, plus scenarios in none) and Matrix
  // (scenarios × programmes). Admins change membership by drag and drop, card
  // menus, the Add picker or matrix checkboxes: each change shows at once,
  // saves through one endpoint and offers Undo. Everyone else sees the same
  // views read-only.

  NO_PROGRAMME: '__none',

  plannerState() {
    if (!this.planner) {
      let layout = 'board';
      try { if (localStorage.getItem('simhub.plannerLayout') === 'matrix') layout = 'matrix'; } catch { /* per-browser only */ }
      this.planner = { layout, selected: new Set(), selectedCol: null, drag: null };
    }
    return this.planner;
  },

  // Lanes and matrix columns follow category order, then name.
  plannerProgrammes() {
    const order = new Map((this.allCategories || []).map((c, i) => [c.id, i]));
    const rank = (p) => order.has(p.categoryId) ? order.get(p.categoryId) : order.size;
    return [...this.allProgrammes].sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));
  },

  plannerColumns() {
    const progs = this.plannerProgrammes();
    const assigned = new Set(progs.flatMap(p => p.scenarioIds || []));
    const byId = new Map(this.allScenarios.map(s => [s.id, s]));
    const none = {
      id: this.NO_PROGRAMME,
      name: 'Not in a programme',
      scenarios: this.allScenarios.filter(s => !assigned.has(s.id))
        .sort((a, b) => String(a.title).localeCompare(String(b.title)))
    };
    return [none, ...progs.map(p => ({
      id: p.id,
      name: p.name,
      category: this.programmeCategory(p),
      scenarios: (p.scenarioIds || []).map(id => byId.get(id)).filter(Boolean)
    }))];
  },

  membershipCount(scenarioId) {
    return this.allProgrammes.filter(p => (p.scenarioIds || []).includes(scenarioId)).length;
  },

  // Navigating here draws from the cache at once, then refreshes from the server.
  async openPlanner() {
    this.renderPlanner();
    try {
      [this.allProgrammes, this.allScenarios, this.allCategories] = await Promise.all([api.getProgrammes(), api.getScenarios(), api.getCategories()]);
    } catch (err) {
      app.showToast('Failed to load programmes: ' + err.message, 'error');
      return;
    }
    if (app.currentView === 'planner') this.renderPlanner();
  },

  renderPlanner() {
    const root = document.getElementById('planner-root');
    if (!root) return;
    const st = this.plannerState();
    const canEdit = api.isAdmin();
    const q = (document.getElementById('planner-search')?.value || '').trim().toLowerCase();

    const desc = document.getElementById('planner-desc');
    if (desc) {
      const copyKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥ Option' : 'Alt';
      desc.textContent = canEdit
        ? `See which scenarios are in each programme. Drag a card to move it; hold ${copyKey} as you drop to copy it.`
        : 'See which scenarios are in each programme.';
    }
    ['board', 'matrix'].forEach(layout => {
      const tab = document.getElementById(`planner-tab-${layout}`);
      if (tab) {
        tab.setAttribute('aria-selected', String(st.layout === layout));
        tab.tabIndex = st.layout === layout ? 0 : -1;
      }
    });

    // Re-rendering replaces the controls; put keyboard focus back where it was.
    const active = document.activeElement;
    let refocus = null;
    if (active && root.contains(active)) {
      const keys = { matrixSid: 'matrix-sid', matrixProg: 'matrix-prog', select: 'select', open: 'open', cardMenu: 'card-menu', colAdd: 'col-add', colMenu: 'col-menu' };
      const attrs = Object.entries(keys).filter(([k]) => active.dataset[k])
        .map(([k, attr]) => `[data-${attr}="${CSS.escape(active.dataset[k])}"]`).join('');
      const col = active.closest('.planner-col')?.dataset.col;
      if (attrs) refocus = `${col ? `.planner-col[data-col="${CSS.escape(col)}"] ` : ''}${attrs}`;
    }

    root.innerHTML = st.layout === 'matrix'
      ? this.plannerMatrixHtml(q, canEdit)
      : this.plannerBoardHtml(q, canEdit);
    this.renderPlannerBulk();
    this.bindPlanner();
    if (refocus) root.querySelector(refocus)?.focus();
  },

  plannerBoardHtml(q, canEdit) {
    const st = this.plannerState();
    const match = s => !q || this.scenarioMatches(s, q);
    const columns = this.plannerColumns().map(col => {
      const isNone = col.id === this.NO_PROGRAMME;
      const shown = col.scenarios.filter(match);
      const hidden = col.scenarios.length - shown.length;
      const n = col.scenarios.length;
      const meta = `${n} scenario${n === 1 ? '' : 's'}${isNone ? '' : ` · ${this.minutesOf(col.scenarios)} min`}${hidden ? ` · ${hidden} filtered out` : ''}`;
      const empty = q ? 'No matches.'
        : isNone ? 'Every scenario is in a programme.'
        : canEdit ? 'Drag scenarios here, or use + to add them.' : 'No scenarios yet.';
      return `
        <section class="planner-col ${isNone ? 'planner-col-none' : ''}" data-col="${esc(col.id)}" aria-label="${esc(col.name)}">
          <header class="planner-col-head">
            <div class="planner-col-heading">
              <h2 class="planner-col-title">${col.category ? `<span class="cat-dot cat-${esc(col.category.color)}" title="${esc(col.category.name)}"></span>` : ''}${esc(col.name)}</h2>
              <p class="planner-col-meta">${meta}</p>
            </div>
            ${canEdit && !isNone ? `
            <div class="planner-col-tools">
              <button type="button" class="icon-btn" data-col-add="${esc(col.id)}" aria-label="Add scenarios to ${esc(col.name)}" title="Add scenarios">
                <i class="fa-solid fa-plus" aria-hidden="true"></i>
              </button>
              <button type="button" class="icon-btn" data-col-menu="${esc(col.id)}" aria-label="More actions for ${esc(col.name)}" aria-haspopup="menu" aria-expanded="false">
                <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
              </button>
            </div>` : ''}
          </header>
          <ol class="planner-list" data-col="${esc(col.id)}">
            ${shown.map(s => this.plannerCardHtml(s, col.id, canEdit, st)).join('') || `<li class="planner-empty">${empty}</li>`}
          </ol>
        </section>`;
    }).join('');
    return `<div class="planner-board">${columns}</div>`;
  },

  plannerCardHtml(s, colId, canEdit, st) {
    const memberOf = this.allProgrammes.filter(p => (p.scenarioIds || []).includes(s.id));
    const others = memberOf.filter(p => p.id !== colId).map(p => p.name);
    const selected = st.selectedCol === colId && st.selected.has(s.id);
    const draft = s.status === 'draft';
    return `
      <li class="planner-card ${selected ? 'is-selected' : ''} ${draft ? 'is-draft' : ''}" data-sid="${esc(s.id)}" ${canEdit && !draft ? 'draggable="true"' : ''}>
        ${canEdit && !draft ? `<input type="checkbox" class="planner-check" data-select="${esc(s.id)}" ${selected ? 'checked' : ''} aria-label="Select ${esc(s.title)}">` : ''}
        <button type="button" class="planner-card-main" data-open="${esc(s.id)}">
          <span class="planner-card-top">
            <span class="scenario-code">${esc(s.code)}</span>
            <span class="planner-card-mins">${esc(s.duration)} min</span>
          </span>
          <span class="planner-card-title">${esc(s.title)}</span>
          ${draft ? '<span class="planner-card-shared"><span class="badge badge-warning">Draft</span> Approve before adding to a programme</span>' : ''}
          ${others.length ? `<span class="planner-card-shared" title="${esc(`Also in ${others.join(', ')}`)}"><i class="fa-solid fa-link" aria-hidden="true"></i> In ${memberOf.length} programmes<span class="sr-only">: also in ${esc(others.join(', '))}</span></span>` : ''}
        </button>
        ${canEdit ? `
        <button type="button" class="icon-btn planner-card-menu" data-card-menu="${esc(s.id)}" aria-label="Actions for ${esc(s.title)}" aria-haspopup="menu" aria-expanded="false">
          <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
        </button>` : ''}
      </li>`;
  },

  plannerMatrixHtml(q, canEdit) {
    const progs = this.plannerProgrammes();
    if (!progs.length) {
      return `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-graduation-cap"></i></div>
          <h3>No programmes yet</h3>
          <p>Create a programme to start assigning scenarios.</p>
        </div>`;
    }
    const scenarios = this.allScenarios
      .filter(s => !q || this.scenarioMatches(s, q))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));

    const head = progs.map(p => `
      <th scope="col" class="pm-head">
        <button type="button" class="pm-head-btn" data-open-prog="${esc(p.id)}">${esc(p.name)}</button>
        <span class="pm-head-count">${(p.scenarioIds || []).length}</span>
      </th>`).join('');

    const rows = scenarios.map(s => {
      const count = this.membershipCount(s.id);
      const cells = progs.map(p => {
        const inProg = (p.scenarioIds || []).includes(s.id);
        const label = `${s.title} in ${p.name}`;
        return `<td class="pm-cell ${inProg ? 'is-in' : ''}">${canEdit
          ? `<input type="checkbox" data-matrix-sid="${esc(s.id)}" data-matrix-prog="${esc(p.id)}" ${inProg ? 'checked' : ''} ${s.status === 'draft' ? 'disabled title="Approve this draft before adding it to a programme"' : ''} aria-label="${esc(label)}">`
          : (inProg ? '<i class="fa-solid fa-check" aria-hidden="true"></i><span class="sr-only">In programme</span>' : '<span class="sr-only">Not in programme</span>')}</td>`;
      }).join('');
      return `
        <tr class="${count === 0 ? 'pm-orphan' : ''}">
          <th scope="row" class="pm-row-head">
            <button type="button" class="pm-open" data-open="${esc(s.id)}">
              <span class="scenario-code">${esc(s.code)}</span>
              <span class="pm-title">${esc(s.title)}</span>
            </button>
          </th>
          ${cells}
          <td class="pm-total">${s.status === 'draft' ? '<span class="badge badge-warning">Draft</span>' : count === 0 ? '<span class="badge badge-warning">None</span>' : count}</td>
        </tr>`;
    }).join('') || `<tr><td class="table-empty" colspan="${progs.length + 2}">No scenarios match the filter.</td></tr>`;

    return `
      <div class="panel planner-matrix-panel">
        <div class="planner-matrix-wrap">
          <table class="planner-matrix">
            <thead>
              <tr>
                <th scope="col" class="pm-corner">Scenario</th>
                ${head}
                <th scope="col" class="pm-head pm-total-head">Programmes</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  },

  renderPlannerBulk() {
    const bar = document.getElementById('planner-bulk');
    if (!bar) return;
    const st = this.plannerState();
    const n = st.selected.size;
    bar.hidden = n === 0 || st.layout !== 'board' || !api.isAdmin();
    if (bar.hidden) { bar.innerHTML = ''; return; }
    const fromNone = st.selectedCol === this.NO_PROGRAMME;
    const colName = fromNone ? 'Not in a programme' : (this.allProgrammes.find(p => p.id === st.selectedCol)?.name || '');
    bar.innerHTML = `
      <span class="planner-bulk-count">${n} selected</span>
      <span class="planner-bulk-from"></span>
      <div class="planner-bulk-actions">
        ${fromNone ? '' : '<button type="button" class="btn btn-secondary btn-sm" data-bulk="move"><i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i> Move to…</button>'}
        <button type="button" class="btn btn-secondary btn-sm" data-bulk="copy"><i class="fa-regular fa-copy" aria-hidden="true"></i> ${fromNone ? 'Add to…' : 'Copy to…'}</button>
        ${fromNone ? '' : '<button type="button" class="btn btn-danger btn-sm" data-bulk="remove"><i class="fa-solid fa-circle-minus" aria-hidden="true"></i> Remove</button>'}
        <button type="button" class="btn btn-ghost btn-sm" data-bulk="clear">Clear</button>
      </div>`;
    bar.querySelector('.planner-bulk-from').textContent = `in ${colName}`;
    bar.querySelectorAll('[data-bulk]').forEach(b => b.addEventListener('click', () => {
      const sids = [...st.selected];
      const from = st.selectedCol;
      if (b.dataset.bulk === 'clear') { this.clearPlannerSelection(); this.renderPlanner(); }
      else if (b.dataset.bulk === 'remove') this.plannerChange({ action: 'remove', scenarioIds: sids, from });
      else this.openPlannerTransferModal(sids, from, b.dataset.bulk);
    }));
  },

  clearPlannerSelection() {
    const st = this.plannerState();
    st.selected.clear();
    st.selectedCol = null;
  },

  // Event delegation on the organiser root and toolbar, bound once.
  bindPlanner() {
    const st = this.plannerState();
    const root = document.getElementById('planner-root');
    if (!root || root.dataset.bound) return;
    root.dataset.bound = '1';

    document.getElementById('planner-view-switch')?.querySelectorAll('[data-layout]').forEach(tab => {
      tab.addEventListener('click', () => {
        st.layout = tab.dataset.layout;
        try { localStorage.setItem('simhub.plannerLayout', st.layout); } catch { /* per-browser only */ }
        this.clearPlannerSelection();
        this.renderPlanner();
      });
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        st.layout = st.layout === 'board' ? 'matrix' : 'board';
        this.clearPlannerSelection();
        this.renderPlanner();
        document.getElementById(`planner-tab-${st.layout}`)?.focus();
      });
    });

    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-open], [data-open-prog], [data-col-add], [data-col-menu], [data-card-menu]');
      if (!t) return;
      if (t.dataset.open) this.viewScenarioDetail(t.dataset.open);
      else if (t.dataset.openProg) this.openProgramme(t.dataset.openProg);
      else if (t.dataset.colAdd) this.openPlannerAddModal(t.dataset.colAdd);
      else if (t.dataset.colMenu) this.openColumnMenu(t, t.dataset.colMenu);
      else if (t.dataset.cardMenu) this.openCardMenu(t, t.dataset.cardMenu, t.closest('.planner-col').dataset.col);
    });

    root.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.select) {
        const col = t.closest('.planner-col').dataset.col;
        if (st.selectedCol !== col) { st.selected.clear(); st.selectedCol = col; }
        if (t.checked) st.selected.add(t.dataset.select);
        else st.selected.delete(t.dataset.select);
        if (!st.selected.size) st.selectedCol = null;
        t.closest('.planner-card').classList.toggle('is-selected', t.checked);
        this.renderPlannerBulk();
      } else if (t.dataset.matrixSid) {
        this.plannerChange(t.checked
          ? { action: 'add', scenarioIds: [t.dataset.matrixSid], to: t.dataset.matrixProg }
          : { action: 'remove', scenarioIds: [t.dataset.matrixSid], from: t.dataset.matrixProg });
      }
    });

    // Drag and drop (board only; menus cover keyboard and touch).
    root.addEventListener('dragstart', (e) => this.plannerDragStart(e));
    root.addEventListener('dragover', (e) => this.plannerDragOver(e));
    root.addEventListener('dragleave', (e) => {
      if (!st.drag || root.contains(e.relatedTarget)) return;
      this.plannerDropCleanup();
    });
    root.addEventListener('drop', (e) => this.plannerDrop(e));
    root.addEventListener('dragend', () => { st.drag = null; this.plannerDropCleanup(true); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && app.currentView === 'planner' && st.selected.size
          && document.getElementById('modal-container').style.display !== 'flex') {
        this.clearPlannerSelection();
        this.renderPlanner();
      }
    });
  },

  // What a drop does, from the source and target columns (and Alt/Option).
  plannerDropOperation(from, to, copyKey) {
    const NONE = this.NO_PROGRAMME;
    if (to === NONE) return from === NONE ? null : { action: 'remove', effect: 'move', label: 'Drop to remove from its programme' };
    if (from === NONE) return { action: 'add', effect: 'copy', label: 'Add here' };
    if (from === to) return { action: 'move', effect: 'move', label: 'Move here' };
    return copyKey
      ? { action: 'copy', effect: 'copy', label: 'Copy here' }
      : { action: 'move', effect: 'move', label: 'Move here' };
  },

  plannerDragStart(e) {
    const card = e.target.closest?.('.planner-card');
    if (!card || !api.isAdmin()) return;
    const st = this.plannerState();
    const col = card.closest('.planner-col').dataset.col;
    const sid = card.dataset.sid;
    const sids = st.selectedCol === col && st.selected.has(sid) ? [...st.selected] : [sid];
    st.drag = { sids, from: col };
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', sids.join(','));
    requestAnimationFrame(() => {
      card.closest('.planner-list').querySelectorAll('.planner-card').forEach(c => {
        if (sids.includes(c.dataset.sid)) c.classList.add('is-dragging');
      });
    });
  },

  plannerDragOver(e) {
    const st = this.plannerState();
    const list = e.target.closest?.('.planner-list');
    if (!st.drag || !list) return;
    const to = list.dataset.col;
    const op = this.plannerDropOperation(st.drag.from, to, e.altKey);
    if (!op) { this.plannerDropCleanup(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = op.effect;

    document.querySelectorAll('.planner-col.is-drop-target').forEach(c => {
      if (c.dataset.col !== to) c.classList.remove('is-drop-target');
    });
    list.closest('.planner-col').classList.add('is-drop-target');

    let marker = document.getElementById('planner-drop');
    if (!marker) {
      marker = document.createElement('li');
      marker.id = 'planner-drop';
      marker.className = 'planner-drop';
      marker.setAttribute('aria-hidden', 'true');
    }
    marker.textContent = op.label;
    if (op.action === 'remove') {
      if (marker.parentElement !== list || list.firstElementChild !== marker) list.prepend(marker);
      return;
    }
    const before = this.plannerCardBefore(list, e.clientY);
    if (before) { if (marker.nextElementSibling !== before) list.insertBefore(marker, before); }
    else if (list.lastElementChild !== marker) list.appendChild(marker);
  },

  // The first visible, non-dragged card whose middle is below the pointer.
  plannerCardBefore(list, y) {
    return [...list.querySelectorAll('.planner-card:not(.is-dragging)')]
      .find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; }) || null;
  },

  plannerDropCleanup(all = false) {
    document.getElementById('planner-drop')?.remove();
    document.querySelectorAll('.planner-col.is-drop-target').forEach(c => c.classList.remove('is-drop-target'));
    if (all) document.querySelectorAll('.planner-card.is-dragging').forEach(c => c.classList.remove('is-dragging'));
  },

  plannerDrop(e) {
    const st = this.plannerState();
    const list = e.target.closest?.('.planner-list');
    if (!st.drag || !list) return;
    e.preventDefault();
    const { sids, from } = st.drag;
    const to = list.dataset.col;
    const op = this.plannerDropOperation(from, to, e.altKey);
    const before = this.plannerCardBefore(list, e.clientY);
    st.drag = null;
    this.plannerDropCleanup(true);
    if (!op) return;
    if (op.action === 'remove') {
      this.plannerChange({ action: 'remove', scenarioIds: sids, from });
      return;
    }
    // Position in the full programme list (the filter may hide some cards).
    const prog = this.allProgrammes.find(p => p.id === to);
    const ids = (prog?.scenarioIds || []).filter(id => !sids.includes(id));
    const visible = [...list.querySelectorAll('.planner-card')].map(c => c.dataset.sid).filter(id => !sids.includes(id));
    const index = before ? ids.indexOf(before.dataset.sid)
      : visible.length ? ids.indexOf(visible[visible.length - 1]) + 1 : ids.length;
    this.plannerChange({ action: op.action, scenarioIds: sids, from: from === this.NO_PROGRAMME ? null : from, to, index });
  },

  // Mirror of the server's membership rules, for the optimistic update.
  applyMembershipLocal({ action, scenarioIds, from, to, index }) {
    const source = from ? this.allProgrammes.find(p => p.id === from) : null;
    const target = to ? this.allProgrammes.find(p => p.id === to) : null;
    if (source && (action === 'remove' || action === 'move')) {
      source.scenarioIds = (source.scenarioIds || []).filter(id => !scenarioIds.includes(id));
    }
    if (target && action !== 'remove') {
      const reorder = action === 'move' && target === source;
      const current = target.scenarioIds || [];
      const incoming = scenarioIds.filter(id => reorder || !current.includes(id));
      const list = current.filter(id => !incoming.includes(id));
      const at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
      list.splice(at, 0, ...incoming);
      target.scenarioIds = list;
    }
  },

  // Apply at once, save, and offer Undo (which restores the exact previous lists).
  async plannerChange(change, { toast = true } = {}) {
    const affected = [...new Set([change.from, change.to].filter(Boolean))];
    const snapshot = affected
      .map(id => this.allProgrammes.find(p => p.id === id))
      .filter(Boolean)
      .map(p => ({ ...p, scenarioIds: [...(p.scenarioIds || [])] }));
    const restore = (progs) => progs.forEach(s => {
      const i = this.allProgrammes.findIndex(p => p.id === s.id);
      if (i !== -1) this.allProgrammes[i] = { ...s, scenarioIds: [...s.scenarioIds] };
    });

    this.applyMembershipLocal(change);
    this.clearPlannerSelection();
    this.renderPlanner();

    try {
      const result = await api.changeMembership(change);
      restore(result.programmes || []);
      this.renderPlanner();
    } catch (err) {
      restore(snapshot);
      this.renderPlanner();
      app.showToast('Couldn’t update the programme: ' + err.message, 'error');
      return;
    }

    const message = toast && this.membershipMessage(change);
    if (!message) return;
    app.showToast(message, 'success', 6000, {
      label: 'Undo',
      onClick: async () => {
        restore(snapshot);
        this.renderPlanner();
        try {
          for (const p of snapshot) await api.updateProgramme(p.id, p);
        } catch (err) {
          app.showToast('Couldn’t undo: ' + err.message, 'error');
          this.refreshDashboard();
        }
      }
    });
  },

  membershipMessage({ action, scenarioIds, from, to }) {
    const first = this.allScenarios.find(s => s.id === scenarioIds[0]);
    const what = scenarioIds.length === 1 ? `“${first ? first.title : 'Scenario'}”` : `${scenarioIds.length} scenarios`;
    const name = (id) => this.allProgrammes.find(p => p.id === id)?.name || 'the programme';
    if (action === 'move') return from === to ? null : `Moved ${what} to ${name(to)}.`;
    if (action === 'copy') return `Copied ${what} to ${name(to)}.`;
    if (action === 'add') return `Added ${what} to ${name(to)}.`;
    return `Removed ${what} from ${name(from)}.`;
  },

  openCardMenu(anchor, sid, colId) {
    if (this.allScenarios.find(s => s.id === sid)?.status === 'draft') {
      this.openMenu(anchor, [
        { label: 'Review draft', icon: 'fa-arrow-up-right-from-square', onClick: () => this.viewScenarioDetail(sid) },
        { label: 'Duplicate', icon: 'fa-clone', onClick: () => this.plannerDuplicate([sid], null) }
      ]);
      return;
    }
    const inProg = colId !== this.NO_PROGRAMME;
    const prog = inProg ? this.allProgrammes.find(p => p.id === colId) : null;
    const pos = prog ? prog.scenarioIds.indexOf(sid) : -1;
    const items = [
      { label: 'Open scenario', icon: 'fa-arrow-up-right-from-square', onClick: () => this.viewScenarioDetail(sid) },
      'sep'
    ];
    if (inProg) {
      if (pos > 0) items.push({ label: 'Move up', icon: 'fa-arrow-up', onClick: () => this.plannerChange({ action: 'move', scenarioIds: [sid], from: colId, to: colId, index: pos - 1 }) });
      if (pos !== -1 && pos < prog.scenarioIds.length - 1) items.push({ label: 'Move down', icon: 'fa-arrow-down', onClick: () => this.plannerChange({ action: 'move', scenarioIds: [sid], from: colId, to: colId, index: pos + 1 }) });
      items.push({ label: 'Move to…', icon: 'fa-arrow-right-arrow-left', onClick: () => this.openPlannerTransferModal([sid], colId, 'move') });
      items.push({ label: 'Copy to…', icon: 'fa-copy', onClick: () => this.openPlannerTransferModal([sid], colId, 'copy') });
    } else {
      items.push({ label: 'Add to programme…', icon: 'fa-folder-plus', onClick: () => this.openPlannerTransferModal([sid], colId, 'copy') });
    }
    items.push({ label: 'Duplicate', icon: 'fa-clone', onClick: () => this.plannerDuplicate([sid], inProg ? colId : null) });
    if (inProg) {
      items.push('sep');
      items.push({ label: 'Remove from programme', icon: 'fa-circle-minus', danger: true, onClick: () => this.plannerChange({ action: 'remove', scenarioIds: [sid], from: colId }) });
    }
    this.openMenu(anchor, items);
  },

  openColumnMenu(anchor, progId) {
    this.openMenu(anchor, [
      { label: 'Open programme', icon: 'fa-arrow-up-right-from-square', onClick: () => this.openProgramme(progId) },
      { label: 'Edit details', icon: 'fa-pen', onClick: () => this.openProgrammeModal(progId) },
      'sep',
      { label: 'Delete programme', icon: 'fa-trash', danger: true, onClick: () => this.deleteProgramme(progId) }
    ]);
  },

  // A small action menu anchored to a button. Arrow keys move, Escape closes
  // and returns focus; clicking outside, scrolling or resizing closes it.
  openMenu(anchor, items) {
    this.closeMenu();
    const menu = document.createElement('div');
    menu.className = 'popover-menu';
    menu.setAttribute('role', 'menu');
    items.forEach(item => {
      if (item === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'popover-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `popover-item${item.danger ? ' danger' : ''}`;
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `<i class="fa-solid ${item.icon}" aria-hidden="true"></i>`;
      btn.append(document.createTextNode(item.label));
      btn.addEventListener('click', () => { this.closeMenu(); item.onClick(); });
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);

    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8)}px`;
    anchor.setAttribute('aria-expanded', 'true');

    const entries = [...menu.querySelectorAll('.popover-item')];
    entries[0]?.focus();
    const onKey = (e) => {
      const i = entries.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); entries[(i + 1) % entries.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); entries[(i - 1 + entries.length) % entries.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); entries[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); entries[entries.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.closeMenu(true); }
      else if (e.key === 'Tab') this.closeMenu();
    };
    const onOutside = (e) => { if (!menu.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) this.closeMenu(); };
    const onMove = () => this.closeMenu();
    menu.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    this._menu = {
      anchor,
      remove: () => {
        menu.remove();
        anchor.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', onMove);
        window.removeEventListener('scroll', onMove, true);
      }
    };
  },

  closeMenu(returnFocus = false) {
    if (!this._menu) return;
    const { anchor, remove } = this._menu;
    this._menu = null;
    remove();
    if (returnFocus) anchor.focus();
  },

  // Pick scenarios to add to a programme: searchable, multi-select, showing
  // where each scenario already sits.
  openPlannerAddModal(progId) {
    const prog = this.allProgrammes.find(p => p.id === progId);
    const card = document.getElementById('modal-card');
    if (!prog || !card) return;
    const candidates = this.allScenarios
      .filter(s => s.status !== 'draft' && !(prog.scenarioIds || []).includes(s.id))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const whereIs = (sid) => {
      const names = this.allProgrammes.filter(p => (p.scenarioIds || []).includes(sid)).map(p => p.name);
      return names.length ? `In ${names.join(', ')}` : 'Not in a programme';
    };

    card.innerHTML = `
      ${this.modalHeader('Add scenarios')}
      <p class="modal-intro"></p>
      ${candidates.length ? `
      <form id="planner-add-form">
        <div class="search-box planner-add-search">
          <i class="fa-solid fa-magnifying-glass search-icon" aria-hidden="true"></i>
          <label for="planner-add-search" class="sr-only">Filter scenarios</label>
          <input type="search" id="planner-add-search" placeholder="Filter by title or code">
        </div>
        <fieldset class="form-group" style="border: 0;">
          <legend class="sr-only">Scenarios to add</legend>
          <div class="programme-scenarios-select planner-add-list">
            ${candidates.map(s => `
              <label class="programme-scenario-option" data-search="${esc(`${s.title} ${s.code}`.toLowerCase())}">
                <input type="checkbox" value="${esc(s.id)}">
                <span class="scenario-code">${esc(s.code)}</span>
                <span class="planner-add-text"><span>${esc(s.title)}</span><span class="text-xs muted">${esc(whereIs(s.id))}</span></span>
              </label>`).join('')}
          </div>
        </fieldset>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary" id="planner-add-submit" disabled>Add scenarios</button>
        </div>
      </form>` : `
      <p class="empty-note">Every scenario is already in this programme.</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" onclick="components.closeModal()">Close</button></div>`}`;
    card.querySelector('.modal-intro').textContent = `Choose scenarios to add to ${prog.name}.`;

    const form = document.getElementById('planner-add-form');
    if (form) {
      const submit = document.getElementById('planner-add-submit');
      const update = () => {
        const n = form.querySelectorAll('input[type="checkbox"]:checked').length;
        submit.disabled = n === 0;
        submit.textContent = n ? `Add ${n} scenario${n === 1 ? '' : 's'}` : 'Add scenarios';
      };
      form.addEventListener('change', update);
      document.getElementById('planner-add-search').addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        form.querySelectorAll('.programme-scenario-option').forEach(o => { o.hidden = q && !o.dataset.search.includes(q); });
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const ids = [...form.querySelectorAll('input[type="checkbox"]:checked')].map(i => i.value);
        if (!ids.length) return;
        this.closeModal();
        this.plannerChange({ action: 'add', scenarioIds: ids, to: progId });
      });
    }
    this.showModal(form ? 'planner-add-search' : null);
  },

  // Move or copy scenarios to another programme. Copy offers a shared copy
  // (the same scenario in both programmes) or independent duplicates.
  openPlannerTransferModal(sids, fromCol, mode) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const fromNone = fromCol === this.NO_PROGRAMME;
    const title = mode === 'move' ? 'Move to programme' : fromNone ? 'Add to programme' : 'Copy to programme';
    const targets = this.plannerProgrammes().filter(p => p.id !== fromCol);
    const first = this.allScenarios.find(s => s.id === sids[0]);
    const what = sids.length === 1 ? `“${first ? first.title : 'this scenario'}”` : `${sids.length} scenarios`;
    const allIn = (p) => sids.every(id => (p.scenarioIds || []).includes(id));
    const firstOpen = targets.find(p => !allIn(p));

    card.innerHTML = `
      ${this.modalHeader(title)}
      <p class="modal-intro"></p>
      ${targets.length ? `
      <form id="planner-transfer-form">
        <fieldset class="form-group" style="border: 0;">
          <legend class="field-label">Programme</legend>
          <div class="programme-scenarios-select">
            ${targets.map(p => `
              <label class="programme-scenario-option">
                <input type="radio" name="planner-target" value="${esc(p.id)}" ${p === firstOpen ? 'checked' : ''}>
                <span class="planner-add-text"><span>${esc(p.name)}</span><span class="text-xs muted">${(p.scenarioIds || []).length} scenarios${allIn(p) ? ' · already includes this' : ''}</span></span>
              </label>`).join('')}
          </div>
        </fieldset>
        ${mode === 'copy' ? `
        <label class="check-row option-card">
          <input type="checkbox" id="planner-duplicate">
          <span>Make independent copies
            <span class="form-help" style="display:block; font-weight:400;">Creates new scenarios, with their files, that can be edited separately. Otherwise the same scenario appears in both programmes and edits show in both.</span>
          </span>
        </label>` : ''}
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${mode === 'move' ? 'Move' : fromNone ? 'Add' : 'Copy'}</button>
        </div>
      </form>` : `
      <p class="empty-note">There are no other programmes yet.</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" onclick="components.closeModal()">Close</button></div>`}`;
    card.querySelector('.modal-intro').textContent = mode === 'move'
      ? `Choose where to move ${what}. ${sids.length === 1 ? 'It' : 'They'} will leave this programme.`
      : `Choose where to ${fromNone ? 'add' : 'copy'} ${what}.`;

    document.getElementById('planner-transfer-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const to = card.querySelector('input[name="planner-target"]:checked')?.value;
      if (!to) return;
      const duplicate = document.getElementById('planner-duplicate')?.checked;
      this.closeModal();
      if (duplicate) this.plannerDuplicate(sids, to);
      else this.plannerChange({ action: mode === 'move' ? 'move' : fromNone ? 'add' : 'copy', scenarioIds: sids, from: fromNone ? null : fromCol, to });
    });
    this.showModal();
  },

  // Independent copies (new scenarios, files included), optionally into a programme.
  async plannerDuplicate(sids, progId) {
    const made = [];
    for (const sid of sids) {
      try {
        made.push(await api.duplicateScenario(sid, progId));
      } catch (err) {
        app.showToast('Couldn’t duplicate the scenario: ' + err.message, 'error');
      }
    }
    if (!made.length) return;
    await this.refreshDashboard();
    const dest = progId ? this.allProgrammes.find(p => p.id === progId)?.name : null;
    const message = made.length === 1
      ? `Created “${made[0].title}”${dest ? ` in ${dest}` : ''}.`
      : `Created ${made.length} copies${dest ? ` in ${dest}` : ''}.`;
    app.showToast(message, 'success', 6000, made.length === 1
      ? { label: 'Open', onClick: () => this.viewScenarioDetail(made[0].id) }
      : null);
  },

  // --- 11b. SCENARIO FILES ---
  // State lives in this.files: { scenarioId, canEdit, list, selectedId,
  // urls (fileId -> blob URL), uploading, loading }. Blob URLs are cached per
  // scenario and released when another scenario is opened.

  FILE_TYPES: ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  FILE_EXTENSIONS: /\.(pdf|png|jpe?g|gif|webp)$/i,
  FILE_MAX_BYTES: 25 * 1024 * 1024,

  formatBytes(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  },

  formatFileDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  },

  fileKind(file) {
    return file.type === 'application/pdf' ? 'pdf' : 'image';
  },

  async loadScenarioFiles(scenarioId, canEdit) {
    const same = this.files?.scenarioId === scenarioId;
    if (!same) this.releaseFileUrls();
    this.files = {
      scenarioId,
      canEdit,
      list: same ? this.files.list : [],
      selectedId: same ? this.files.selectedId : null,
      urls: same ? this.files.urls : new Map(),
      uploading: 0,
      loading: true
    };
    this.renderFiles();
    try {
      const list = await api.getFiles(scenarioId);
      if (this.files.scenarioId !== scenarioId) return; // another scenario opened meanwhile
      this.files.list = list;
      if (!list.some(f => f.id === this.files.selectedId)) this.files.selectedId = list[0]?.id || null;
    } catch (err) {
      app.showToast('Failed to load files: ' + err.message, 'error');
    }
    this.files.loading = false;
    this.renderFiles();
  },

  releaseFileUrls() {
    this.files?.urls?.forEach(url => URL.revokeObjectURL(url));
  },

  async fileUrl(file) {
    const { urls, scenarioId } = this.files;
    if (urls.has(file.id)) return urls.get(file.id);
    const blob = await api.getFileBlob(scenarioId, file.id);
    const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: file.type }));
    urls.set(file.id, url);
    return url;
  },

  renderFiles(focusSelected = false) {
    const root = document.getElementById('files-root');
    if (!root || !this.files) return;
    const { list, selectedId, canEdit, loading, uploading } = this.files;

    const count = document.getElementById('detail-files-count');
    if (count) {
      count.textContent = list.length;
      count.hidden = list.length === 0;
    }

    const selected = list.find(f => f.id === selectedId) || null;
    const summary = loading && !list.length ? 'Loading…'
      : `${list.length} file${list.length === 1 ? '' : 's'}${canEdit ? ' · PDFs and images up to 25 MB' : ''}`;

    const head = `
      <header class="files-head">
        <div>
          <h2 class="files-title">Files</h2>
          <p class="files-sub">${summary}</p>
        </div>
        ${canEdit ? `
        <button type="button" class="btn btn-primary" data-files-choose>
          <i class="fa-solid fa-arrow-up-from-bracket" aria-hidden="true"></i> Upload
        </button>
        <input type="file" id="files-input" class="sr-only" tabindex="-1" aria-hidden="true" multiple
               accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,application/pdf,image/png,image/jpeg,image/gif,image/webp">` : ''}
      </header>`;

    const uploadingNote = uploading ? `
      <p class="files-uploading" role="status">
        <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Uploading ${uploading} file${uploading === 1 ? '' : 's'}…
      </p>` : '';

    const empty = `
      <div class="files-empty">
        <div class="files-empty-icon" aria-hidden="true"><i class="fa-regular fa-folder-open"></i></div>
        <h3>${loading ? 'Loading files…' : 'No files yet'}</h3>
        ${loading ? '' : `<p>${canEdit
          ? 'Drag PDFs or images here, or upload them from your computer.'
          : 'Files added by this scenario’s editors appear here.'}</p>`}
        ${canEdit && !loading ? '<button type="button" class="btn btn-secondary" data-files-choose>Choose files</button>' : ''}
      </div>`;

    const rows = list.map(f => {
      const kind = this.fileKind(f);
      return `
        <li>
          <button type="button" class="file-row" data-file-id="${esc(f.id)}" ${f.id === selectedId ? 'aria-current="true"' : ''}>
            <span class="file-thumb file-thumb-${kind}" aria-hidden="true">
              ${kind === 'image' ? `<i class="fa-regular fa-image"></i><img alt="" data-thumb-id="${esc(f.id)}">` : '<i class="fa-solid fa-file-pdf"></i>'}
            </span>
            <span class="file-row-text">
              <span class="file-name">${esc(f.name)}</span>
              <span class="file-meta">${kind === 'pdf' ? 'PDF' : 'Image'} · ${this.formatBytes(f.size)} · ${this.formatFileDate(f.uploadedAt)}</span>
            </span>
          </button>
        </li>`;
    }).join('');

    const viewer = selected ? `
      <section class="file-viewer" aria-labelledby="file-viewer-name">
        <div class="file-viewer-bar">
          <div class="file-viewer-title">
            <h3 class="file-name" id="file-viewer-name">${esc(selected.name)}</h3>
            <p class="file-meta">${this.formatBytes(selected.size)} · Uploaded ${this.formatFileDate(selected.uploadedAt)}${selected.uploadedBy ? ` by ${esc(selected.uploadedBy)}` : ''}</p>
          </div>
          <div class="file-viewer-tools">
            <a class="icon-btn" id="file-open" target="_blank" rel="noopener" aria-label="Open in a new tab" title="Open in a new tab" aria-disabled="true">
              <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
            </a>
            <a class="icon-btn" id="file-download" download="${esc(selected.name)}" aria-label="Download" title="Download" aria-disabled="true">
              <i class="fa-solid fa-download" aria-hidden="true"></i>
            </a>
          </div>
        </div>
        ${canEdit ? `
        <div class="file-actions" role="group" aria-label="File actions">
          <button type="button" class="btn btn-secondary btn-sm" data-file-action="rename"><i class="fa-solid fa-pen" aria-hidden="true"></i> Rename</button>
          <button type="button" class="btn btn-secondary btn-sm" data-file-action="copy"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy to…</button>
          <button type="button" class="btn btn-secondary btn-sm" data-file-action="move"><i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i> Move to…</button>
          <button type="button" class="btn btn-danger btn-sm" data-file-action="delete"><i class="fa-solid fa-trash" aria-hidden="true"></i> Delete</button>
        </div>` : ''}
        <div class="file-stage" id="file-stage">
          <i class="fa-solid fa-spinner fa-spin file-stage-wait" aria-hidden="true"></i>
        </div>
      </section>` : '';

    root.innerHTML = `
      <article class="panel files-panel">
        ${head}
        ${uploadingNote}
        ${list.length ? `
        <div class="files-layout">
          <ul class="file-list" aria-label="Files">${rows}</ul>
          ${viewer}
        </div>` : empty}
        ${canEdit ? '<div class="files-drop-hint" aria-hidden="true"><i class="fa-solid fa-arrow-up-from-bracket"></i> Drop to upload</div>' : ''}
      </article>`;

    this.bindFileEvents(root);

    // Image thumbnails and the preview load from cached blob URLs.
    list.filter(f => this.fileKind(f) === 'image').forEach(f => {
      this.fileUrl(f).then(url => {
        const img = root.querySelector(`img[data-thumb-id="${CSS.escape(f.id)}"]`);
        if (img) { img.src = url; img.closest('.file-thumb')?.classList.add('has-img'); }
      }).catch(() => { /* the icon stays */ });
    });
    if (selected) this.showFilePreview(selected);
    if (focusSelected) root.querySelector('.file-row[aria-current="true"]')?.focus();
  },

  bindFileEvents(root) {
    const input = root.querySelector('#files-input');
    root.querySelectorAll('[data-files-choose]').forEach(b => b.addEventListener('click', () => input?.click()));
    input?.addEventListener('change', () => {
      this.uploadFiles([...input.files]);
      input.value = '';
    });

    const rows = [...root.querySelectorAll('.file-row')];
    rows.forEach((row, i) => {
      row.addEventListener('click', () => this.selectFile(row.dataset.fileId));
      // Up/down move through the list, as in a Finder list.
      row.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) this.selectFile(next.dataset.fileId, true);
      });
    });

    root.querySelectorAll('[data-file-action]').forEach(b => b.addEventListener('click', () => {
      const file = this.files.list.find(f => f.id === this.files.selectedId);
      if (!file) return;
      const action = b.dataset.fileAction;
      if (action === 'rename') this.openRenameFileModal(file);
      else if (action === 'copy' || action === 'move') this.openTransferFileModal(file, action);
      else if (action === 'delete') this.deleteFile(file);
    }));

    // Drag and drop onto the panel. Bound once per panel: the root survives re-renders.
    if (!this.files.canEdit || root.dataset.dnd) return;
    root.dataset.dnd = '1';
    let depth = 0;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    root.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      root.classList.add('is-dragging');
    });
    root.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    root.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) root.classList.remove('is-dragging');
    });
    root.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      root.classList.remove('is-dragging');
      this.uploadFiles([...e.dataTransfer.files]);
    });
  },

  selectFile(fileId, focus = false) {
    if (!this.files || this.files.selectedId === fileId) return;
    this.files.selectedId = fileId;
    this.renderFiles(focus);
  },

  async showFilePreview(file) {
    const stage = document.getElementById('file-stage');
    if (!stage) return;
    try {
      const url = await this.fileUrl(file);
      if (this.files.selectedId !== file.id) return; // selection moved on
      const live = document.getElementById('file-stage');
      if (!live) return;
      if (this.fileKind(file) === 'image') {
        live.innerHTML = '<img class="file-stage-img" alt="">';
        const img = live.querySelector('img');
        img.alt = file.name;
        img.src = url;
      } else {
        live.innerHTML = '<iframe class="file-stage-pdf"></iframe>';
        const frame = live.querySelector('iframe');
        frame.title = `PDF preview: ${file.name}`;
        frame.src = url;
      }
      ['file-open', 'file-download'].forEach(id => {
        const a = document.getElementById(id);
        if (a) { a.href = url; a.removeAttribute('aria-disabled'); }
      });
    } catch (err) {
      const live = document.getElementById('file-stage');
      if (live) {
        live.innerHTML = '<p class="empty-note"></p>';
        live.firstElementChild.textContent = `Couldn’t load this file: ${err.message}`;
      }
    }
  },

  // Upload in sequence. Silent on success (the list shows the new files);
  // each refusal gets its own toast.
  async uploadFiles(files) {
    if (!this.files?.canEdit || !files.length) return;
    const scenarioId = this.files.scenarioId;
    const valid = [];
    files.forEach(f => {
      if (!this.FILE_TYPES.includes(f.type) && !this.FILE_EXTENSIONS.test(f.name)) {
        app.showToast(`${f.name} isn’t a PDF or image, so it wasn’t uploaded.`, 'error', 5000);
      } else if (f.size > this.FILE_MAX_BYTES) {
        app.showToast(`${f.name} is larger than 25 MB, so it wasn’t uploaded.`, 'error', 5000);
      } else {
        valid.push(f);
      }
    });
    if (!valid.length) return;

    this.files.uploading += valid.length;
    this.renderFiles();
    let last = null;
    for (const f of valid) {
      try {
        const saved = await api.uploadFile(scenarioId, f);
        if (this.files.scenarioId === scenarioId) this.files.list.push(saved);
        last = saved;
      } catch (err) {
        app.showToast(`Couldn’t upload ${f.name}: ${err.message}`, 'error', 5000);
      }
      if (this.files.scenarioId !== scenarioId) continue; // user moved on; uploads still finish
      this.files.uploading--;
      this.renderFiles();
    }
    if (last && this.files.scenarioId === scenarioId) {
      this.files.selectedId = last.id;
      this.renderFiles();
    }
  },

  openRenameFileModal(file) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : '';
    card.innerHTML = `
      ${this.modalHeader('Rename file')}
      <form id="file-rename-form">
        <div class="form-group">
          <label for="file-rename-input">Name</label>
          <input type="text" id="file-rename-input" required maxlength="120" value="${esc(file.name)}">
          ${ext ? `<p class="form-help">The ${esc(ext)} extension is kept so the file opens correctly.</p>` : ''}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save name</button>
        </div>
      </form>`;

    document.getElementById('file-rename-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('file-rename-input').value;
      try {
        const updated = await api.renameFile(this.files.scenarioId, file.id, name);
        const entry = this.files.list.find(f => f.id === file.id);
        if (entry) entry.name = updated.name;
        this.closeModal();
        this.renderFiles();
      } catch (err) {
        app.showToast('Couldn’t rename the file: ' + err.message, 'error');
      }
    });

    this.showModal('file-rename-input');
    // Select the name without its extension, ready to type over.
    setTimeout(() => {
      const input = document.getElementById('file-rename-input');
      input?.setSelectionRange(0, ext ? file.name.length - ext.length : file.name.length);
    }, 10);
  },

  openTransferFileModal(file, mode) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const here = this.files.scenarioId;
    const verb = mode === 'copy' ? 'Copy' : 'Move';
    const targets = this.allScenarios
      .filter(s => this.canEditScenario(s.id) && (mode === 'copy' || s.id !== here))
      .sort((a, b) => (b.id === here) - (a.id === here) || String(a.title).localeCompare(String(b.title)));
    const firstOther = targets.find(s => s.id !== here) || targets[0];

    const options = targets.map(s => `
      <label class="programme-scenario-option">
        <input type="radio" name="file-target" value="${esc(s.id)}" ${s === firstOther ? 'checked' : ''}>
        <span class="scenario-code">${esc(s.code)}</span>
        <span>${esc(s.title)}${s.id === here ? ' <span class="muted">(this scenario)</span>' : ''}</span>
      </label>`).join('');

    card.innerHTML = `
      ${this.modalHeader(`${verb} file`)}
      <p class="modal-intro"></p>
      ${targets.length ? `
      <form id="file-transfer-form">
        <fieldset class="form-group" style="border: 0;">
          <legend class="field-label">Destination scenario</legend>
          <div class="programme-scenarios-select">${options}</div>
        </fieldset>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${verb} file</button>
        </div>
      </form>` : `
      <p class="empty-note">There are no other scenarios you can edit.</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" onclick="components.closeModal()">Close</button>
      </div>`}`;
    card.querySelector('.modal-intro').textContent =
      `Choose where to ${mode} “${file.name}”.${mode === 'move' ? ' It will be removed from this scenario.' : ''}`;

    document.getElementById('file-transfer-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetId = card.querySelector('input[name="file-target"]:checked')?.value;
      if (!targetId) return;
      try {
        const result = await api.transferFile(here, file.id, targetId, mode);
        if (mode === 'move') this.removeFileFromList(file.id);
        else if (targetId === here) {
          this.files.list.push(result.file);
          this.files.selectedId = result.file.id;
        }
        this.closeModal();
        this.renderFiles();
        // The destination isn't on screen, so confirm where the file went.
        if (targetId !== here) {
          const dest = this.allScenarios.find(s => s.id === targetId);
          app.showToast(`${mode === 'copy' ? 'Copied' : 'Moved'} to “${dest ? dest.title : 'the scenario'}”.`, 'success');
        }
      } catch (err) {
        app.showToast(`Couldn’t ${mode} the file: ${err.message}`, 'error');
      }
    });

    this.showModal();
  },

  async deleteFile(file) {
    const ok = await app.confirm({
      title: 'Delete this file?',
      message: `“${file.name}” will be permanently deleted. This can’t be undone.`,
      confirmText: 'Delete file',
      danger: true
    });
    if (!ok) return;
    try {
      await api.deleteFile(this.files.scenarioId, file.id);
      this.removeFileFromList(file.id);
      this.renderFiles();
    } catch (err) {
      app.showToast('Couldn’t delete the file: ' + err.message, 'error');
    }
  },

  // Drop a file from the list and select its neighbour.
  removeFileFromList(fileId) {
    const list = this.files.list;
    const i = list.findIndex(f => f.id === fileId);
    if (i === -1) return;
    list.splice(i, 1);
    const url = this.files.urls.get(fileId);
    if (url) { URL.revokeObjectURL(url); this.files.urls.delete(fileId); }
    if (this.files.selectedId === fileId) this.files.selectedId = (list[i] || list[i - 1])?.id || null;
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
      // Hidden tab panels don't render, so this exports whichever view is open.
      filename:     `SimHub_Scenario_${scenarioId}${this.detailView === 'brief' ? '_brief' : ''}.pdf`,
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
