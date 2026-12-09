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

  // Ordered steps of the scenario editor: the seven editing sections
  // (simRules.SECTIONS), then Review.
  EDITOR_TABS: [...simRules.SECTIONS.map(s => s.id), 'tab-review'],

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

  REVIEW_SOON_DAYS: simRules.REVIEW_SOON_DAYS,

  reviewStatus(nextReviewDue) {
    return simRules.reviewStatus(nextReviewDue);
  },

  // Minutes as words a reader takes in at a glance: "45 min", "7.5 h".
  hoursText(minutes) {
    const m = Math.max(0, Math.round(minutes || 0));
    if (m < 60) return { value: String(m), unit: 'min' };
    const h = Math.round((m / 60) * 10) / 10;
    return { value: String(h).replace(/\.0$/, ''), unit: 'h' };
  },

  // Readiness and review sums for the hero, defined as Insights defines
  // them: ready for use over all scenarios; "in date" is a valid review date
  // that hasn't passed, over all scenarios.
  librarySums() {
    const today = simRules.todayIso();
    const total = this.allScenarios.length;
    const ready = this.allScenarios.filter(s => s.state === 'ready').length;
    const buckets = this.allScenarios.map(s => simRules.reviewBucket(s.nextReviewDue, today));
    const inDate = buckets.filter(b => b !== 'overdue' && b !== 'undated').length;
    const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
    return { today, total, ready, readyPct: pct(ready), inDate, inDatePct: pct(inDate) };
  },

  // The four figures along the home hero's foot. Counts are of unique
  // scenarios: a scenario shared by two programmes counts (and its run time
  // adds) once. The same readiness and review sums as Insights.
  renderDashboardStats() {
    const strip = document.getElementById('dashboard-stats');
    if (!strip) return;
    const sum = this.librarySums();
    const total = sum.total;
    const run = this.hoursText(this.minutesOf(this.allScenarios));
    const figure = (value, unit, label, title = '') => `
      <div class="hero-figure"${title ? ` title="${esc(title)}"` : ''}>
        <span class="hero-figure-value">${value}${unit ? `<span class="hero-figure-unit">${unit}</span>` : ''}</span>
        <span class="hero-figure-label">${label}</span>
      </div>`;
    strip.innerHTML = [
      figure(String(total), '', 'Scenarios in the library'),
      total ? figure(String(sum.readyPct), '%', `Ready for use (${sum.ready} of ${total})`)
        : figure('—', '', 'Ready for use'),
      total ? figure(String(sum.inDatePct), '%', 'Reviews in date', `${sum.inDate} of ${total} have a valid review date that hasn’t passed`)
        : figure('—', '', 'Reviews in date'),
      figure(run.value, run.unit === 'h' ? ' h' : ' min', 'Scenario run time', 'The scenario run times added up, each scenario counted once. Debrief and prebrief are not included.')
    ].join('');
  },

  // "Needs your attention": a row per kind of thing to look at, most urgent
  // first, each a link to the view that shows it. Rows with nothing in them
  // are left out; with none left, a calm "All clear".
  attentionItems() {
    const today = simRules.todayIso();
    const bucketOf = (s) => simRules.reviewBucket(s.nextReviewDue, today);
    const live = this.allScenarios.filter(s => s.status !== 'draft');
    const byDue = (a, b) => String(simRules.readDate(a.nextReviewDue).iso || '').localeCompare(String(simRules.readDate(b.nextReviewDue).iso || ''));
    const names = (list) => !list.length ? ''
      : list.length === 1 ? list[0].title
      : list.length === 2 ? `${list[0].title}, ${list[1].title}`
      : `${list[0].title}, ${list[1].title} and ${list.length - 2} more`;
    const overdue = live.filter(s => bucketOf(s) === 'overdue').sort(byDue);
    const due30 = live.filter(s => bucketOf(s) === 'due30').sort(byDue);
    const undated = live.filter(s => bucketOf(s) === 'undated');
    const drafts = this.allScenarios.filter(s => s.status === 'draft');
    const assigned = new Set(this.allProgrammes.flatMap(p => Array.isArray(p.scenarioIds) ? p.scenarioIds : []));
    const loose = live.filter(s => !assigned.has(s.id));
    const shortDate = (v) => { const d = simRules.readDate(v); return d.iso ? new Date(`${d.iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''; };
    const oldest = drafts.map(d => d.review?.createdAt || d.createdAt).filter(Boolean).sort()[0];
    const weeks = oldest ? Math.floor((Date.now() - new Date(oldest).getTime()) / (7 * 864e5)) : null;
    const started = weeks == null ? 'Waiting to be marked ready for use'
      : weeks < 1 ? 'Oldest started this week'
      : `Oldest started ${weeks} week${weeks === 1 ? '' : 's'} ago`;
    return [
      { key: 'overdue', n: overdue.length, label: overdue.length === 1 ? 'Review overdue' : 'Reviews overdue', tone: 'danger',
        sub: overdue.length === 1 ? `${overdue[0].title} · due ${shortDate(overdue[0].nextReviewDue)}` : names(overdue),
        click: 'components.openReviews', arg: 'overdue' },
      { key: 'due30', n: due30.length, label: 'Reviews due in 30 days', tone: 'warning', sub: names(due30), click: 'components.openReviews', arg: 'due30' },
      { key: 'undated', n: undated.length, label: 'No valid review date', tone: 'warning', sub: names(undated), click: 'components.openReviews', arg: 'undated' },
      { key: 'drafts', n: drafts.length, label: 'Drafts awaiting sign-off', sub: started, click: 'components.focusDrafts' },
      { key: 'loose', n: loose.length, label: 'Not in a programme', sub: 'Only reachable from the full library', click: 'app.openOrganiserUnassigned' }
    ].filter(r => r.n > 0);
  },

  renderAttention() {
    const box = document.getElementById('dashboard-attention');
    if (!box) return;
    const rows = this.allScenarios.length ? this.attentionItems() : [];
    const head = `
      <div class="attention-head">
        <h2 class="attention-title" id="attention-title">Needs your attention</h2>
        <button type="button" class="attention-link" data-click="components.openReviews">Open reviews <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
      </div>`;
    if (!rows.length) {
      box.innerHTML = `${head}
      <div class="attention-clear">
        <span class="attention-clear-icon" aria-hidden="true"><i class="fa-solid fa-circle-check"></i></span>
        <p><strong>All clear</strong><span>${this.allScenarios.length ? 'Every review is in date and every scenario is in a programme.' : 'Nothing to look at until the library has scenarios.'}</span></p>
      </div>`;
      return;
    }
    box.innerHTML = `${head}
      <ul class="attention-list">
        ${rows.map(r => `
        <li>
          <button type="button" class="attention-row attention-${r.key}${r.key === 'overdue' ? ' is-urgent' : ''}" data-click="${r.click}"${r.arg ? ` data-arg="${r.arg}"` : ''}>
            <span class="attention-n${r.tone ? ` tone-${r.tone}` : ''}">${r.n}</span>
            <span class="attention-text">
              <span class="attention-label">${esc(r.label)}</span>
              <span class="attention-sub">${esc(r.sub)}</span>
            </span>
            ${r.key === 'overdue' ? '<span class="badge badge-danger">Overdue</span>' : '<i class="fa-solid fa-chevron-right attention-go" aria-hidden="true"></i>'}
          </button>
        </li>`).join('')}
      </ul>`;
  },

  // From the attention panel: bring the Drafts section into view.
  focusDrafts() {
    const box = document.getElementById('dashboard-drafts');
    const title = document.getElementById('drafts-title');
    if (!box || box.hidden || !title) return;
    title.setAttribute('tabindex', '-1');
    title.focus({ preventScroll: true });
    box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  },

  // The hero's ECG trace: a P wave, QRS and T wave every 200 units across a
  // 1400 × 80 box. Decoration; drawn once on arrival.
  renderHeroTrace() {
    const path = document.getElementById('hero-trace-path');
    if (!path || path.getAttribute('d')) return;
    const y = 56;
    let d = `M0 ${y}`;
    for (let x = 0; x < 1400; x += 200) {
      d += ` L${x + 40} ${y} Q${x + 52} ${y - 10} ${x + 64} ${y} L${x + 80} ${y} L${x + 86} ${y + 6} L${x + 94} ${y - 44} L${x + 102} ${y + 14} L${x + 108} ${y} L${x + 130} ${y} Q${x + 148} ${y - 16} ${x + 166} ${y} L${x + 200} ${y}`;
    }
    path.setAttribute('d', d);
  },

  // --- 1. DASHBOARD: PROGRAMME CARDS ---

  // Scenarios belonging to a programme (from the cached lists).
  programmeScenarios(prog) {
    const ids = Array.isArray(prog?.scenarioIds) ? prog.scenarioIds : [];
    return this.allScenarios.filter(s => ids.includes(s.id));
  },

  // A list's readiness for a programme cover: not ready (draft or
  // incomplete) first, then review overdue, due soon, and the rest ready.
  readinessCounts(scenarios) {
    const r = { ready: 0, due: 0, overdue: 0, notReady: 0 };
    for (const s of scenarios) {
      if (s.status === 'draft' || s.state !== 'ready') { r.notReady++; continue; }
      const { state } = simRules.reviewStatus(s.nextReviewDue);
      if (state === 'overdue') r.overdue++;
      else if (state === 'soon') r.due++;
      else r.ready++;
    }
    return r;
  },

  minutesOf(scenarios) {
    return scenarios.reduce((sum, s) => sum + (parseInt(s.duration) || 0), 0);
  },

  // Same matching as the dashboard search: every word, any field, ignoring case.
  scenarioMatches(s, q) {
    return simRules.matchesAll([s.title, s.code, s.summary, s.targetLearners], q);
  },

  renderDashboard() {
    this.renderGreeting();
    this.renderHeroTrace();
    this.renderDashboardStats();
    this.renderAttention();
    this.renderRecent();
    this.renderDraftsPanel();
    this.renderProgrammeCards();
    this.bindDashboardTools();
  },

  // One-time wiring for the dashboard: the Admin's ⋯ library-tools menu, and
  // the search's keyboard flow (↓ moves into the results, Enter opens the
  // first scenario found).
  bindDashboardTools() {
    if (this._dashboardBound) return;
    this._dashboardBound = true;
    const more = document.getElementById('btn-library-tools');
    if (more) more.addEventListener('click', () => this.openLibraryToolsMenu(more));
    this.bindSearchKeys('programme-search', 'programmes-grid');
    this.bindSearchKeys('scenario-search', 'scenarios-list');
  },

  bindSearchKeys(inputId, listId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const firstResult = () => document.querySelector(`#${listId} [data-open-scenario], #${listId} .scenario-row, #${listId} .card-link`);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        const first = firstResult();
        if (first) { e.preventDefault(); first.focus(); }
      } else if (e.key === 'Enter' && input.value.trim()) {
        const first = firstResult();
        if (first) { e.preventDefault(); first.click(); }
      }
    });
  },

  openLibraryToolsMenu(anchor) {
    this.openMenu(anchor, [
      { icon: 'fa-trash-can', label: 'Recycle bin', onClick: () => app.navigate('recycle-bin') },
      'sep',
      { icon: 'fa-download', label: 'Export library', onClick: () => this.exportBackup() },
      { icon: 'fa-upload', label: 'Import backup', onClick: () => this.triggerImportBackup() }
    ]);
  },

  // --- Recently opened (this browser only) ---------------------------------
  RECENT_KEY: 'simhub.recentScenarios',

  recentIds() {
    try {
      const ids = JSON.parse(localStorage.getItem(this.RECENT_KEY) || '[]');
      return Array.isArray(ids) ? ids.filter(x => typeof x === 'string') : [];
    } catch { return []; }
  },

  rememberRecent(id) {
    const ids = [id, ...this.recentIds().filter(x => x !== id)].slice(0, 8);
    try { localStorage.setItem(this.RECENT_KEY, JSON.stringify(ids)); } catch { /* per-browser only */ }
  },

  // An icon for how a scenario is delivered, read from its modality text.
  // Decoration beside the words, never the only way the modality is shown.
  modalityIcon(modality) {
    const m = String(modality || '').toLowerCase();
    if (/infant|baby|neonat|newborn/.test(m)) return 'fa-baby';
    if (/part[- ]task|task trainer|skills? trainer/.test(m)) return 'fa-syringe';
    if (/actor|simulated patient|standardi[sz]ed patient|role[- ]?play/.test(m)) return 'fa-masks-theater';
    if (/virtual|\bvr\b|screen|online|remote/.test(m)) return 'fa-display';
    if (/table[- ]?top|discussion|workshop/.test(m)) return 'fa-people-group';
    if (/manikin|mannequin|fidelity|simman|anne/.test(m)) return 'fa-bed-pulse';
    return 'fa-file-medical';
  },

  // A scenario's status as a pill with a word: Draft, Incomplete, or its
  // review state (Review overdue, Due soon, Ready).
  // With { detail: true } (programme cards and rows) a due review says when,
  // and an incomplete scenario also shows its review state.
  statusPill(s, { detail = false } = {}) {
    if (s.status === 'draft' || s.state === 'draft') return '<span class="badge badge-draft">Draft</span>';
    const { state, days } = simRules.reviewStatus(s.nextReviewDue);
    const due = s.nextReviewDue ? ` title="Next review due ${esc(simRules.formatDate(s.nextReviewDue))}"` : '';
    const review = state === 'overdue' ? `<span class="badge badge-danger"${due}>Review overdue</span>`
      : state === 'soon' ? `<span class="badge badge-warning"${due}>${detail ? (days === 0 ? 'Due today' : `Due in ${days} day${days === 1 ? '' : 's'}`) : 'Due soon'}</span>`
      : state === 'invalid' ? '<span class="badge badge-warning">Date not valid</span>'
      : state === 'missing' ? '<span class="badge badge-neutral">No review date</span>'
      : `<span class="badge badge-success"${due}>Ready</span>`;
    if (s.state === 'incomplete') {
      const n = Array.isArray(s.missing) ? s.missing.length : 0;
      const pill = `<span class="badge badge-draft" title="${esc(n ? `Missing: ${s.missing.join(', ')}` : 'Governance details missing')}">Incomplete</span>`;
      return detail && state !== 'current' ? pill + review : pill;
    }
    return review;
  },

  // The category a scenario shows in its icon square: the programme on
  // screen, else the first programme it's in.
  scenarioCategory(s) {
    const prog = (this.activeProgrammeId && this.allProgrammes.find(p => p.id === this.activeProgrammeId && (p.scenarioIds || []).includes(s.id)))
      || this.allProgrammes.find(p => Array.isArray(p.scenarioIds) && p.scenarioIds.includes(s.id));
    return this.programmeCategory(prog);
  },

  // The scenarios row under the hero: "Jump back in" with up to four
  // scenarios opened recently in this browser, or, before anything has been
  // opened here (a first sign-in), "Latest in the library" with the four most
  // recently written. Hidden while a search is showing, and never lists a
  // scenario that's gone.
  renderRecent() {
    const box = document.getElementById('dashboard-recent');
    if (!box) return;
    const byId = new Map(this.allScenarios.map(s => [s.id, s]));
    let items = this.recentIds().map(id => byId.get(id)).filter(Boolean).slice(0, 4);
    const recent = items.length > 0;
    if (!recent) {
      items = this.allScenarios.filter(s => s.status !== 'draft')
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(a.title).localeCompare(String(b.title)))
        .slice(0, 4);
    }
    box.hidden = items.length === 0;
    if (!items.length) { box.innerHTML = ''; return; }
    const firstProgramme = (s) => this.allProgrammes.find(p => Array.isArray(p.scenarioIds) && p.scenarioIds.includes(s.id));
    box.innerHTML = `
      <section class="home-section" aria-labelledby="recent-title">
        <div class="home-section-head">
          <div>
            <h2 class="home-section-title" id="recent-title">${recent ? 'Jump back in' : 'Latest in the library'}</h2>
            <p class="home-section-sub">${recent ? 'Scenarios you opened recently on this device.' : 'The scenarios written most recently.'}</p>
          </div>
          <button type="button" class="btn btn-secondary" data-click="components.openProgramme">All scenarios <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
        </div>
        <ul class="scn-tiles">
          ${items.map((s, i) => {
            const cat = this.programmeCategory(firstProgramme(s));
            const sections = Array.isArray(s.sections) ? s.sections : [];
            const done = sections.filter(x => x === 'complete').length;
            const isDraft = s.status === 'draft';
            const pct = sections.length ? Math.round((done / sections.length) * 100) : 0;
            const foot = isDraft && sections.length ? `
              <span class="scn-tile-foot scn-tile-progress">
                <span class="scn-tile-row"><span>${done} of ${sections.length} sections</span><span class="mono">${pct}%</span></span>
                <span class="scn-tile-bar" aria-hidden="true"><span style="width: ${pct}%"></span></span>
              </span>` : `
              <span class="scn-tile-foot">
                <span class="scn-tile-row"><span class="scn-tile-modality">${esc(s.modality || 'Modality not stated')}</span><span class="mono" title="Scenario run time">${esc(String(parseInt(s.duration) || 0))} min</span></span>
              </span>`;
            return `
          <li style="--i: ${i}">
            <button type="button" class="scn-tile" data-recent-scenario="${esc(s.id)}">
              <span class="scn-tile-top">
                <span class="icon-square ${cat ? `cat-${esc(cat.color)}` : ''}" aria-hidden="true"><i class="fa-solid ${this.modalityIcon(s.modality)}"></i></span>
                ${this.statusPill(s)}
              </span>
              <span class="scn-tile-name">
                <span class="scn-tile-code">${esc(s.code)}</span>
                <span class="scn-tile-title">${esc(s.title)}</span>
              </span>
              ${foot}
            </button>
          </li>`;
          }).join('')}
        </ul>
      </section>`;
    box.querySelectorAll('[data-recent-scenario]').forEach(b => b.addEventListener('click', () => this.viewScenarioDetail(b.dataset.recentScenario)));
  },

  // "F1" for "Foundation Year 1 Induction", "U5" for "Undergraduate Medicine
  // Year 5", "PN" for "Paediatric Nursing": the first letter, then the first
  // digit in the name or the next word's first letter.
  programmeMonogram(name) {
    const words = String(name || '').trim().split(/[\s/–-]+/).filter(Boolean);
    if (!words.length) return '?';
    const first = words[0][0].toUpperCase();
    const digit = (String(name).match(/\d/) || [])[0];
    const second = digit || (words[1] ? words[1][0].toUpperCase() : '');
    return first + second;
  },

  openProgrammeMenu(anchor, id) {
    const p = this.allProgrammes.find(x => x.id === id);
    if (!p) return;
    this.openMenu(anchor, [
      { icon: 'fa-folder-open', label: 'Open programme', onClick: () => this.openProgramme(id) },
      { icon: 'fa-pen', label: 'Edit programme', onClick: () => this.openProgrammeModal(id) },
      'sep',
      { icon: 'fa-trash', label: 'Delete programme', danger: true, onClick: () => this.deleteProgramme(id) }
    ]);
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
            <h2 class="drafts-title" id="drafts-title">${drafts.length} draft${drafts.length === 1 ? '' : 's'}</h2>
            <p class="drafts-sub">Not yet in use, and hidden from Read-Only faculty. Open one to finish it in the editor, or to check its clinical content and mark it ready for use.</p>
          </div>
        </div>
        <ul class="drafts-list">
          ${drafts.map(d => {
            const r = d.review || {};
            // Saved from the editor, or created through an API key.
            const origin = r.createdVia === 'api' ? `API key ${r.apiKeyName ? `“${r.apiKeyName}”` : ''}`.trim() : 'Saved as a draft';
            const needed = Array.isArray(d.missing) && d.missing.length ? `${d.missing.length} detail${d.missing.length === 1 ? '' : 's'} needed for use` : 'Ready to mark ready';
            const meta = [origin, r.createdBy ? `by ${r.createdBy}` : '', r.createdAt ? this.formatFileDate(r.createdAt) : '', progName(r.intendedProgrammeId) ? `for ${progName(r.intendedProgrammeId)}` : '', needed]
              .filter(Boolean).join(' · ');
            return `
            <li>
              <button type="button" class="drafts-item" data-open-draft="${esc(d.id)}">
                <span class="scenario-code">${esc(d.code)}</span>
                <span class="drafts-item-text">
                  <span class="drafts-item-title">${esc(d.title)}</span>
                  <span class="drafts-item-meta">${esc(meta)}</span>
                </span>
                <span class="drafts-item-go">Open <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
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
    if (greeting) greeting.textContent = `Good ${part}${first ? `, ${first}` : ''}.`;
    if (date) date.textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    // One line on the library, in the reader's terms.
    const lede = document.getElementById('dash-lede');
    if (lede) {
      const n = this.allScenarios.length, p = this.allProgrammes.length;
      const count = (k, word) => `<strong>${k} ${word}${k === 1 ? '' : 's'}</strong>`;
      const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
      const k = n ? this.attentionItems().length : 0;
      const look = k ? `${words[k] || k} thing${k === 1 ? ' needs' : 's need'} a look.` : 'Nothing needs a look right now.';
      lede.innerHTML = n || p
        ? `Your library holds ${count(n, 'scenario')} across ${count(p, 'programme')}. ${look}`
        : api.isAdmin() ? 'Your library is empty. Start with a scenario or a programme.'
        : 'Nothing is in the library yet. Scenarios appear here as your faculty add them.';
    }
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
    if (app.currentView === 'reviews') this.renderReviews();
  },

  // "15 min run · 60 min session" for one scenario, or summed for a list
  // (each scenario once).
  timingText(scenarios) {
    const list = Array.isArray(scenarios) ? scenarios : [scenarios];
    const run = this.minutesOf(list);
    const session = list.reduce((sum, s) => sum + (parseInt(s.sessionTime) || 0), 0);
    return session ? `${run} min run · ${session} min session${list.length > 1 ? 's' : ''}` : `${run} min run`;
  },

  // Escaped text with the search terms wrapped in <mark>.
  highlight(text, q) {
    return simRules.highlightRuns(text, q).map(r => r.match ? `<mark>${esc(r.text)}</mark>` : esc(r.text)).join('');
  },

  renderProgrammeCards() {
    const grid = document.getElementById('programmes-grid');
    if (!grid) return;
    this.renderCategoryTabs();
    const active = this.activeCategory;
    const categoryOf = (p) => this.programmeCategory(p)?.id || 'none';
    const activeCat = (this.allCategories || []).find(c => c.id === active);
    const scopeName = active === 'all' ? null : active === 'none' ? 'Uncategorised' : (activeCat?.name || 'this category');

    const rawQ = (document.getElementById('programme-search')?.value || '').trim();
    this.syncSearchClear('programme-search');
    if (app.currentView === 'dashboard') app.syncUrl('dashboard');

    const isAdmin = api.isAdmin();
    let order = 0;
    // A programme card: a 112px dotted cover in the category's tint, a white
    // monogram tile overlapping the body, the category pill; then the name,
    // description, the readiness bar with its words, and the totals.
    const cardFor = (p, q = '') => {
      const scenarios = this.programmeScenarios(p);
      const category = this.programmeCategory(p);
      const i = Math.min(order++, 8);
      const r = this.readinessCounts(scenarios);
      const run = this.hoursText(this.minutesOf(scenarios));
      const segs = [['ready', r.ready], ['due', r.due], ['overdue', r.overdue], ['draft', r.notReady]].filter(([, n]) => n > 0);
      const words = !scenarios.length ? 'No scenarios yet'
        : r.ready === scenarios.length ? `All ${scenarios.length} ready for use`
        : [[r.ready, 'ready'], [r.due, 'due soon'], [r.overdue, 'overdue'], [r.notReady, 'not ready']].filter(([n]) => n).map(([n, w]) => `<span>${n} ${w}</span>`).join('');
      return `
        <article class="panel programme-card ${category ? `has-category cat-${esc(category.color)}` : ''} ${isAdmin ? 'has-menu' : ''}" style="--i: ${i}">
          <div class="programme-cover">
            <span class="programme-monogram" aria-hidden="true">${esc(this.programmeMonogram(p.name))}</span>
            ${category ? `<span class="programme-cat">${esc(category.name)}</span>` : ''}
          </div>
          ${isAdmin ? `
          <button type="button" class="icon-btn programme-card-menu" data-prog-menu="${esc(p.id)}" aria-label="Actions for ${esc(p.name)}" aria-haspopup="menu" aria-expanded="false" title="Open, edit or delete">
            <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
          </button>` : ''}
          <div class="programme-card-body">
            <div class="programme-card-head">
              <h3><button class="card-link" data-click="components.openProgramme" data-arg="${esc(p.id)}">${q ? this.highlight(p.name, q) : esc(p.name)}</button></h3>
              <p class="programme-card-desc">${p.description ? (q ? this.highlight(p.description, q) : esc(p.description)) : 'No description yet.'}</p>
            </div>
            <div class="programme-readiness">
              ${segs.length ? `<span class="meter" aria-hidden="true">${segs.map(([k, n]) => `<span class="meter-${k}" style="flex: ${n}"></span>`).join('')}</span>` : ''}
              <p class="programme-readiness-words">${words}</p>
            </div>
            <p class="programme-facts" title="Scenario run times added up, each scenario counted once">
              <span>${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'}</span>
              ${scenarios.length ? `<span class="mono">${run.value} ${run.unit} run</span>` : ''}
            </p>
          </div>
        </article>
      `;
    };
    const bindMenus = () => grid.querySelectorAll('[data-prog-menu]').forEach(b => b.addEventListener('click', () => this.openProgrammeMenu(b, b.dataset.progMenu)));

    const countEl = document.getElementById('programme-results-count');

    // --- Searching: one library-wide list of scenarios (each once, with the
    // programmes it's in), then programmes whose own name or description
    // match. The category tab only narrows the programmes, and says so.
    if (rawQ) {
      const { scenarios: hits, programmes: progHits } = simRules.searchLibrary(rawQ, this.allScenarios, this.allProgrammes);
      const progInScope = progHits.filter(p => active === 'all' || categoryOf(p) === active);
      const hidden = progHits.length - progInScope.length;
      if (countEl) countEl.textContent = `${hits.length} scenario${hits.length === 1 ? '' : 's'} · ${progInScope.length} programme${progInScope.length === 1 ? '' : 's'} match “${rawQ}”`;
      grid.classList.add('is-searching');
      // Results sit straight under the search: the figures, the scenarios
      // row, drafts and Explore step aside while a search is showing.
      document.getElementById('view-dashboard')?.classList.add('is-searching');
      const recent = document.getElementById('dashboard-recent');
      if (recent) recent.hidden = true;

      const hitRow = ({ scenario: s, programmes }) => `
        <li>
          <button type="button" class="search-hit" data-open-scenario="${esc(s.id)}">
            <span class="scenario-code">${this.highlight(s.code, rawQ)}</span>
            <span class="search-hit-main">
              <span class="search-hit-title">${this.highlight(s.title, rawQ)}</span>
              <span class="search-hit-meta">
                ${programmes.length
                  ? `<i class="fa-solid fa-graduation-cap" aria-hidden="true"></i> ${programmes.map(p => esc(p.name)).join(' · ')}`
                  : '<i class="fa-solid fa-layer-group" aria-hidden="true"></i> Not in a programme'}
                <span aria-hidden="true">·</span> ${esc(this.timingText(s))}
              </span>
            </span>
            ${this.statusPill(s, { detail: true })}
            <span class="search-hit-go" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>
          </button>
        </li>`;

      const searched = 'Searched scenario codes, titles, summaries and target learners across the whole library, and programme names and descriptions.';
      grid.innerHTML = `
        <section class="search-results" aria-labelledby="search-scenarios-head">
          <h3 class="search-results-head" id="search-scenarios-head">
            Scenarios <span class="programme-group-count">${hits.length}</span>
            <span class="search-scope">Whole library, including scenarios not in a programme</span>
          </h3>
          ${hits.length ? `
          <ul class="search-hit-list">${hits.slice(0, 50).map(hitRow).join('')}</ul>
          <button type="button" class="link-btn search-all-link" id="btn-search-in-all">See ${hits.length === 1 ? 'it' : `all ${hits.length}`} as cards in All scenarios <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`
          : `<p class="search-none">No scenarios match “${esc(rawQ)}”.</p>`}
        </section>
        <section class="search-results" aria-labelledby="search-programmes-head">
          <h3 class="search-results-head" id="search-programmes-head">
            Programmes <span class="programme-group-count">${progInScope.length}</span>
            <span class="search-scope">${scopeName ? `In ${esc(scopeName)} only` : 'All categories'}</span>
            ${scopeName ? '<button type="button" class="link-btn" id="btn-search-all-categories">Search all categories</button>' : ''}
          </h3>
          ${progInScope.length ? '' : `<p class="search-none">No programme names or descriptions match${hidden ? ` in ${esc(scopeName)} (${hidden} in other categories)` : ''}.</p>`}
        </section>
        ${progInScope.map(p => cardFor(p, rawQ)).join('')}
        ${!hits.length && !progHits.length ? `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h3>Nothing matches “${esc(rawQ)}”</h3>
          <p>${searched}</p>
          <button type="button" class="btn btn-secondary" data-click="components.clearSearch" data-arg="programme-search"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Clear search</button>
        </div>` : `<p class="search-note">${searched}</p>`}`;

      grid.querySelectorAll('[data-open-scenario]').forEach(b => b.addEventListener('click', () => this.viewScenarioDetail(b.dataset.openScenario)));
      bindMenus();
      document.getElementById('btn-search-in-all')?.addEventListener('click', () => this.openProgramme(null, { q: rawQ }));
      document.getElementById('btn-search-all-categories')?.addEventListener('click', () => {
        this.activeCategory = 'all';
        this.renderProgrammeCards();
      });
      return;
    }

    // --- Browsing
    grid.classList.remove('is-searching');
    document.getElementById('view-dashboard')?.classList.remove('is-searching');
    this.renderRecent();
    const programmes = this.allProgrammes.filter(p => active === 'all' || categoryOf(p) === active)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (countEl) countEl.textContent = '';
    const sub = document.getElementById('programmes-sub');
    if (sub) {
      const n = this.allProgrammes.length;
      const cats = (this.allCategories || []).filter(c => this.allProgrammes.some(p => p.categoryId === c.id)).length;
      sub.textContent = !n ? 'Teaching tracks that group scenarios.'
        : `${n} programme${n === 1 ? '' : 's'}${cats > 1 ? `, grouped by category` : ''}. Choose one to see its scenarios.`;
    }

    // "All" groups programmes under their categories (in category order)
    // when there's more than one group; a category tab shows just its programmes.
    let cards;
    const categories = this.allCategories || [];
    const groups = active === 'all' && categories.length
      ? [...categories, { id: 'none', name: 'Uncategorised' }]
        .map(g => ({ g, items: programmes.filter(p => categoryOf(p) === g.id) }))
        .filter(x => x.items.length)
      : [];
    if (groups.length > 1) {
      cards = groups.map(({ g, items }) => `
        <h3 class="programme-group-head ${g.color ? `cat-${esc(g.color)}` : ''}">
          ${g.color ? '<span class="cat-dot" aria-hidden="true"></span>' : ''}${esc(g.name)}
          <span class="programme-group-count">${items.length}</span>
        </h3>
        ${items.map(p => cardFor(p)).join('')}`).join('');
    } else {
      cards = programmes.map(p => cardFor(p)).join('');
    }

    // Scenarios outside every programme stay reachable through this card.
    const assigned = new Set(this.allProgrammes.flatMap(p => Array.isArray(p.scenarioIds) ? p.scenarioIds : []));
    const unassigned = this.allScenarios.filter(s => !assigned.has(s.id)).length;
    const total = this.allScenarios.length;
    const allCard = `
        <article class="panel programme-card programme-card-all" style="--i: ${Math.min(order, 8)}">
          <span class="library-icon" aria-hidden="true"><i class="fa-solid fa-layer-group"></i></span>
          <div class="library-text">
            <h3><button class="card-link" data-click="components.openProgramme">All scenarios</button></h3>
            <p>${total ? `Every scenario in the library, ${total} in all${unassigned ? `, including ${unassigned} not yet in a programme` : ''}.` : 'Every scenario in the library.'}</p>
          </div>
          <span class="library-go" aria-hidden="true">Browse <i class="fa-solid fa-arrow-right"></i></span>
        </article>`;

    let lead = '';
    if (active !== 'all' && programmes.length === 0) {
      lead = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-folder-open"></i></div>
          <h3>No programmes in ${esc(activeCat ? activeCat.name : 'this category')} yet</h3>
          <p>${api.isAdmin() ? 'Choose this category when you create or edit a programme.' : 'Programmes an administrator adds to this category appear here.'}</p>
          ${api.isAdmin() ? '<button class="btn btn-primary" data-click="components.openProgrammeModal"><i class="fa-solid fa-folder-plus" aria-hidden="true"></i> New programme</button>' : ''}
        </div>`;
    } else if (this.allProgrammes.length === 0) {
      lead = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-graduation-cap"></i></div>
          <h3>No programmes yet</h3>
          <p>${api.isAdmin() ? 'Group scenarios into a teaching track to see it here.' : 'An administrator can group scenarios into programmes.'}</p>
          ${api.isAdmin() ? '<button class="btn btn-primary" data-click="components.openProgrammeModal"><i class="fa-solid fa-folder-plus" aria-hidden="true"></i> New programme</button>' : ''}
        </div>`;
    }

    grid.innerHTML = lead + cards + (active === 'all' ? allCard : '');
    bindMenus();
  },

  // Search boxes get a clear (×) button while they hold text.
  syncSearchClear(inputId) {
    const input = document.getElementById(inputId);
    const btn = input?.parentElement.querySelector('.search-clear');
    if (btn) btn.hidden = !input.value;
  },

  clearSearch(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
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
    // Only categories with programmes in them become tabs; the rest are
    // still listed under Manage categories and in the programme form.
    const tabs = categories.length ? [
      { id: 'all', name: 'All', count: this.allProgrammes.length },
      ...categories.map(c => ({ ...c, count: countIn(c.id) })).filter(c => c.count > 0),
      ...(uncategorised ? [{ id: 'none', name: 'Uncategorised', count: uncategorised }] : [])
    ] : [];
    if (this.activeCategory !== 'all' && !tabs.some(t => t.id === this.activeCategory)) this.activeCategory = 'all';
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
        <button type="button" class="btn btn-primary" data-click="components.closeModal">Done</button>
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
  // Open a programme's list (null: all scenarios), optionally pre-filtered.
  openProgramme(id, { q = '' } = {}) {
    const prog = id ? this.allProgrammes.find(p => p.id === id) : null;
    this.activeProgrammeId = prog ? id : null;
    const search = document.getElementById('scenario-search');
    if (search) search.value = q;
    app.navigate('programme');
  },

  // From a programme's search: run the same search across every programme.
  searchWholeLibrary() {
    this.openProgramme(null, { q: document.getElementById('scenario-search')?.value || '' });
  },

  // Import a LLEAP theme into the programme on screen.
  openLleapImportHere() {
    this.openLleapImport(this.activeProgrammeId);
  },

  toggleRealCaseNotes(on) {
    const wrapper = document.getElementById('real-case-notes-wrapper');
    if (wrapper) wrapper.hidden = !on;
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
    const importBtn = document.getElementById('btn-import-lleap');
    if (importBtn) importBtn.style.display = api.canCreateScenarios() ? '' : 'none';
    const irisBtn = document.getElementById('btn-import-iris');
    if (irisBtn) {
      irisBtn.style.display = api.isAdmin() ? '' : 'none';
      irisBtn.onclick = () => irisImport.open(prog ? prog.id : null);
    }
    const exportBtn = document.getElementById('btn-export-lleap');
    if (exportBtn) exportBtn.disabled = scenarios.length === 0;
    // The Organiser left the top bar; the Library (all scenarios) leads to it.
    const organiserBtn = document.getElementById('btn-open-organiser');
    if (organiserBtn) organiserBtn.hidden = !!prog;

    const facts = document.getElementById('catalog-facts');
    if (facts) {
      // Figures in mono: "4 scenarios · 70 min run · 240 min sessions".
      facts.innerHTML = scenarios.length
        ? `<span class="fig">${scenarios.length}</span> scenario${scenarios.length === 1 ? '' : 's'} · ${esc(this.timingText(scenarios)).replace(/\d+/g, n => `<span class="fig">${n}</span>`)}`
        : 'No scenarios yet';
    }
    this.bindScenarioLayoutSwitch();
    this.renderScenariosList(scenarios);
  },

  // Cards or a dense list, remembered per browser.
  get scenarioLayout() {
    try { return localStorage.getItem('simhub.scenarioLayout') === 'list' ? 'list' : 'cards'; } catch { return 'cards'; }
  },
  set scenarioLayout(layout) {
    try { localStorage.setItem('simhub.scenarioLayout', layout); } catch { /* per-browser only */ }
  },

  bindScenarioLayoutSwitch() {
    const box = document.getElementById('scenario-layout-switch');
    if (!box || box.dataset.bound) return;
    box.dataset.bound = '1';
    const buttons = [...box.querySelectorAll('[data-layout]')];
    const choose = (btn, focus = false) => {
      this.scenarioLayout = btn.dataset.layout;
      this.renderScenariosList();
      if (focus) btn.focus();
    };
    buttons.forEach((btn, i) => {
      btn.addEventListener('click', () => choose(btn));
      btn.addEventListener('keydown', (e) => {
        const next = e.key === 'ArrowRight' ? buttons[(i + 1) % buttons.length]
          : e.key === 'ArrowLeft' ? buttons[(i - 1 + buttons.length) % buttons.length] : null;
        if (!next) return;
        e.preventDefault();
        choose(next, true);
      });
    });
  },

  syncScenarioLayoutSwitch(layout) {
    document.querySelectorAll('#scenario-layout-switch [data-layout]').forEach(btn => {
      const on = btn.dataset.layout === layout;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
  },

  // Sort keys for a programme's list. "Review due first": overdue, due soon,
  // invalid and missing dates, then current, each by date.
  sortScenarios(list, key) {
    const title = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
    const rank = { overdue: 0, soon: 1, invalid: 2, missing: 3, current: 4 };
    const due = (s) => simRules.readDate(s.nextReviewDue).iso || '9999';
    const run = (s) => parseInt(s.duration) || 0;
    const by = {
      title,
      code: (a, b) => String(a.code || '').localeCompare(String(b.code || ''), undefined, { numeric: true, sensitivity: 'base' }) || title(a, b),
      review: (a, b) => (rank[simRules.reviewStatus(a.nextReviewDue).state] - rank[simRules.reviewStatus(b.nextReviewDue).state])
        || due(a).localeCompare(due(b)) || title(a, b),
      run: (a, b) => run(b) - run(a) || title(a, b)
    };
    return [...list].sort(by[key] || title);
  },

  renderScenariosList(source = null) {
    const container = document.getElementById('scenarios-list');
    if (!container) return;

    if (!source) {
      const prog = this.activeProgrammeId ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
      source = prog ? this.programmeScenarios(prog) : this.allScenarios;
    }

    const searchQuery = (document.getElementById('scenario-search')?.value || '').trim();
    const sortKey = document.getElementById('scenario-sort')?.value || 'title';
    const layout = this.scenarioLayout;
    this.syncScenarioLayoutSwitch(layout);
    const filtered = this.sortScenarios(searchQuery ? source.filter(s => this.scenarioMatches(s, searchQuery)) : source, sortKey);
    this.syncSearchClear('scenario-search');
    container.classList.toggle('is-list', layout === 'list');
    container.classList.toggle('is-searching', !!searchQuery);
    if (app.currentView === 'programme') app.syncUrl('programme');

    const countEl = document.getElementById('scenario-results-count');
    if (countEl) {
      countEl.textContent = searchQuery
        ? `${filtered.length} of ${source.length} scenario${source.length === 1 ? '' : 's'} match`
        : `${source.length} scenario${source.length === 1 ? '' : 's'}`;
    }

    if (filtered.length === 0) {
      const emptyCta = api.canCreateScenarios() && !searchQuery
        ? `<button class="btn btn-primary" data-click="app.navigate" data-arg="scenario-form-new"><i class="fa-solid fa-plus" aria-hidden="true"></i> New scenario</button>`
        : '';
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid ${searchQuery ? 'fa-magnifying-glass' : 'fa-file-medical'}"></i></div>
          <h3>${searchQuery ? `No scenarios here match “${esc(searchQuery)}”` : 'No scenarios here yet'}</h3>
          <p>${searchQuery
            ? `Searched the codes, titles, summaries and target learners of ${this.activeProgrammeId ? 'the scenarios in this programme' : 'every scenario in the library'}.`
            : (this.activeProgrammeId ? 'Assign scenarios to this programme to see them here.' : 'Scenarios you create will appear here.')}</p>
          ${searchQuery ? `<button type="button" class="btn btn-secondary" data-click="components.clearSearch" data-arg="scenario-search"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Clear search</button>` : ''}
          ${searchQuery && this.activeProgrammeId ? `<button type="button" class="btn btn-ghost" data-click="components.searchWholeLibrary">Search the whole library</button>` : ''}
          ${emptyCta}
        </div>
      `;
      return;
    }

    const chips = (s) => this.statusPill(s, { detail: true });
    const mark = (text) => searchQuery ? this.highlight(text, searchQuery) : esc(text);
    const iconSquare = (s) => { const cat = this.scenarioCategory(s); return `<span class="icon-square ${cat ? `cat-${esc(cat.color)}` : ''}" aria-hidden="true"><i class="fa-solid ${this.modalityIcon(s.modality)}"></i></span>`; };

    if (layout === 'list') {
      container.innerHTML = `
        <ul class="scenario-rows">
          ${filtered.map((s, i) => `
          <li style="--i: ${Math.min(i, 8)}">
            <button type="button" class="scenario-row" data-click="components.viewScenarioDetail" data-arg="${esc(s.id)}">
              <span class="scenario-row-code">${mark(s.code)}</span>
              <span class="scenario-row-main">
                <span class="scenario-row-title">${searchQuery ? this.highlight(s.title, searchQuery) : esc(s.title)}</span>
                <span class="scenario-row-sub">${esc(s.targetLearners) || 'Learners not specified'}${s.modality ? ` <span aria-hidden="true">·</span> ${esc(s.modality)}` : ''}</span>
              </span>
              <span class="scenario-row-time" title="Scenario run time, and the whole session including debrief and prebrief">${esc(this.timingText(s))}</span>
              <span class="scenario-row-state">${chips(s)}</span>
              <span class="scenario-row-go" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>
            </button>
          </li>`).join('')}
        </ul>`;
      return;
    }

    container.innerHTML = filtered.map((s, i) => `
      <article class="panel scenario-card" style="--i: ${Math.min(i, 8)}">
        <div class="scenario-card-top">
          ${iconSquare(s)}
          <span class="scenario-chips">${chips(s)}</span>
        </div>
        <div class="scenario-card-name">
          <span class="scn-tile-code">${mark(s.code)}</span>
          <h3><button class="card-link" data-click="components.viewScenarioDetail" data-arg="${esc(s.id)}">${mark(s.title)}</button></h3>
        </div>
        <p class="scenario-summary-text">${s.summary ? mark(s.summary) : 'No summary provided.'}</p>
        <div class="scenario-card-foot">
          <span class="scenario-learners" title="${esc(s.targetLearners) || ''}">
            <i class="fa-solid fa-users" aria-hidden="true"></i> <span>${esc(s.targetLearners) || 'Learners not specified'}</span>
          </span>
          <span class="scn-tile-row">
            <span class="scn-tile-modality" title="${esc(s.modality)}">${esc(s.modality) || 'Modality not stated'}</span>
            <span class="scenario-timing" title="Scenario run time, and the whole session including debrief and prebrief">${esc(this.timingText(s))}</span>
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
    app.navigate(['programme', 'planner', 'reviews'].includes(this.detailReturnView) ? this.detailReturnView : 'dashboard');
  },

  async deleteProgramme(id) {
    const prog = this.allProgrammes.find(p => p.id === id);
    const n = (prog?.scenarioIds || []).length;
    const loose = (prog?.scenarioIds || []).filter(sid => this.membershipCount(sid) === 1).length;
    const ok = await app.confirm({
      title: prog ? `Delete “${prog.name}”?` : 'Delete this programme?',
      message: !n ? 'The programme is empty. Deleting it can’t be undone.'
        : `Its ${n} scenario${n === 1 ? '' : 's'} won’t be deleted; they stay in the library.${loose ? ` ${loose === n && n > 1 ? 'All of them' : loose === 1 && n === 1 ? 'It' : loose} will then be in no programme.` : ''} Deleting the programme can’t be undone.`,
      confirmText: 'Delete programme',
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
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
        <button type="button" class="icon-btn" data-click="components.closeModal" aria-label="Close">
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
    this.openModalShell();
    modal.style.display = 'flex';
    const target = (focusId && document.getElementById(focusId))
      || card.querySelector('input:not([type=hidden]):not(:disabled), select, textarea, button');
    setTimeout(() => target?.focus(), 0);
  },

  closeModal() {
    const modal = document.getElementById('modal-container');
    modal.style.display = 'none';
    delete modal.dataset.locked;
    document.getElementById('modal-card')?.classList.remove('is-wide');
    this.closeModalShell();
  },

  // --- Dialog focus ---
  // While a dialog is open the page behind it is inert and Tab / Shift+Tab
  // cycle inside it. Closing it returns focus to the control that opened it;
  // if that control was redrawn, to its replacement; otherwise to the page
  // heading. Used by showModal/closeModal and app.confirm. A dialog that
  // replaces another (history → record a review) keeps the first opener.

  focusableIn(root) {
    return [...root.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')]
      .filter(el => !el.disabled && el.tabIndex >= 0 && el.type !== 'hidden' && el.getClientRects().length > 0);
  },

  // A selector that finds a control again after its list is redrawn.
  focusKey(el) {
    if (!el || el === document.body || !el.getAttribute) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') && attr.value) return `[${attr.name}="${CSS.escape(attr.value)}"]`;
    }
    return null;
  },

  openModalShell(returnFocus = document.activeElement) {
    if (this._modalShell) return;
    const shell = document.getElementById('app-shell');
    const card = document.getElementById('modal-card');
    if (card && !card.hasAttribute('tabindex')) card.tabIndex = -1;
    const onKey = (e) => {
      if (e.key !== 'Tab' || !card) return;
      const items = this.focusableIn(card);
      if (!items.length) { e.preventDefault(); card.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      const inside = card.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first || document.activeElement === card)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!inside || document.activeElement === last)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    this._modalShell = { returnFocus, key: this.focusKey(returnFocus), onKey, shellWasInert: !!shell?.inert };
    if (shell) shell.inert = true;
  },

  closeModalShell() {
    const state = this._modalShell;
    if (!state) return;
    this._modalShell = null;
    document.removeEventListener('keydown', state.onKey, true);
    const shell = document.getElementById('app-shell');
    if (shell) shell.inert = state.shellWasInert;
    this.restoreFocus(state.returnFocus, state.key);
  },

  // Tables that scroll sideways (on narrow screens) can be scrolled from
  // the keyboard only if they can take focus (WCAG 2.1.1). One that
  // overflows becomes a focusable region named after its heading; one that
  // fits stays out of the tab order. Re-checked whenever it changes size.
  watchScrollRegions() {
    const SEL = '.table-scroll, .mk-table-wrap';
    const label = (w) => {
      for (let el = w.previousElementSibling; el; el = el.previousElementSibling) {
        if (/^H[2-5]$/.test(el.tagName)) return el.textContent.trim();
      }
      const own = w.closest('section, .card-inset')?.querySelector('h2, h3, h4');
      return own ? own.textContent.trim() : '';
    };
    const mark = (w) => {
      const over = w.scrollWidth > w.clientWidth + 1;
      if (over && w.dataset.scrollRegion !== '1') {
        w.dataset.scrollRegion = '1';
        w.tabIndex = 0;
        w.setAttribute('role', 'region');
        const name = label(w);
        w.setAttribute('aria-label', name ? `${name} (scrolls sideways)` : 'Table (scrolls sideways)');
      } else if (!over && w.dataset.scrollRegion === '1') {
        delete w.dataset.scrollRegion;
        ['tabindex', 'role', 'aria-label'].forEach(a => w.removeAttribute(a));
      }
    };
    const resize = new ResizeObserver(entries => entries.forEach(e => mark(e.target)));
    const scan = () => document.querySelectorAll(SEL).forEach(w => {
      if (w._watched) return;
      w._watched = true;
      resize.observe(w);
    });
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    scan();
  },

  // Focus `el`, or whatever now matches `key`, or the open page's heading.
  restoreFocus(el, key) {
    const usable = (x) => x && x.isConnected && x !== document.body && !x.closest('[inert], [hidden]') && x.getClientRects().length > 0;
    let target = usable(el) ? el : null;
    if (!target && key) target = [...document.querySelectorAll(key)].find(usable) || null;
    if (!target) {
      target = document.querySelector('main > .view-section.active h1');
      if (target && !target.hasAttribute('tabindex')) target.tabIndex = -1;
    }
    target?.focus({ preventScroll: !usable(el) });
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
    if (this.allProgrammes.some(p =>
      mine.includes(p.id) && Array.isArray(p.scenarioIds) && p.scenarioIds.includes(scenarioId))) return true;
    // Drafts wait outside their programme; Editors of that programme can edit them.
    const s = this.allScenarios.find(x => x.id === scenarioId);
    return s?.status === 'draft' && mine.includes(s.review?.intendedProgrammeId);
  },

  async viewScenarioDetail(id, { view = null } = {}) {
    try {
      // Display-only view: escape the entire scenario so any user-authored
      // field is safe to interpolate into markup below. The edit form fetches
      // its own raw copy separately, so this does not affect saving.
      let raw;
      try {
        raw = await api.getScenario(id);
      } catch (err) {
        if (err.status === 404 || err.status === 403) {
          app.showNotFound('That scenario doesn’t exist any more, or you don’t have access to it. It may have been deleted (Admins can restore it from the recycle bin).');
          return;
        }
        throw err;
      }
      this.currentScenarioId = id;
      this.rememberRecent(id);
      const scenario = deepEscape(raw);
      const container = document.getElementById('scenario-detail-content');
      if (!container) return;

      // Return to the list or organiser the scenario was opened from, if any.
      this.detailReturnView = ['programme', 'planner', 'reviews'].includes(app.currentView) ? app.currentView
        : app.currentView === 'scenario-detail' ? this.detailReturnView : 'dashboard';
      const backProg = this.detailReturnView === 'programme' && this.activeProgrammeId
        ? this.allProgrammes.find(p => p.id === this.activeProgrammeId) : null;
      document.getElementById('btn-detail-back-label').innerText = this.detailReturnView === 'programme'
        ? (backProg ? backProg.name : 'All scenarios')
        : this.detailReturnView === 'planner' ? 'Organiser'
        : this.detailReturnView === 'reviews' ? 'Reviews' : 'Home';

      const pdfBtn = document.getElementById('btn-export-pdf');
      if (pdfBtn) pdfBtn.onclick = () => this.exportScenarioToPDF(id);

      // Edit (and Move to recycle bin, in the ⋯ menu) are per-scenario:
      // Admins for all, Editors only for scenarios in their allocated
      // programmes. This overrides the blanket role gating applied at login.
      const canEdit = this.canEditScenario(id);
      const editBtn = document.getElementById('btn-edit-scenario');
      if (editBtn) {
        editBtn.onclick = () => this.editScenarioForm(id);
        editBtn.style.display = canEdit ? '' : 'none';
        if (canEdit) editBtn.removeAttribute('disabled');
      }

      const moreBtn = document.getElementById('btn-detail-more');
      if (moreBtn) moreBtn.onclick = () => this.openDetailMenu(moreBtn, id);


      const kit = this.scenarioDocKit(raw);
      const { techOutcomes, nonTechOutcomes, facilitators, SPs, equipment, medications, progression, rawPhases, trendNote,
        versionHistory, ov, bg, setup, none, vitalsRow, fact, patientCard, sbarAll, state, missing, docHeader, flow, allergies, allergyState, demo } = kit;
      const briefHtml = this.scenarioBriefHtml(raw, { kit });

      // Section groups mirror the editor's seven editing steps (same names and
      // colour keys). Each group has a colour key (the --sec-* tokens) shown on
      // the section rule, the header band and the table of contents. The colour
      // is never the only cue: the first section of each group also names the
      // group, at the right of its header band.
      const GROUPS = Object.fromEntries(simRules.SECTIONS.map(sec => [sec.key, sec.label]));
      let lastGroup = null;
      const section = (n, group, title, body) => {
        const label = GROUPS[group];
        const showGroup = group !== lastGroup && !title.toLowerCase().includes(label.toLowerCase());
        lastGroup = group;
        return `
          <section class="doc-section sec-${group}" data-group="${group}">
            <div class="detail-section-header">
              <span class="section-num" aria-hidden="true">${String(n).padStart(2, '0')}</span>
              <h2>${title}</h2>
              ${showGroup ? `<span class="section-group">${label}</span>` : ''}
            </div>
            ${body}
          </section>`;
      };
      const phaseName = (p, i) => esc(vitals.phaseLabel(rawPhases[i] || p, i));
      // --- Full document ---
      let html = `
        <article class="panel detail-doc">
          ${docHeader('Scenario master document')}

          ${section(1, 'general', 'Scenario overview', `
          <p class="doc-lead">${ov.summary || 'Not provided'}</p>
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
              <tr><th scope="row">Written</th><td>${(() => { const w = simRules.writtenDate(raw); return w ? `${esc(simRules.formatDate(w.iso))}${w.source === 'history' ? ' <span class="muted">(from version history)</span>' : w.source === 'draft' ? ' <span class="muted">(draft started)</span>' : ''}` : 'Not recorded'; })()}</td></tr>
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
          ${flow({ jump: true })}
          ${progression.length > 1 ? `
          ${vitals.trendChart(rawPhases)}
          ${trendNote}` : ''}
          <div class="phase-stack">
            ${progression.map((p, index) => `
              <section class="phase-card" id="detail-phase-${index}" aria-labelledby="detail-phase-title-${index}">
                <div class="phase-head">
                  <h3 id="detail-phase-title-${index}"><span class="phase-index" aria-hidden="true">P${index + 1}</span><span class="sr-only">Phase ${index + 1}: </span><span class="phase-title">${phaseName(p, index)}</span></h3>
                  <span class="phase-head-meta">
                    <span class="phase-of">Phase ${index + 1} of ${progression.length}</span>
                    ${p.duration ? `<span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${p.duration}</span>` : ''}
                  </span>
                </div>
                <p class="phase-trigger"><span class="phase-trigger-label"><i class="fa-solid fa-play" aria-hidden="true"></i> Trigger</span><span class="phase-trigger-text${p.trigger ? '' : ' muted'}">${p.trigger || 'Not entered'}</span></p>

                ${vitalsRow(p.vitals)}
                ${this.mkDocLine(p, simManikin.settings(raw).model)}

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
                    ${p.expectedActions?.length ? `<ul class="plain-list action-list">
                      ${p.expectedActions.map(a => `<li>${a.role ? `<span class="action-role">${a.role}</span>` : ''}<span>${a.action}</span></li>`).join('')}
                    </ul>` : none('None in this phase.')}
                  </div>
                  <div class="card-inset">
                    <h4 class="block-title is-warning"><i class="fa-solid fa-life-ring" aria-hidden="true"></i> Cues &amp; rescue prompts</h4>
                    ${p.cues?.length ? `<ul class="cue-list">
                      ${p.cues.map(c => `<li>${c.condition ? `<span class="cue-if">${c.condition}</span>` : ''}<span class="cue-then"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i><span>${c.condition ? '<span class="sr-only">then: </span>' : ''}${c.cue}</span></span></li>`).join('')}
                    </ul>` : none('None in this phase.')}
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

          ${section(9, 'debrief', 'Debrief plan (Diamond)', `
          <p class="debrief-guidance"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span><strong>The Diamond debrief</strong> (Jaye, Thomas &amp; Reedy, 2015) separates what happened from why it happened, then explores technical and non-technical skills before applying the learning to practice.</span></p>

          <ol class="debrief-stages">
          <li class="card-inset debrief-phase">
            <h3 class="debrief-stage-head"><span class="debrief-step" aria-hidden="true">1</span><span class="debrief-stage-name">Description</span><span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ≈ ${scenario.debrief?.description?.duration ?? '3'} min</span></h3>
            <p class="phase-purpose">Learners describe what happened, facts only, to build a shared account before any analysis.</p>
            ${scenario.debrief?.description?.question ? `<p class="prompt-line">“${scenario.debrief?.description?.question}”</p>` : '<p class="prompt-line muted">Not entered</p>'}
          </li>
          <li class="card-inset debrief-phase">
            <h3 class="debrief-stage-head"><span class="debrief-step" aria-hidden="true">2</span><span class="debrief-stage-name">Transition</span><span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ≈ ${scenario.debrief?.transition?.duration ?? '3'} min</span></h3>
            <p class="phase-purpose">Acknowledge how it felt and move the group from what happened to why.</p>
            ${scenario.debrief?.transition?.question ? `<p class="prompt-line">“${scenario.debrief?.transition?.question}”</p>` : '<p class="prompt-line muted">Not entered</p>'}
          </li>
          <li class="card-inset debrief-phase">
            <h3 class="debrief-stage-head"><span class="debrief-step" aria-hidden="true">3</span><span class="debrief-stage-name">Analysis</span></h3>
            <p class="phase-purpose">Explore the technical and non-technical skills behind what happened, linked to the learning outcomes.</p>
            <div class="table-scroll" style="margin-bottom:0;">
              <table class="meta-table" style="background: var(--color-surface);">
                <thead>
                  <tr><th>Learning point</th><th style="width:160px;">Focus</th><th>Suggested question / script</th></tr>
                </thead>
                <tbody>
                  ${scenario.debrief?.analysis?.map(a => `
                    <tr>
                      <td class="strong-cell">${a.point}</td>
                      <td>${a.focus ? `<span class="badge badge-neutral">${a.focus}</span>` : '<span class="muted">Not set</span>'}</td>
                      <td class="script-cell">${a.question}</td>
                    </tr>
                  `).join('') || '<tr><td colspan="3" class="empty-note">No analysis points created.</td></tr>'}
                </tbody>
              </table>
            </div>
          </li>
          <li class="card-inset debrief-phase">
            <h3 class="debrief-stage-head"><span class="debrief-step" aria-hidden="true">4</span><span class="debrief-stage-name">Application</span><span class="badge badge-neutral"><i class="fa-regular fa-clock" aria-hidden="true"></i> ≈ ${scenario.debrief?.application?.duration ?? '4'} min</span></h3>
            <p class="phase-purpose">Learners say how they will apply the learning in their own clinical practice.</p>
            ${scenario.debrief?.application?.question ? `<p class="prompt-line">“${scenario.debrief?.application?.question}”</p>` : '<p class="prompt-line muted">Not entered</p>'}
            <h4 class="debrief-points-title">Faculty take-home points</h4>
            ${scenario.debrief?.application?.points?.length ? `<ul class="plain-list debrief-points">
              ${scenario.debrief.application.points.map(p => `<li>${p}</li>`).join('')}
            </ul>` : none('None entered.')}
          </li>
          </ol>`)}

          ${section(10, 'governance', 'ASPiH Standards 2023 mapping', `
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th>Standard domain</th><th>How it is covered</th><th style="width:130px;">Status</th></tr>
              </thead>
              <tbody>
                ${(Array.isArray(raw.aspihMapping) && raw.aspihMapping.length ? simRules.aspihEntries(raw.aspihMapping) : []).map(m => `
                  <tr>
                    <td class="strong-cell">${esc(m.domain)}</td>
                    <td class="text-2">${esc(m.notes) || '<span class="muted">No evidence or notes entered.</span>'}</td>
                    <td>${this.aspihBadge(m.assessment)}</td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="empty-note">The ASPiH standards haven’t been reviewed for this scenario.</td></tr>'}
              </tbody>
            </table>
          </div>`)}

          ${section(11, 'governance', 'Supporting materials, versions & reviews', `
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
                ${versionHistory.map((v, vi) => `
                  <tr>
                    <td class="mono strong-cell">${v.version}</td>
                    <td class="nowrap">${esc(simRules.formatDate(raw.versionHistory?.[vi]?.date, '—'))}</td>
                    <td>${v.author}</td>
                    <td class="text-2">${v.change}</td>
                  </tr>
                `).join('') || '<tr><td colspan="4" class="empty-note">No version history recorded.</td></tr>'}
              </tbody>
            </table>
          </div>

          <h3 class="doc-subhead">Review history</h3>
          <div class="table-scroll">
            <table class="meta-table">
              <thead>
                <tr><th style="width:130px;">Date</th><th style="width:180px;">Reviewed by</th><th>Outcome and notes</th><th style="width:140px;">Next due</th></tr>
              </thead>
              <tbody>
                ${(Array.isArray(raw.reviewLog) ? raw.reviewLog : []).slice().reverse().map(e => e.type === 'rescheduled' ? `
                  <tr>
                    <td class="nowrap">${esc(simRules.formatDate(e.date))}</td>
                    <td class="muted">Due date moved</td>
                    <td class="text-2">${esc(e.reason || 'No reason given.')}${e.previousDue ? ` <span class="muted">Was ${esc(simRules.formatDate(e.previousDue))}.</span>` : ''}</td>
                    <td class="nowrap">${esc(simRules.formatDate(e.nextReviewDue))}</td>
                  </tr>` : `
                  <tr>
                    <td class="nowrap">${esc(simRules.formatDate(e.date))}</td>
                    <td>${esc(e.reviewer) || '<span class="muted">Not recorded</span>'}</td>
                    <td class="text-2">${esc(simRules.reviewOutcomeLabel(e.outcome) || (e.via === 'editor' ? 'Date entered in the editor' : ''))}${e.notes ? `${e.outcome ? ': ' : ''}${esc(e.notes)}` : ''}</td>
                    <td class="nowrap">${esc(simRules.formatDate(e.nextReviewDue))}</td>
                  </tr>`).join('') || `<tr><td colspan="4" class="empty-note">No reviews recorded in SimHub yet.${simRules.readDate(raw.lastReviewed).state === 'ok' ? ` Last reviewed ${esc(simRules.formatDate(raw.lastReviewed))}${simRules.lastReviewer(raw) ? ` by ${esc(simRules.lastReviewer(raw))}` : ''}.` : ''}</td></tr>`}
              </tbody>
            </table>
          </div>`)}
        </article>
      `;

      // Three tab panels: the one-page brief, the full document in a centred
      // layout with a sticky table of contents, and the scenario's files.
      const review = scenario.review || {};
      // Draft and incomplete scenarios say so at the top (and in exports),
      // with what's still needed and the next step for people who can edit.
      const intended = this.allProgrammes.find(p => p.id === review.intendedProgrammeId);
      const missingList = missing.length
        ? `<span class="draft-banner-missing">Still needed: ${missing.map(m => esc(m.label.toLowerCase())).join(', ')}.</span>` : '';
      let draftBanner = '';
      if (state === 'draft') {
        const origin = review.createdVia === 'api'
          ? `Created through the API${review.apiKeyName ? ` with the key “${review.apiKeyName}”` : ''}`
          : 'Saved as a draft';
        draftBanner = `
        <div class="draft-banner" role="note">
          <i class="fa-solid fa-file-circle-exclamation" aria-hidden="true"></i>
          <div class="draft-banner-text">
            <strong>Draft — not ready for use.</strong>
            <span>${origin}${review.createdBy ? ` by ${review.createdBy}` : ''}${review.createdAt ? ` on ${this.formatFileDate(review.createdAt)}` : ''}${intended ? `, for ${esc(intended.name)}` : ''}. ${review.createdVia === 'api' ? 'Check every dose, observation and result before approving it.' : 'Drafts are hidden from Read-Only users and stay out of programmes until marked ready.'}</span>
            ${missingList}
          </div>
          ${!canEdit ? '' : missing.length
            ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-complete-draft"><i class="fa-solid fa-pen" aria-hidden="true"></i> Complete in editor</button>'
            : `<button type="button" class="btn btn-primary btn-sm" id="btn-approve-draft"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${review.createdVia === 'api' ? 'Approve for use' : 'Mark ready for use'}</button>`}
        </div>`;
      } else if (state === 'incomplete') {
        draftBanner = `
        <div class="draft-banner is-incomplete" role="note">
          <i class="fa-solid fa-list-check" aria-hidden="true"></i>
          <div class="draft-banner-text">
            <strong>Incomplete — governance details missing.</strong>
            <span>This scenario is in use, but the template’s governance block or overview isn’t complete.</span>
            ${missingList}
          </div>
          ${canEdit ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-complete-draft"><i class="fa-solid fa-pen" aria-hidden="true"></i> Add the details</button>' : ''}
        </div>`;
      }

      // Context bar: once the document header scrolls away, a slim frosted
      // bar keeps the scenario, the patient and the allergy flag in view (and,
      // in the full document, the section being read). It repeats what's on
      // the page, so it's hidden from assistive technology.
      const allergyChip = allergyState === 'present'
        ? `<span class="ctx-allergy is-present" title="Allergies: ${allergies}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Allergies: ${allergies}</span>`
        : allergyState === 'none'
          ? '<span class="ctx-allergy is-none"><i class="fa-solid fa-check" aria-hidden="true"></i> No known allergies</span>'
          : '<span class="ctx-allergy is-missing"><i class="fa-solid fa-circle-question" aria-hidden="true"></i> Allergies not entered</span>';
      const contextBar = (panel) => `
          <div class="doc-context" data-context="${panel}" aria-hidden="true">
            <div class="doc-context-bar">
              <span class="doc-context-id"><span class="doc-context-code">${scenario.code}</span><span class="doc-context-title">${scenario.title}</span></span>
              <span class="doc-context-patient"><i class="fa-solid fa-user" aria-hidden="true"></i> ${demo.name || 'Unnamed patient'}${demo.age ? ` · ${demo.age}` : ''}</span>
              ${allergyChip}
              ${panel === 'full' ? '<span class="doc-context-section" id="doc-context-section"></span>' : ''}
            </div>
          </div>`;

      container.innerHTML = `${draftBanner}
        <div class="detail-panel" id="detail-panel-brief" role="tabpanel" aria-labelledby="detail-tab-brief">
          <div class="brief-wrap">${contextBar('brief')}${briefHtml}</div>
        </div>
        <div class="detail-panel" id="detail-panel-full" role="tabpanel" aria-labelledby="detail-tab-full" hidden>
          <div class="doc-jumpbar">
            <label for="doc-jump-select"><i class="fa-solid fa-list" aria-hidden="true"></i> Contents</label>
            <select id="doc-jump-select"></select>
          </div>
          <div class="detail-layout">
            <nav class="detail-toc" id="detail-toc"></nav>
            <div class="detail-main">${contextBar('full')}${html}</div>
          </div>
        </div>
        <div class="detail-panel" id="detail-panel-files" role="tabpanel" aria-labelledby="detail-tab-files" hidden>
          <div class="files-wrap" id="files-root"></div>
        </div>
        <div class="detail-panel" id="detail-panel-manikin" role="tabpanel" aria-labelledby="detail-tab-manikin" hidden>
          <div class="mk-wrap" id="manikin-root"></div>
        </div>
      `;
      this.renderManikinPanel(raw);

      // Contents: every section, numbered, with its group's colour dot; the
      // phases are listed under Scenario progression so each can be reached
      // in one step.
      const sections = container.querySelectorAll('#detail-panel-full .doc-section');
      const spied = [];        // [element, section id, phase id or null]
      const entries = [];      // { id, label, num, group, phases: [{ id, label }] }
      Array.from(sections).forEach((s, i) => {
        const h = s.querySelector('.detail-section-header');
        h.id = `detail-sec-${i}`;
        spied.push([h, h.id, null]);
        const phases = Array.from(s.querySelectorAll('.phase-card')).map((card, pi) => {
          spied.push([card, h.id, card.id]);
          return { id: card.id, label: `P${pi + 1} · ${card.querySelector('.phase-title')?.textContent || `Phase ${pi + 1}`}` };
        });
        entries.push({ id: h.id, label: h.querySelector('h2')?.textContent || `Section ${i + 1}`, num: String(i + 1).padStart(2, '0'), group: s.dataset.group, phases });
      });
      const toc = document.getElementById('detail-toc');
      toc.setAttribute('aria-label', 'On this page');
      toc.innerHTML = '<span class="overline toc-title">On this page</span><ol class="toc-list">' + entries.map(en => `
        <li>
          <a href="#${en.id}" data-target="${en.id}" class="sec-${en.group}" title="${esc(GROUPS[en.group])}"><span class="toc-num" aria-hidden="true">${en.num}</span><span class="toc-label">${esc(en.label)}</span></a>
          ${en.phases.length ? `<ol class="toc-sub">${en.phases.map(ph => `
            <li><a href="#${ph.id}" data-target="${ph.id}" class="toc-phase"><span class="toc-label">${esc(ph.label)}</span></a></li>`).join('')}
          </ol>` : ''}
        </li>`).join('') + '</ol>';

      const jumpTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

      // Below 1100px the side contents list is hidden; a sticky "Contents"
      // menu above the document does the same job.
      const jumpSelect = document.getElementById('doc-jump-select');
      if (jumpSelect) {
        jumpSelect.innerHTML = '<option value="">Jump to a section…</option>' + entries.map(en =>
          `<option value="${en.id}">${en.num} · ${esc(en.label)}</option>` +
          en.phases.map(ph => `<option value="${ph.id}"> ${esc(ph.label)}</option>`).join('')
        ).join('');
        jumpSelect.addEventListener('change', () => {
          if (jumpSelect.value) jumpTo(jumpSelect.value);
        });
      }
      toc.querySelectorAll('a').forEach(a => a.addEventListener('click', (e) => {
        e.preventDefault();
        jumpTo(a.dataset.target);
      }));
      container.querySelectorAll('.phase-jump').forEach(b => b.addEventListener('click', () => jumpTo(b.dataset.target)));
      vitals.bindTrends(container);

      // Scroll-spy: highlight the section in view and, inside Scenario
      // progression, the phase being read.
      if (this._detailObserver) this._detailObserver.disconnect();
      const spyFor = new Map(spied.map(([el, sec, phase]) => [el, { sec, phase }]));
      this._detailObserver = new IntersectionObserver((seen) => {
        seen.forEach(entry => {
          if (!entry.isIntersecting) return;
          const { sec, phase } = spyFor.get(entry.target);
          toc.querySelectorAll('a').forEach(a => {
            const on = a.dataset.target === sec || a.dataset.target === phase;
            a.classList.toggle('active', on);
            if (a.dataset.target === (phase || sec)) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
          });
          if (jumpSelect) jumpSelect.value = phase || sec;
          const ctxSection = document.getElementById('doc-context-section');
          if (ctxSection) {
            const en = entries.find(x => x.id === sec);
            const ph = en?.phases.find(x => x.id === phase);
            ctxSection.textContent = en ? `${en.num} · ${en.label}${ph ? ` › ${ph.label}` : ''}` : '';
          }
        });
      }, { rootMargin: '-90px 0px -65% 0px' });
      spied.forEach(([el]) => this._detailObserver.observe(el));

      // Show the context bar once its document's header has scrolled under
      // the top bar.
      if (this._contextObserver) this._contextObserver.disconnect();
      this._contextObserver = new IntersectionObserver((seen) => {
        seen.forEach(entry => {
          const bar = entry.target.closest('.detail-panel')?.querySelector('.doc-context');
          if (bar) bar.classList.toggle('is-shown', !entry.isIntersecting && entry.boundingClientRect.top < 0);
        });
      }, { rootMargin: '-80px 0px 0px 0px' });
      container.querySelectorAll('.detail-panel .doc-header').forEach(h => this._contextObserver.observe(h));

      document.getElementById('btn-approve-draft')?.addEventListener('click', () => this.approveDraft(id, review.intendedProgrammeId));
      document.getElementById('btn-complete-draft')?.addEventListener('click', () => this.editScenarioForm(id));

      this.bindDetailViewSwitch();
      // A newly opened scenario starts on the remembered document view; the
      // Files tab is only kept when re-rendering the same scenario.
      // An address with ?view= opens that view (without changing the
      // remembered preference).
      const sameScenario = this.files?.scenarioId === id;
      this.setDetailView(this.DETAIL_VIEWS.includes(view) ? view
        : ['files', 'manikin'].includes(this.detailView) && !sameScenario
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

  // An ASPiH review state as a badge: icon and word, never colour alone.
  aspihBadge(assessment) {
    const label = esc(simRules.aspihStateLabel(assessment));
    switch (assessment) {
      case 'met': return `<span class="badge badge-success"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${label}</span>`;
      case 'needs-work': return `<span class="badge badge-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${label}</span>`;
      case 'not-applicable': return `<span class="badge badge-neutral"><i class="fa-solid fa-circle-minus" aria-hidden="true"></i> ${label}</span>`;
      default: return `<span class="badge badge-neutral"><i class="fa-regular fa-circle-question" aria-hidden="true"></i> ${label}</span>`;
    }
  },

  // The pieces the scenario document and the faculty brief are built from.
  // Takes RAW scenario data; everything user-authored is escaped here.
  // `state` overrides the saved status (the editor's preview passes its own).
  scenarioDocKit(raw, { state: stateOverride } = {}) {
    const scenario = deepEscape(raw);
    // Map dynamic lists
    const techOutcomes = scenario.learningOutcomes?.technical || [];
    const nonTechOutcomes = scenario.learningOutcomes?.nonTechnical || [];
    const handovers = scenario.handover || [];
    const facilitators = scenario.faculty?.facilitators || [];
    const SPs = scenario.faculty?.inScenarioRoles || [];
    const equipment = scenario.environment?.equipment || [];
    const medications = scenario.environment?.medications || [];
    const progression = scenario.progression || [];
    // The observation charts escape their own output, so they take the raw phases.
    const rawPhases = Array.isArray(raw.progression) ? raw.progression : [];
    const trendNote = `<p class="trend-note">Target observations for each phase. Shaded bands mark the normal range. Hover a phase to compare its observations.</p>`;
    const versionHistory = scenario.versionHistory || [];

    const ov = scenario.overview || {};
    const demo = scenario.patientInfo?.demographics || {};
    const bg = scenario.patientInfo?.background || {};
    const setup = scenario.environment?.setup || {};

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
                ${vitalChip('vital-spo2', 'SpO₂', v.spo2 ? `${v.spo2}${String(v.spo2).includes('%') ? '' : '%'}` : '—')}
                ${vitalChip('vital-bp', 'BP', v.bp || '—')}
                ${vitalChip('vital-temp', 'Temp', v.temp ? `${v.temp}${String(v.temp).includes('°') ? '' : '°C'}` : '—')}
                ${vitalChip('vital-gcs', 'GCS', v.gcs || '—')}
              </div>`;
    // Labelled facts in a responsive grid; `wide` spans the full row.
    const fact = (label, value, wide = false) => `
          <div class="fact${wide ? ' fact-wide' : ''}"><dt>${label}</dt><dd>${value || '—'}</dd></div>`;

    // Allergies are a safety flag: shown in red with an icon and the word
    // "Allergies". "No known allergies" only when that was entered; a blank
    // field is "not entered", never a confirmed negative.
    const allergies = (bg.allergies || '').trim();
    const allergyState = simRules.allergyState(raw.patientInfo?.background?.allergies);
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
          ${allergyState === 'present'
            ? `<p class="allergy-alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span><strong>Allergies:</strong> ${allergies}</span></p>`
            : allergyState === 'none'
              ? `<p class="allergy-none"><i class="fa-solid fa-check" aria-hidden="true"></i> No known allergies${allergies.toLowerCase() === 'no known allergies' ? '' : ` <span class="allergy-as-entered">(${allergies})</span>`}</p>`
              : `<p class="allergy-missing"><i class="fa-solid fa-circle-question" aria-hidden="true"></i> <span><strong>Allergies:</strong> not entered</span></p>`}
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

    // Learning outcomes for the brief: numbered, without the curriculum
    // mappings (those are in the full document). Empty when none are entered.
    const outcomeCol = (title, list, tag) => list.length ? `
          <div class="brief-outcomes-col">
            <${tag} class="brief-outcomes-title">${title}</${tag}>
            <ol class="brief-outcomes-list">${list.map(o => `<li>${o.outcome}</li>`).join('')}</ol>
          </div>` : '';
    const outcomesBrief = (tag = 'h3') => (techOutcomes.length || nonTechOutcomes.length) ? `
        <div class="brief-outcomes">
          ${outcomeCol('Technical / clinical', techOutcomes, tag)}
          ${outcomeCol('Non-technical / behavioural', nonTechOutcomes, tag)}
        </div>` : '';

    // Status: draft / incomplete / ready, from the shared rules.
    const state = stateOverride || simRules.scenarioState(raw);
    const { missing } = simRules.readiness(raw);
    // Status pills: a dot and a word.
    const statusBadge = {
      draft: '<span class="badge badge-draft">Draft</span>',
      incomplete: '<span class="badge badge-draft">Incomplete</span>',
      ready: '<span class="badge badge-success">Ready for use</span>'
    }[state];
    const reviewDue = simRules.reviewStatus(raw.nextReviewDue);
    const reviewNote = reviewDue.state === 'overdue' ? ' <span class="badge badge-danger">Review overdue</span>'
      : reviewDue.state === 'soon' ? ' <span class="badge badge-warning">Due soon</span>'
      : reviewDue.state === 'invalid' ? ' <span class="badge badge-warning">Not a valid date</span>' : '';

    // At a glance: the session's shape in figures, under the governance line,
    // so the times and the number of phases are the first thing read.
    const glanceItem = (label, value, unit) => `
            <div class="glance-item"><dt>${label}</dt><dd><span class="glance-value">${value ?? '—'}</span>${value == null || !unit ? '' : `<span class="glance-unit">${unit}</span>`}</dd></div>`;
    const glance = `
          <dl class="doc-glance" aria-label="At a glance">
            ${glanceItem('Scenario run', ov.duration, 'min')}
            ${glanceItem('Debrief', ov.debriefDuration, 'min')}
            ${glanceItem('Whole session', ov.totalSessionTime, 'min')}
            ${glanceItem('Phases', progression.length || null)}
          </dl>`;

    // The patient monitor: the first phase's target observations as a
    // bedside monitor on the dark panel — an ECG trace paced by the heart
    // rate, then the numerics, each in its vital colour beside its label.
    // Print and PDF render it on paper in ink (style.css).
    const bare = (v, strip) => {
      const s = String(v ?? '').trim();
      return s ? s.replace(strip, '').trim() || s : '';
    };
    const ecgPath = (hr) => {
      const rate = Math.min(Math.max(vitals.num(hr) || 75, 30), 200);
      const gap = Math.round(Math.min(Math.max(9000 / rate, 44), 220));
      const y = 34;
      let d = `M0 ${y}`;
      for (let x = 0; x < 600; x += gap) {
        const k = Math.min(gap / 110, 1);
        d += ` L${x + 10 * k} ${y} Q${x + 16 * k} ${y - 6} ${x + 22 * k} ${y} L${x + 28 * k} ${y} L${x + 31 * k} ${y + 4} L${x + 35 * k} ${y - 28} L${x + 39 * k} ${y + 9} L${x + 42 * k} ${y} L${x + 52 * k} ${y} Q${x + 62 * k} ${y - 9} ${x + 72 * k} ${y} L${x + gap} ${y}`;
      }
      return d;
    };
    const first = progression[0];
    const fv = first?.vitals || {};
    const monCell = (cls, label, value, unit, big = false) => `
              <div class="vmon-cell ${cls}${big ? ' is-big' : ''}">
                <dt class="vmon-label">${label}</dt>
                <dd class="vmon-value">${value || '—'}${value && unit ? `<span class="vmon-unit">${unit}</span>` : ''}</dd>
              </div>`;
    const monitor = first ? `
          <aside class="vmon" aria-label="Starting observations">
            <div class="vmon-head">
              <span class="vmon-title"><span class="vmon-dot" aria-hidden="true"></span>Starting observations</span>
              <span class="vmon-phase">P1 · ${esc(vitals.phaseLabel(rawPhases[0], 0))}</span>
            </div>
            <svg class="vmon-trace" viewBox="0 0 600 48" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="${ecgPath(rawPhases[0]?.vitals?.hr)}" pathLength="1"/></svg>
            <dl class="vmon-grid">
              ${monCell('vital-hr', 'HR', fv.hr, 'bpm', true)}
              ${monCell('vital-spo2', 'SpO₂', bare(fv.spo2, /%/g), '%', true)}
              ${monCell('vital-bp', 'BP', fv.bp, 'mmHg', true)}
              ${monCell('vital-rr', 'RR', fv.rr, '/min')}
              ${monCell('vital-temp', 'Temp', bare(fv.temp, /°\s*C?/gi), '°C')}
              ${monCell('vital-gcs', 'GCS', fv.gcs, '')}
            </dl>
          </aside>` : '';

    // Code, title and kicker, then one line under the title: the status
    // pill, the version and the review dates (and a pill when a review is
    // due), then the figures. The monitor sits beside them.
    const reviewer = simRules.lastReviewer(raw);
    const docHeader = (kicker) => `
        <header class="doc-header${monitor ? ' has-monitor' : ''}">
          <div class="doc-hero-main">
            <span class="scenario-code doc-code">${scenario.code}</span>
            <h1 class="doc-title">${scenario.title}</h1>
            <p class="doc-kicker">${kicker}</p>
            <p class="doc-governance">
              <span class="doc-gov-item doc-gov-status"><span class="sr-only">Status: </span>${statusBadge}</span>
              <span class="doc-gov-item">Version <strong>${scenario.version || '—'}</strong></span>
              <span class="doc-gov-item">Last reviewed <strong>${esc(simRules.formatDate(raw.lastReviewed, 'not entered'))}</strong>${reviewer ? ` by ${esc(reviewer)}` : ''}</span>
              <span class="doc-gov-item">Review due <strong>${esc(simRules.formatDate(raw.nextReviewDue, 'not entered'))}</strong>${reviewNote}</span>
            </p>
            ${glance}
          </div>
          ${monitor}
        </header>`;

    // Scenario flow: the phases as a storyboard of connected nodes. Each
    // node: P-number and duration, the name, what starts it, and the key
    // observations with an arrow (and words for screen readers) where they
    // moved from the phase before. In the full document each node jumps to
    // its phase.
    const FLOW_VITALS = [['hr', 'HR', ''], ['spo2', 'SpO₂', '%'], ['bp', 'BP', ''], ['rr', 'RR', '']];
    const flow = ({ jump = false } = {}) => {
      if (!rawPhases.length) return '';
      const nodes = rawPhases.map((rp, i) => {
        const prev = rawPhases[i - 1]?.vitals || {};
        const cur = rp?.vitals || {};
        const chips = FLOW_VITALS.map(([k, label, unit]) => {
          const raw = String(cur[k] ?? '').trim();
          if (!raw) return '';
          const n = vitals.num(raw), p = i ? vitals.num(prev[k]) : null;
          const dir = n != null && p != null && n !== p ? (n > p ? 'up' : 'down') : '';
          const shown = unit && !raw.includes(unit) ? `${raw}${unit}` : raw;
          return `<span class="flow-vital${dir ? ` is-${dir}` : ''}"><span class="flow-vital-label">${label}</span> <span class="flow-vital-value">${esc(shown)}</span>${dir ? `<i class="fa-solid fa-arrow-${dir}" aria-hidden="true"></i><span class="sr-only"> (${dir} from ${esc(String(prev[k]))})</span>` : ''}</span>`;
        }).join('');
        const tag = jump ? 'button' : 'div';
        const attrs = jump ? `type="button" class="flow-node phase-jump" data-target="detail-phase-${i}"` : 'class="flow-node"';
        return `
            <li class="flow-step">
              <${tag} ${attrs}>
                <span class="flow-top"><span class="flow-index">P${i + 1}</span></span>
                <span class="flow-name">${esc(vitals.phaseLabel(rp, i))}</span>
                ${rp?.duration ? `<span class="flow-meta"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(rp.duration)}</span>` : ''}
                ${rp?.trigger ? `<span class="flow-trigger"><span class="flow-trigger-label">Starts when</span> ${esc(rp.trigger)}</span>` : ''}
                ${chips ? `<span class="flow-vitals">${chips}</span>` : ''}
              </${tag}>
            </li>`;
      }).join('');
      return `<ol class="flow" aria-label="Scenario flow, ${rawPhases.length} phase${rawPhases.length === 1 ? '' : 's'}">${nodes}</ol>`;
    };

    return {
      scenario, techOutcomes, nonTechOutcomes, handovers, facilitators, SPs, equipment, medications, progression, rawPhases,
      trendNote, versionHistory, ov, demo, bg, setup, none, vitalChip, vitalsRow, fact, allergies, allergyState,
      patientCard, sbarBlock, sbarAll, state, missing, statusBadge, reviewDue, reviewNote, docHeader, outcomesBrief, flow
    };
  },

  // The one-page faculty brief. `idPrefix` keeps ids unique when the editor
  // shows a preview while the scenario page is also in the DOM; `preview`
  // drops its headings two levels so they sit under the editor's own.
  scenarioBriefHtml(raw, { kit = this.scenarioDocKit(raw), kicker = 'Faculty brief', idPrefix = 'brief', preview = false } = {}) {
    const { progression, rawPhases, trendNote, ov, bg, fact, patientCard, sbarAll, docHeader, outcomesBrief, flow } = kit;
    const firstPhase = progression[0];
    const outcomes = outcomesBrief();
    const html = `
      <article class="panel detail-doc brief-doc">
        ${docHeader(kicker)}

        <div class="brief-grid">
          <section class="brief-block sec-patient" aria-labelledby="${idPrefix}-patient">
            <h2 class="brief-title" id="${idPrefix}-patient">Patient</h2>
            ${patientCard()}
            <dl class="fact-grid fact-grid-1">
              ${fact('Past medical history', bg.pastMedicalHistory)}
              ${fact('Current medications', bg.currentMedications)}
            </dl>
          </section>
          <section class="brief-block sec-general" aria-labelledby="${idPrefix}-scenario">
            <h2 class="brief-title" id="${idPrefix}-scenario">Scenario</h2>
            <p class="doc-lead">${ov.summary || 'No summary provided.'}</p>
            <dl class="fact-grid">
              ${fact('Target learners', ov.targetLearners, true)}
              ${fact('Modality', ov.modality)}
              ${fact('Location', ov.location)}
            </dl>
          </section>
        </div>

        ${outcomes ? `
        <section class="brief-block sec-outcomes" aria-labelledby="${idPrefix}-outcomes">
          <h2 class="brief-title" id="${idPrefix}-outcomes">Learning outcomes</h2>
          ${outcomes}
        </section>` : ''}

        ${firstPhase ? `
        <section class="brief-block sec-progression" aria-labelledby="${idPrefix}-obs">
          <h2 class="brief-title" id="${idPrefix}-obs">Scenario flow</h2>
          <p class="brief-sub">What starts each phase, and where the observations go. Starting values are on the monitor above.</p>
          ${flow()}
          ${progression.length > 1 ? `
          <h3 class="brief-subhead">Observations across ${progression.length} phases</h3>
          ${vitals.trendChart(rawPhases)}
          ${trendNote}` : ''}
        </section>` : ''}

        <section class="brief-block sec-patient" aria-labelledby="${idPrefix}-sbar">
          <h2 class="brief-title" id="${idPrefix}-sbar">SBAR handover</h2>
          ${sbarAll}
        </section>
      </article>
    `;

    if (!preview) return html;
    return html.replace(/<(\/?)h3\b/g, '<$1h5').replace(/<(\/?)h2\b/g, '<$1h4').replace(/<(\/?)h1\b/g, '<$1h3');
  },

  async approveDraft(id, intendedProgrammeId) {
    const prog = this.allProgrammes.find(p => p.id === intendedProgrammeId);
    const ok = await app.confirm({
      title: 'Mark this scenario ready for use?',
      message: `Confirm you’ve checked the clinical content: doses, observations, results and cues.${prog ? ` It will be added to ${prog.name}.` : ''}`,
      confirmText: 'Mark ready for use'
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
  DETAIL_VIEWS: ['brief', 'full', 'files', 'manikin'],

  savedDetailView() {
    try { return localStorage.getItem('simhub.detailView') === 'full' ? 'full' : 'brief'; } catch { return 'brief'; }
  },

  setDetailView(view, focusTab = false, remember = false) {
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
    // Only a choice the reader makes is remembered (Brief stays the default
    // until they pick Full document themselves).
    if (remember && ['brief', 'full'].includes(this.detailView)) {
      try { localStorage.setItem('simhub.detailView', this.detailView); } catch { /* per-browser only */ }
    }
    if (app.currentView === 'scenario-detail') app.syncUrl('scenario-detail');
    // Export PDF exports the open document view; there is nothing to export
    // from Files or Manikin (which has its own Export for LLEAP).
    const pdfBtn = document.getElementById('btn-export-pdf');
    if (pdfBtn) {
      const noPdf = !['brief', 'full'].includes(this.detailView);
      pdfBtn.disabled = noPdf;
      pdfBtn.title = noPdf ? 'Open Brief or Full document to download a PDF' : '';
    }
  },

  bindDetailViewSwitch() {
    const bar = document.getElementById('detail-view-switch');
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';
    bar.querySelectorAll('[role="tab"]').forEach(tab => {
      tab.addEventListener('click', () => {
        if (tab.dataset.view === this.detailView) return;
        this.setDetailView(tab.dataset.view, false, true);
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
      this.setDetailView(next, true, true);
      window.scrollTo({ top: 0 });
    });
  },

  async deleteScenario(id) {
    const ok = await app.confirm({
      title: 'Move this scenario to the recycle bin?',
      message: 'An Admin can restore it from the recycle bin, or erase it permanently.',
      confirmText: 'Move to recycle bin',
      danger: true
    });
    if (!ok) return;
    try {
      await api.deleteScenario(id);
      app.showToast('Moved to the recycle bin.', 'success');
      await this.init(); // reload lists
      app.navigate('dashboard');
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },


  // --- 4. SCENARIO EDITOR FORM (DYNAMIC BUILDER & WIZARD) ---
  //
  // Seven editing steps (simRules.SECTIONS: the overview and timings first;
  // governance, sign-off and standards last) and a final Review step. Every
  // step opens at its heading, which says what "complete" means for it. The
  // sidebar (a menu on small screens) names every step with its status in
  // words and icons. Drafts save in place at any time; marking a scenario
  // ready for use happens from the Review step.

  REVIEW_TAB: 'tab-review',
  _fieldSeq: 0,

  stepLabel(tabId) {
    return simRules.SECTIONS.find(s => s.id === tabId)?.label || 'Review scenario';
  },

  // Cancel (Close once saved) leaves the editor: straight away when nothing
  // changed, otherwise after confirming. A saved scenario opens its page.
  async cancelForm() {
    if (!(await this.confirmLeaveEditor())) return;
    this.markEditorClean();
    const id = document.getElementById('form-scenario-id').value;
    if (id) this.viewScenarioDetail(id);
    else app.navigate('dashboard');
  },

  // --- Dirty tracking ---
  // The baseline is a snapshot of the collected form taken once it's built
  // (and again after each save). Changing step, focusing or re-rendering
  // doesn't change the collected data, so only real edits count.
  editorSnapshot() {
    try { return JSON.stringify({ s: this.collectScenarioFromForm(), p: document.getElementById('form-programme')?.value || '' }); }
    catch { return null; }
  },

  markEditorClean() {
    this.editorBaseline = this.editorSnapshot();
  },

  isEditorDirty() {
    if (!document.getElementById('form-code')) return false;
    return this.editorBaseline != null && this.editorSnapshot() !== this.editorBaseline;
  },

  // Resolves true when it's fine to leave the editor.
  async confirmLeaveEditor(message = 'Your changes to this scenario haven’t been saved.') {
    if (!this.isEditorDirty()) return true;
    return app.confirm({
      title: 'Discard unsaved changes?',
      message,
      confirmText: 'Discard changes',
      cancelText: 'Keep editing',
      danger: true
    });
  },

  // Screen-reader announcement for changes that don't move focus (phase
  // moves, saves).
  editorAnnounce(message) {
    const live = document.getElementById('editor-live');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = message; }, 40);
  },

  // --- Steps and navigation ---

  // The step list: number, name, "Required" on the sections readiness needs,
  // and a status line (filled in by updateEditorProgress).
  renderEditorNav() {
    const list = document.getElementById('editor-steps');
    if (!list) return;
    list.innerHTML = this.EDITOR_TABS.map((id, i) => {
      const sec = simRules.SECTIONS.find(s => s.id === id);
      return `
        <li>
          <button type="button" class="editor-tab sec-${sec ? sec.key : 'review'}" data-step="${id}">
            <span class="step-num" aria-hidden="true">${i + 1}</span>
            <span class="step-text">
              <span class="step-label">${esc(this.stepLabel(id))}${sec?.required ? ' <span class="step-req">Required</span>' : ''}</span>
              <span class="step-status"></span>
            </span>
          </button>
        </li>`;
    }).join('');
    list.querySelectorAll('.editor-tab').forEach(b => b.addEventListener('click', () => this.goToStep(b.dataset.step)));
  },

  // Change step from the step list, Previous / Next or a link: the new step
  // starts at its heading, which takes keyboard focus.
  goToStep(tabId, { focusHeading = true } = {}) {
    this.switchEditorTab(tabId);
    if (focusHeading) this.focusStepHeading(tabId);
  },

  focusStepHeading(tabId) {
    const heading = document.getElementById(`${tabId}-title`);
    if (!heading) return;
    heading.focus({ preventScroll: true });
    // Below the sticky top bar (scroll-margin-top on .step-head). Skip the
    // jump when the heading is already near the top of the screen.
    const head = heading.closest('.step-head') || heading;
    const top = head.getBoundingClientRect().top;
    const bar = document.querySelector('.app-header')?.getBoundingClientRect().bottom || 0;
    if (top < bar || top > bar + window.innerHeight * 0.3) head.scrollIntoView({ block: 'start' });
  },

  switchEditorTab(tabId) {
    if (!this.EDITOR_TABS.includes(tabId)) tabId = this.EDITOR_TABS[0];
    this.currentFormTab = tabId;
    const idx = this.EDITOR_TABS.indexOf(tabId);
    document.querySelectorAll('#editor-steps .editor-tab').forEach(tab => {
      const on = tab.dataset.step === tabId;
      tab.classList.toggle('active', on);
      if (on) tab.setAttribute('aria-current', 'step');
      else tab.removeAttribute('aria-current');
    });
    const current = document.getElementById('editor-steps-current');
    if (current) current.textContent = `Step ${idx + 1} of ${this.EDITOR_TABS.length} · ${this.stepLabel(tabId)}`;
    this.toggleEditorSteps(false);

    document.querySelectorAll('#form-tabs-content > .form-tab-group').forEach(g => { g.hidden = g.id !== tabId; });
    document.getElementById(tabId)?.querySelectorAll('textarea.auto-grow').forEach(t => this.autoGrow(t));
    if (tabId === this.REVIEW_TAB) this.renderReviewStep();
    this.updateWizardButtons();
    this.updateEditorProgress();
  },

  // Below 960px the step list folds behind a "Step 3 of 8 · …" button.
  toggleEditorSteps(open) {
    const toggle = document.getElementById('editor-steps-toggle');
    if (!toggle) return;
    const next = open === undefined ? toggle.getAttribute('aria-expanded') !== 'true' : open;
    toggle.setAttribute('aria-expanded', String(next));
    document.getElementById('editor-tabs-container')?.classList.toggle('is-open', next);
  },

  nextEditorTab() {
    const idx = this.EDITOR_TABS.indexOf(this.currentFormTab);
    if (idx < this.EDITOR_TABS.length - 1) this.goToStep(this.EDITOR_TABS[idx + 1]);
  },

  prevEditorTab() {
    const idx = this.EDITOR_TABS.indexOf(this.currentFormTab);
    if (idx > 0) this.goToStep(this.EDITOR_TABS[idx - 1]);
  },

  // Header and footer actions for the editor's mode.
  //   new / draft: Save draft (stays here) · Review and mark ready
  //   live (in use): Save changes (stays here) · Save and close
  applyEditorMode() {
    const live = this.editorMode === 'live';
    const primary = document.getElementById('btn-save-scenario');
    if (primary) {
      primary.innerHTML = live
        ? '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> <span class="btn-save-label">Save and close</span>'
        : '<i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> <span class="btn-save-label">Review and mark ready</span>';
      primary.onclick = () => (live ? this.saveScenario('live', { stay: false }) : this.goToStep(this.REVIEW_TAB));
    }
    const save = document.getElementById('btn-save-draft');
    if (save) {
      save.innerHTML = `<i class="fa-regular fa-floppy-disk" aria-hidden="true"></i> <span>${live ? 'Save changes' : 'Save draft'}</span>`;
      save.onclick = () => this.saveScenario(live ? 'live' : 'draft', { stay: true });
    }
    const cancel = document.getElementById('btn-editor-cancel');
    if (cancel) cancel.textContent = document.getElementById('form-scenario-id')?.value ? 'Close' : 'Cancel';
    const desc = document.getElementById('editor-desc');
    if (desc) {
      desc.textContent = live
        ? 'This scenario is in use. Your changes apply once you save them.'
        : 'Save a draft at any time. Mark it ready for use from the final review.';
    }
  },

  // Previous / Next name where they go ("Next: Patient & SBAR"). On the
  // Review step, Next becomes the main action.
  updateWizardButtons() {
    const idx = this.EDITOR_TABS.indexOf(this.currentFormTab);
    const prev = this.EDITOR_TABS[idx - 1];
    const next = this.EDITOR_TABS[idx + 1];
    const navText = (dir, tabId) => `<span class="wizard-nav-text"><span class="wizard-nav-dir">${dir}<span class="wizard-nav-colon">:</span></span> <span class="wizard-nav-dest">${esc(this.stepLabel(tabId))}</span></span>`;

    const prevBtn = document.getElementById('btn-prev-tab');
    if (prevBtn) {
      prevBtn.style.visibility = prev ? 'visible' : 'hidden';
      if (prev) {
        prevBtn.innerHTML = `<i class="fa-solid fa-arrow-left" aria-hidden="true"></i>${navText('Previous', prev)}`;
        prevBtn.onclick = () => this.goToStep(prev);
      }
    }
    const nextBtn = document.getElementById('btn-next-tab');
    if (!nextBtn) return;
    nextBtn.classList.remove('is-blocked');
    nextBtn.removeAttribute('aria-disabled');
    nextBtn.removeAttribute('aria-describedby');
    if (next) {
      nextBtn.innerHTML = `${navText('Next', next)}<i class="fa-solid fa-arrow-right" aria-hidden="true"></i>`;
      nextBtn.onclick = () => this.goToStep(next);
    } else if (this.editorMode === 'live') {
      nextBtn.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Save and close';
      nextBtn.onclick = () => this.saveScenario('live', { stay: false });
    } else {
      nextBtn.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Mark ready for use';
      nextBtn.onclick = () => this.markReadyFromReview();
      const s = this.collectScenarioFromForm();
      if (!simRules.readiness(s).ready || this.editorClientErrors(s).length) {
        nextBtn.classList.add('is-blocked');
        nextBtn.setAttribute('aria-disabled', 'true');
        nextBtn.setAttribute('aria-describedby', 'review-readiness-title');
      }
    }
  },

  // "Mark ready for use" on the Review step. While details are missing it
  // points at the list instead of saving.
  markReadyFromReview() {
    const s = this.collectScenarioFromForm();
    const blocked = this.editorClientErrors(s).length || simRules.readiness(s).missing.length;
    if (blocked) {
      const box = document.getElementById('review-readiness');
      if (box) {
        box.focus({ preventScroll: true });
        box.scrollIntoView({ block: 'center' });
      }
      return;
    }
    this.saveScenario('ready');
  },

  // --- Completion, status and live hints ---

  // Step statuses (in words and icons), each step's "complete when" list, the
  // section count, the save state and the timing hints. Runs after every
  // edit (batched to one per frame).
  updateEditorProgress() {
    if (!document.getElementById('form-code')) return;
    this.updateTimingUI();
    let s;
    try { s = this.collectScenarioFromForm(); } catch { return; }
    const sections = simRules.sectionStatus(s);
    const { missing } = simRules.readiness(s);
    let complete = 0;
    for (const sec of sections) {
      if (sec.state === 'complete') complete++;
      const problems = document.getElementById(sec.id)?.querySelectorAll('[aria-invalid="true"]').length || 0;
      // A short status on screen ("2 left"); the full one in the accessible name.
      const left = sec.total - sec.done;
      const status = problems
        ? { cls: 'is-error', icon: 'fa-solid fa-triangle-exclamation', text: `${problems} to fix`, long: `${problems} problem${problems === 1 ? '' : 's'} to fix` }
        : sec.state === 'complete'
          ? { cls: 'is-complete', icon: 'fa-solid fa-circle-check', text: 'Complete' }
          : sec.neededForUse.length
            ? { cls: 'is-needed', icon: 'fa-solid fa-circle-exclamation', text: `${sec.neededForUse.length} left`, long: `${sec.neededForUse.length} detail${sec.neededForUse.length === 1 ? '' : 's'} needed to mark ready` }
            : sec.state === 'partial'
              ? { cls: 'is-partial', icon: 'fa-solid fa-circle-half-stroke', text: `${left} left`, long: `In progress, ${sec.done} of ${sec.total} done` }
              : { cls: 'is-empty', icon: 'fa-regular fa-circle', text: sec.required ? 'Not started' : 'Optional', long: sec.required ? 'Not started' : 'Optional, not started' };
      this.setStepStatus(sec.id, status, sec);
      this.renderStepCriteria(sec);
    }
    const ready = missing.length === 0;
    const live = this.editorMode === 'live';
    this.setStepStatus(this.REVIEW_TAB, ready
      ? { cls: 'is-complete', icon: 'fa-solid fa-circle-check', text: live ? 'Ready for use' : 'Ready to mark ready' }
      : { cls: 'is-needed', icon: 'fa-solid fa-list-check', text: `${missing.length} left`, long: `${missing.length} detail${missing.length === 1 ? '' : 's'} needed to mark ready` });

    const progress = document.getElementById('editor-progress');
    if (progress && progress.dataset.done !== `${complete}`) {
      progress.dataset.done = `${complete}`;
      progress.innerHTML = `<span class="wizard-progress-text"><span class="fig">${complete}</span> of <span class="fig">${sections.length}</span> sections complete</span><span class="wizard-progress-bar" aria-hidden="true"><span style="width:${(complete / sections.length) * 100}%"></span></span>`;
    }
    this.refreshPhaseHeads();
    this.updateCodeHint(s);
    this.updateAspihSummary(s);
    this.updateDebriefHint();
    this.updateSaveState();
  },

  setStepStatus(tabId, status, sec = null) {
    const tab = document.querySelector(`#editor-steps .editor-tab[data-step="${tabId}"]`);
    if (!tab) return;
    const idx = this.EDITOR_TABS.indexOf(tabId);
    const key = `${status.cls}|${status.text}|${status.long || ''}`;
    if (tab.dataset.status !== key) {
      tab.dataset.status = key;
      tab.classList.remove('is-error', 'is-complete', 'is-needed', 'is-partial', 'is-empty');
      tab.classList.add(status.cls);
      tab.querySelector('.step-status').innerHTML = `<i class="${status.icon}" aria-hidden="true"></i> ${esc(status.text)}`;
    }
    // The accessible name keeps the visible name and adds the position.
    tab.setAttribute('aria-label', `Step ${idx + 1} of ${this.EDITOR_TABS.length}: ${this.stepLabel(tabId)}${sec?.required ? ', required' : ''}, ${status.long || status.text}`);
  },

  // "Complete when it has: ✓ Title ○ Summary …": each item jumps to its field.
  renderStepCriteria(sec) {
    const box = document.getElementById(`${sec.id}-criteria`);
    if (!box) return;
    const sig = sec.criteria.map(c => (c.done ? 1 : 0)).join('');
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = `
      <span class="criteria-lead">${sec.state === 'complete' ? '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Complete. It has:' : 'Complete when it has:'}</span>
      <ul class="criteria-list">
        ${sec.criteria.map((c, i) => `
          <li><button type="button" class="criteria-chip${c.done ? ' is-done' : ''}" data-crit="${i}">
            <i class="${c.done ? 'fa-solid fa-circle-check' : 'fa-regular fa-circle'}" aria-hidden="true"></i> ${esc(c.label)}<span class="sr-only">${c.done ? ', done' : ', to do'}</span>
          </button></li>`).join('')}
      </ul>`;
    box.querySelectorAll('[data-crit]').forEach(b => b.addEventListener('click', () => this.goToCriterion(sec.criteria[+b.dataset.crit])));
  },

  goToCriterion(c) {
    if (c.path && this.editorInputFor(c.path)) this.goToEditorField(c.path);
    else if (c.target) this.focusEditorTarget(c.target);
  },

  // Open the step holding a list (outcomes, phases, standards…) and focus its
  // first field, or its Add button when it's empty.
  focusEditorTarget(targetId) {
    const el = document.getElementById(targetId);
    if (!el) return;
    const step = el.closest('.form-tab-group')?.id;
    if (step && step !== this.currentFormTab) this.switchEditorTab(step);
    const field = [...el.querySelectorAll('input:not([type="hidden"]), textarea, select')].find(f => f.offsetParent !== null);
    const add = document.querySelector(`[data-add-for="${targetId}"]`);
    const target = field || add || el;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  },

  // Footer: "Unsaved changes", "Draft saved at 14:05", "Not saved yet".
  updateSaveState() {
    const el = document.getElementById('editor-save-state');
    if (!el) return;
    const dirty = this.isEditorDirty();
    const time = this.lastSavedAt ? this.lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    let html, cls = '';
    if (this.editorSaving) html = '<i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> Saving…';
    else if (dirty) { html = '<i class="fa-solid fa-circle-dot" aria-hidden="true"></i> Unsaved changes'; cls = 'is-dirty'; }
    else if (this.lastSavedAt) { html = `<i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${this.lastSaveKind === 'draft' ? 'Draft saved' : 'Saved'} at ${esc(time)}`; cls = 'is-saved'; }
    else if (document.getElementById('form-scenario-id')?.value) html = 'No unsaved changes';
    else html = 'Not saved yet';
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
      el.className = `save-state ${cls}`;
    }
  },

  // A code another scenario already uses is flagged (not refused: codes are
  // local references, and SimHub doesn't enforce a pattern).
  updateCodeHint(s) {
    const hint = document.getElementById('form-code-dup');
    if (!hint) return;
    const code = String(s.code || '').trim().toLowerCase();
    const other = code && this.allScenarios.find(x => x.id !== s.id && String(x.code || '').trim().toLowerCase() === code);
    hint.hidden = !other;
    if (other) hint.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(other.title || 'Another scenario')} already uses this code. A unique code is easier to find.`;
  },

  updateAspihSummary(s) {
    const el = document.getElementById('aspih-summary');
    if (!el) return;
    const { counts, total, reviewed } = simRules.aspihSummary(s.aspihMapping);
    const text = `${reviewed} of ${total} reviewed · ${counts.met} met · ${counts['needs-work']} needs work · ${counts['not-applicable']} not applicable`;
    if (el.textContent !== text) el.textContent = text;
  },

  // --- Session timing ---
  // Prebrief + scenario + debrief + setup, transitions or breaks = the total
  // session, shown as one figure and a proportional bar. A saved total longer
  // than its parts loads as that buffer. A saved total that's shorter, or
  // missing, is held as saved and explained (never rewritten) until a timing
  // is changed or "Use N min" is chosen.

  readMinutes(id) {
    const el = document.getElementById(id);
    const raw = el?.value.trim();
    if (!el || raw === '') return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  },

  updateTimingUI() {
    const total = document.getElementById('form-totalSessionTime');
    const bufferEl = document.getElementById('form-session-buffer');
    const hint = document.getElementById('session-hint');
    if (!total || !bufferEl || !hint) return;
    const pre = this.readMinutes('form-prebrief-duration');
    const run = this.readMinutes('form-duration');
    const deb = this.readMinutes('form-debriefDuration');
    const sum = (pre || 0) + (run || 0) + (deb || 0);
    const bufferRaw = bufferEl.value.trim();
    const buffer = this.readMinutes('form-session-buffer');
    const badBuffer = bufferRaw !== '' && buffer === null;
    if (!this.timingHold) {
      const next = String(sum + (buffer || 0));
      if (total.value !== next) total.value = next;
    }
    const totalVal = this.readMinutes('form-totalSessionTime');
    const sumEl = document.getElementById('timing-sum');
    if (sumEl) sumEl.textContent = totalVal === null ? '—' : `${totalVal} min`;

    // The bar: each part's share of the session, in its own tone.
    const bar = document.getElementById('timing-bar');
    if (bar) {
      const parts = [['pre', pre || 0], ['run', run || 0], ['deb', deb || 0], ['buf', this.timingHold ? 0 : (buffer || 0)]];
      const whole = parts.reduce((n, [, v]) => n + v, 0);
      const sig = parts.map(([, v]) => v).join(',');
      if (bar.dataset.sig !== sig) {
        bar.dataset.sig = sig;
        bar.innerHTML = whole ? parts.filter(([, v]) => v > 0).map(([k, v]) => `<span class="timing-seg seg-${k}" style="flex: ${v}"></span>`).join('') : '';
      }
    }

    const flagged = total.getAttribute('aria-invalid') === 'true';
    let html = '', warn = false;
    if (badBuffer) {
      html = 'Setup, transitions or breaks must be whole minutes, 0 or more.';
      warn = true;
    } else if (this.timingHold && totalVal === null) {
      html = `No total session time was saved. <button type="button" class="link-btn" id="btn-use-session-total">Use ${sum} min</button>`;
      warn = true;
    } else if (this.timingHold && totalVal !== null && totalVal < sum) {
      html = flagged ? `<button type="button" class="link-btn" id="btn-use-session-total">Use ${sum} min</button>`
        : `The saved total, ${totalVal} min, is shorter than prebrief + scenario + debrief (${sum} min). <button type="button" class="link-btn" id="btn-use-session-total">Use ${sum} min</button>`;
      warn = !flagged;
    } else if (totalVal !== null && totalVal > sum) {
      html = `Includes ${totalVal - sum} min for setup, transitions or breaks.`;
    } else {
      html = 'Prebrief + scenario + debrief, with no extra time.';
    }
    hint.classList.toggle('is-warning', warn);
    if (hint.dataset.html !== html) {
      hint.dataset.html = html;
      hint.innerHTML = html;
      document.getElementById('btn-use-session-total')?.addEventListener('click', () => {
        this.timingHold = false;
        bufferEl.value = '0';
        bufferEl.dispatchEvent(new Event('input', { bubbles: true }));
        bufferEl.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    const note = (id, label, value, field) => {
      const el = document.getElementById(id);
      if (!el) return;
      const text = `${label}: ${value === null ? 'not set' : `${value} min`}, set in Overview & timing.`;
      if (el.dataset.text === text) return;
      el.dataset.text = text;
      el.innerHTML = `<i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(text)} <button type="button" class="link-btn" data-goto="${field}">Change</button>`;
      el.querySelector('[data-goto]').addEventListener('click', () => this.goToEditorField(field));
    };
    note('prebrief-time-note', 'Prebrief time', pre, 'prebrief.duration');
    note('debrief-time-note', 'Debrief time', deb, 'overview.debriefDuration');
  },

  // Timing fields are checked as soon as each is changed, with the reason
  // on the field (the same rules the save applies).
  TIMING_PATHS: ['prebrief.duration', 'overview.duration', 'overview.debriefDuration', 'overview.totalSessionTime',
    'debrief.description.duration', 'debrief.transition.duration', 'debrief.application.duration'],

  validateTimingFields() {
    this.updateTimingUI(); // a worked-out total first takes its new value
    let s;
    try { s = this.collectScenarioFromForm(); } catch { return; }
    const problems = this.editorClientErrors(s).filter(p => this.TIMING_PATHS.includes(p.path));
    for (const path of this.TIMING_PATHS) {
      const input = this.editorInputFor(path);
      if (!input) continue;
      const p = problems.find(x => x.path === path);
      if (p) this.setFieldError(input, p.message);
      else this.clearFieldError(input);
    }
    this.updateTimingUI();
  },

  // "Description 3 + transition 3 + application 4 = 10 min, leaving 20 min
  // of the 30 min debrief for analysis."
  updateDebriefHint() {
    const el = document.getElementById('debrief-hint');
    if (!el) return;
    const d = this.readMinutes('form-debrief-desc-dur'), t = this.readMinutes('form-debrief-transition-dur'), a = this.readMinutes('form-debrief-app-dur');
    const total = this.readMinutes('form-debriefDuration');
    const used = (d || 0) + (t || 0) + (a || 0);
    let text = `Description ${d ?? 0} + transition ${t ?? 0} + application ${a ?? 0} = ${used} min`;
    let warn = false;
    if (total !== null && used > total) { text += `, more than the ${total} min debrief.`; warn = true; }
    else if (total !== null) text += `, leaving ${total - used} min of the ${total} min debrief for analysis.`;
    else text += '.';
    el.classList.toggle('is-warning', warn);
    if (el.textContent !== text) el.textContent = text;
  },

  // --- Field errors ---

  clearEditorErrors() {
    document.querySelectorAll('#scenario-form .field-error').forEach(el => el.remove());
    document.querySelectorAll('#scenario-form [aria-invalid="true"]').forEach(el => {
      el.removeAttribute('aria-invalid');
      const ids = (el.getAttribute('aria-describedby') || '').split(' ').filter(x => x && !x.endsWith('-error'));
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    });
    const box = document.getElementById('editor-errors');
    if (box) { box.hidden = true; box.innerHTML = ''; }
  },

  editorInputFor(path) {
    const id = simRules.FIELDS[path]?.input;
    return id ? document.getElementById(id) : null;
  },

  // The reason under the field, linked with aria-describedby.
  setFieldError(input, message) {
    document.getElementById(`${input.id}-error`)?.remove();
    input.setAttribute('aria-invalid', 'true');
    const msg = document.createElement('p');
    msg.className = 'field-error';
    msg.id = `${input.id}-error`;
    msg.innerHTML = '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ';
    msg.append(message);
    (input.closest('.form-group') || input.parentElement).appendChild(msg);
    const ids = (input.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== msg.id);
    input.setAttribute('aria-describedby', [...ids, msg.id].join(' '));
  },

  // Mark each field, list every problem in a summary at the top of the form,
  // then open the first problem's step and focus its field.
  showEditorErrors(errors, { title, offerDraft = false } = {}) {
    this.clearEditorErrors();
    const box = document.getElementById('editor-errors');
    errors.forEach(err => {
      const input = this.editorInputFor(err.path);
      if (input) this.setFieldError(input, err.message);
    });
    if (box) {
      const heading = title || (errors.length === 1 ? 'One thing to fix before saving' : `${errors.length} things to fix before saving`);
      box.innerHTML = `
        <p class="editor-errors-title"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${esc(heading)}</p>
        <ul>${errors.map(e => `<li>${this.editorInputFor(e.path) ? `<button type="button" class="link-btn" data-goto="${esc(e.path)}">${esc(e.message)}</button>` : esc(e.message)}</li>`).join('')}</ul>
        ${offerDraft ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-errors-save-draft"><i class="fa-regular fa-floppy-disk" aria-hidden="true"></i> Save as a draft instead</button>` : ''}`;
      box.hidden = false;
      box.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => this.goToEditorField(b.dataset.goto)));
      document.getElementById('btn-errors-save-draft')?.addEventListener('click', () => this.saveScenario('draft', { stay: true }));
    }
    this.updateEditorProgress();
    const first = errors.find(e => this.editorInputFor(e.path));
    if (first) this.goToEditorField(first.path);
    else box?.focus();
  },

  goToEditorField(path) {
    const step = simRules.FIELDS[path]?.step;
    if (step && step !== this.currentFormTab) this.switchEditorTab(step);
    const input = this.editorInputFor(path);
    if (input) {
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'center' });
    }
  },

  // A field the author edits loses its error straight away.
  clearFieldError(input) {
    if (input?.getAttribute?.('aria-invalid') !== 'true') return;
    document.getElementById(`${input.id}-error`)?.remove();
    input.removeAttribute('aria-invalid');
    const ids = (input.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== `${input.id}-error`);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
    const path = Object.keys(simRules.FIELDS).find(k => simRules.FIELDS[k].input === input.id);
    const box = document.getElementById('editor-errors');
    box?.querySelector(`[data-goto="${CSS.escape(path || '')}"]`)?.closest('li')?.remove();
    if (box && !box.querySelector('li')) { box.hidden = true; box.innerHTML = ''; }
  },

  // Textareas grow with their content (CSS field-sizing where supported).
  autoGrow(el) {
    if (this.fieldSizing === undefined) this.fieldSizing = !!window.CSS?.supports?.('field-sizing', 'content');
    if (this.fieldSizing || !el || el.offsetParent === null) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  },

  // --- Repeaters ---
  // Lists of rows (outcomes, handovers, roles…). Every field has a visible
  // label tied to it. Empty lists show only their "Add …" button.

  // A labelled field with a unique id. `control` is one input, textarea or
  // select without an id.
  rowField(label, control, cls = '') {
    const id = `fld-${++this._fieldSeq}`;
    return `<div class="form-group${cls ? ` ${cls}` : ''}"><label for="${id}">${label}</label>${control.replace(/^(\s*<(?:input|textarea|select))/, `$1 id="${id}"`)}</div>`;
  },

  repeaterRow(containerId, layout, noun, inner) {
    const container = document.getElementById(containerId);
    const row = document.createElement('div');
    row.className = `repeater-card ${layout}`;
    row.innerHTML = `<button type="button" class="icon-btn danger repeater-remove" aria-label="Remove this ${noun}" title="Remove"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>${inner}`;
    container.appendChild(row);
    return row;
  },

  ROW_ADDERS: {
    tech: 'addTechOutcomeRow', nontech: 'addNonTechOutcomeRow', sbar: 'addSbarRow', facilitator: 'addFacilitatorRow',
    actor: 'addActorRow', equipment: 'addEquipmentRow', medication: 'addMedicationRow', analysis: 'addDebriefAnalysisRow', version: 'addVersionRow'
  },

  addRowFromButton(kind) {
    const row = this[this.ROW_ADDERS[kind]]?.();
    row?.querySelector('input, textarea, select')?.focus();
  },

  // Remove a row and put focus somewhere sensible: the next row, else the
  // previous one, else the list's Add button.
  removeRepeaterRow(btn) {
    const row = btn.closest('.repeater-card');
    const list = row.parentElement;
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    const target = next?.querySelector('input, textarea, select') || document.querySelector(`[data-add-for="${list.id}"]`);
    target?.focus();
    this.editorAnnounce('Removed.');
  },

  addTechOutcomeRow(outcome = '', mapping = '') {
    return this.repeaterRow('tech-outcomes-repeater', 'row-wide-narrow', 'outcome', `
      ${this.rowField('Outcome', `<textarea class="tech-outcome-desc auto-grow" rows="1" placeholder="Something the learner will do, e.g. Recognise and treat acute PE">${esc(outcome)}</textarea>`)}
      ${this.rowField('Curriculum mapping', `<input type="text" class="tech-outcome-map" value="${esc(mapping)}" placeholder="e.g. MBChB Y5 Acute Care">`)}`);
  },

  addNonTechOutcomeRow(outcome = '', mapping = '') {
    return this.repeaterRow('nontech-outcomes-repeater', 'row-wide-narrow', 'outcome', `
      ${this.rowField('Outcome', `<textarea class="nontech-outcome-desc auto-grow" rows="1" placeholder="e.g. Deliver a structured SBAR handover">${esc(outcome)}</textarea>`)}
      ${this.rowField('Framework / domain', `<input type="text" class="nontech-outcome-map" value="${esc(mapping)}" placeholder="e.g. ANTS – Communication">`)}`);
  },

  addSbarRow(role = '', situation = '', background = '', assessment = '', recommendation = '') {
    return this.repeaterRow('sbar-repeater', '', 'handover', `
      ${this.rowField('Role receiving the handover', `<input type="text" class="sbar-role" value="${esc(role)}" placeholder="e.g. FY1 doctor">`, 'w-lg')}
      <div class="form-row-2">
        ${this.rowField('S — Situation', `<textarea class="sbar-s auto-grow" rows="2" placeholder="Who, what and where">${esc(situation)}</textarea>`)}
        ${this.rowField('B — Background', `<textarea class="sbar-b auto-grow" rows="2" placeholder="History and context">${esc(background)}</textarea>`)}
        ${this.rowField('A — Assessment', `<textarea class="sbar-a auto-grow" rows="2" placeholder="Current concerns and observations">${esc(assessment)}</textarea>`)}
        ${this.rowField('R — Recommendation', `<textarea class="sbar-r auto-grow" rows="2" placeholder="What is being asked of the learner">${esc(recommendation)}</textarea>`)}
      </div>`);
  },

  addFacilitatorRow(role = '', responsibilities = '', required = 'Essential') {
    return this.repeaterRow('facilitators-repeater', 'row-role', 'facilitator', `
      ${this.rowField('Faculty role', `<input type="text" class="fac-role" value="${esc(role)}" placeholder="e.g. Control room technician">`)}
      ${this.rowField('Responsibilities', `<textarea class="fac-resp auto-grow" rows="1" placeholder="What they do before and during the scenario">${esc(responsibilities)}</textarea>`)}
      ${this.rowField('Required?', `<select class="fac-req">
          <option value="Essential" ${required === 'Essential' ? 'selected' : ''}>Essential</option>
          <option value="Desirable" ${required === 'Desirable' ? 'selected' : ''}>Desirable</option>
          ${required === '' ? '<option value="" selected>Not set</option>' : ''}
        </select>`)}`);
  },

  addActorRow(role = '', purpose = '', script = '') {
    return this.repeaterRow('actors-repeater', 'form-row-2', 'role', `
      ${this.rowField('Role', `<input type="text" class="actor-role" value="${esc(role)}" placeholder="e.g. Ward nurse, relative">`)}
      ${this.rowField('Purpose in the scenario', `<textarea class="actor-purpose auto-grow" rows="1" placeholder="e.g. Gives a rescue prompt if PE is missed">${esc(purpose)}</textarea>`)}
      ${this.rowField('Key script, behaviours and prompt cues', `<textarea class="actor-script auto-grow" rows="2" placeholder="Lines they deliver and when">${esc(script)}</textarea>`, 'span-all')}`);
  },

  EQUIPMENT_CATEGORIES: [['Airway / Breathing', 'Airway / Breathing'], ['Circulation', 'Circulation'], ['Diagnostics', 'Diagnostics'], ['Personal Protective Equipment', 'PPE'], ['Other / Misc', 'Other / Misc']],

  addEquipmentRow(category = 'Airway / Breathing', item = '', qty = '1') {
    // A saved category outside the list is kept as its own option.
    const known = this.EQUIPMENT_CATEGORIES.some(([v]) => v === category);
    return this.repeaterRow('equipment-repeater', 'row-equipment', 'item', `
      ${this.rowField('Category', `<select class="equip-cat">
          ${this.EQUIPMENT_CATEGORIES.map(([v, label]) => `<option value="${esc(v)}" ${category === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}
          ${known ? '' : `<option value="${esc(category)}" selected>${esc(category || 'Not set')}</option>`}
        </select>`)}
      ${this.rowField('Item', `<input type="text" class="equip-item" value="${esc(item)}" placeholder="e.g. Non-rebreathe mask">`)}
      ${this.rowField('Qty / notes', `<input type="text" class="equip-qty" value="${esc(qty)}" placeholder="e.g. 1, reservoir intact">`)}`);
  },

  addMedicationRow(drug = '', route = '', strength = '', notes = '') {
    return this.repeaterRow('medications-repeater', 'row-medication', 'medication', `
      ${this.rowField('Drug', `<input type="text" class="med-drug" value="${esc(drug)}" placeholder="e.g. Enoxaparin">`)}
      ${this.rowField('Route', `<input type="text" class="med-route" value="${esc(route)}" placeholder="e.g. SC, IV, PO">`)}
      ${this.rowField('Strength presented', `<input type="text" class="med-strength" value="${esc(strength)}" placeholder="e.g. 40 mg / 0.4 mL">`)}
      ${this.rowField('Notes', `<textarea class="med-notes auto-grow" rows="1" placeholder="e.g. Check weight and allergies first">${esc(notes)}</textarea>`, 'span-all')}`);
  },

  addDebriefAnalysisRow(point = '', focus = '', question = '') {
    const options = simRules.ANALYSIS_FOCUS;
    const known = !focus || options.includes(focus);
    return this.repeaterRow('debrief-analysis-repeater', 'form-row-2', 'question', `
      ${this.rowField('Learning point / outcome link', `<input type="text" class="debrief-analysis-point" value="${esc(point)}" placeholder="e.g. Early recognition of VTE">`)}
      ${this.rowField('Focus', `<select class="debrief-analysis-focus">
          <option value="" ${focus ? '' : 'selected'}>Not set</option>
          ${options.map(v => `<option value="${esc(v)}" ${focus === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
          ${known ? '' : `<option value="${esc(focus)}" selected>${esc(focus)}</option>`}
        </select>`)}
      ${this.rowField('Suggested question or script', `<textarea class="debrief-analysis-question auto-grow" rows="2" placeholder="Why do you think that happened? What was the team weighing up?">${esc(question)}</textarea>`, 'span-all')}`);
  },

  addVersionRow(version = '', date = '', author = '', change = '') {
    return this.repeaterRow('history-repeater', 'row-version', 'version', `
      ${this.rowField('Version', `<input type="text" class="hist-ver" value="${esc(version)}" placeholder="e.g. 1.1">`)}
      ${this.rowField('Date', `<input type="text" class="hist-date" value="${esc(date)}" placeholder="YYYY-MM-DD">`)}
      ${this.rowField('Author', `<input type="text" class="hist-auth" value="${esc(author)}" placeholder="e.g. Dr Smith">`)}
      ${this.rowField('Summary of changes', `<textarea class="hist-change auto-grow" rows="1" placeholder="e.g. Updated observations in phase 2">${esc(change)}</textarea>`)}`);
  },

  // --- Progression phases ---
  // One phase is edited at a time. A strip of tabs (P1 · duration · name ·
  // observations) above the editor picks the phase; the panel below holds
  // its fields in the order an author thinks of them: basics, the patient,
  // what learners do, then the manikin, folded away. Phases move earlier and
  // later, duplicate, and delete with Undo, without losing anything typed
  // (panels move as they are; a duplicate is built from the collected data).

  MAX_PHASES: 20,

  PHASE_SUBS: {
    inv: {
      list: '.phase-investigations-repeater', noun: 'investigation',
      a: { cls: 'inv-name', label: 'Investigation', key: 'name', ph: 'e.g. 12-lead ECG, ABG on air' },
      b: { cls: 'inv-result', label: 'Result given to learners', key: 'result', ph: 'e.g. Sinus tachycardia, rate 118' }
    },
    act: {
      list: '.phase-actions-repeater', noun: 'expected action',
      a: { cls: 'act-role', label: 'Who', key: 'role', ph: 'e.g. Lead, Team', narrow: true },
      b: { cls: 'act-desc', label: 'Expected action', key: 'action', ph: 'e.g. Recognises hypoxia and starts high-flow oxygen' }
    },
    cue: {
      list: '.phase-cues-repeater', noun: 'rescue prompt',
      a: { cls: 'cue-cond', label: 'When', key: 'condition', ph: 'e.g. If no oxygen by 5 minutes' },
      b: { cls: 'cue-prompt', label: 'Prompt or cue', key: 'cue', ph: 'e.g. Nurse asks: “Should I put some oxygen on?”' }
    }
  },

  phaseCardHtml(p, uid) {
    const id = (k) => `${uid}-${k}`;
    const pres = p.patientPresentation || {};
    const hasPres = ['appearance', 'mood', 'communication', 'keyLines'].some(k => String(pres[k] ?? '').trim());
    const v = p.vitals || {};
    const vital = (key, label, unit, ph, dot) => `
          <div class="form-group vital-field">
            <label for="${id(`v-${key}`)}"><span class="vital-dot ${dot}" aria-hidden="true"></span>${label}${unit ? ` <span class="unit-hint">${unit}</span>` : ''}</label>
            <input type="text" id="${id(`v-${key}`)}" class="phase-vital-${key}" value="${esc(v[key] || '')}" placeholder="${ph}">
          </div>`;
    const sub = (kind, title, addLabel, extra = '', icon = '') => `
        <div class="phase-sub is-empty" data-sub="${kind}">
          <h5 class="block-title ${extra}">${icon ? `<i class="fa-solid ${icon}" aria-hidden="true"></i> ` : ''}${title}</h5>
          <div class="${this.PHASE_SUBS[kind].list.slice(1)}"></div>
          <button type="button" class="add-prompt" data-phase-add="${kind}"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${addLabel}</button>
        </div>`;
    return `
      <div class="phase-panel-head">
        <div class="phase-panel-heading">
          <span class="phase-panel-pos">Phase 1 of 1</span>
          <h3 class="phase-panel-title" id="${id('title')}" tabindex="-1"></h3>
        </div>
        <div class="phase-tools">
          <button type="button" class="icon-btn" data-phase-act="up" title="Move earlier"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>
          <button type="button" class="icon-btn" data-phase-act="down" title="Move later"><i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
          <button type="button" class="icon-btn" data-phase-act="copy" title="Duplicate"><i class="fa-regular fa-clone" aria-hidden="true"></i></button>
          <button type="button" class="icon-btn danger" data-phase-act="delete" title="Delete"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
        </div>
      </div>
      <div class="phase-body">
        <div class="field-row">
          <div class="form-group grow">
            <label for="${id('name')}">Phase name</label>
            <input type="text" id="${id('name')}" class="phase-name-input" value="${esc(p.phaseName || '')}" placeholder="e.g. Baseline, Deterioration, Resolution">
          </div>
          <div class="form-group w-sm">
            <label for="${id('dur')}">Expected duration</label>
            <input type="text" id="${id('dur')}" class="phase-duration-input" value="${esc(p.duration || '')}" placeholder="e.g. 3–5 min">
          </div>
        </div>
        <div class="form-group">
          <label for="${id('trigger')}">Entry trigger</label>
          <textarea id="${id('trigger')}" class="phase-trigger-input auto-grow" rows="1" placeholder="What moves the scenario into this phase, e.g. scenario starts, oxygen applied">${esc(p.trigger || '')}</textarea>
        </div>
        <h4 class="phase-section-title">Patient</h4>
        <fieldset class="phase-vitals">
          <legend class="subhead">Target observations</legend>
          <div class="vitals-inputs">
            ${vital('hr', 'HR', 'bpm', '100', 'vital-hr')}
            ${vital('rr', 'RR', '/min', '24', 'vital-rr')}
            ${vital('spo2', 'SpO₂', '%', '91', 'vital-spo2')}
            ${vital('bp', 'BP', 'mmHg', '120/80', 'vital-bp')}
            ${vital('temp', 'Temp', '°C', '37.2', 'vital-temp')}
            ${vital('gcs', 'GCS / AVPU', '', 'A / 15', 'vital-gcs')}
          </div>
        </fieldset>
        <div class="phase-sub${hasPres ? '' : ' is-empty'}" data-sub="pres">
          <h5 class="block-title">Patient presentation</h5>
          <div class="phase-pres-fields"${hasPres ? '' : ' hidden'}>
            <div class="form-group">
              <label for="${id('appearance')}">Appearance &amp; body language</label>
              <textarea id="${id('appearance')}" class="phase-pres-appearance auto-grow" rows="1" placeholder="e.g. Clutching chest, sweaty">${esc(pres.appearance || '')}</textarea>
            </div>
            <div class="form-row-2">
              <div class="form-group">
                <label for="${id('mood')}">Mood / affect</label>
                <input type="text" id="${id('mood')}" class="phase-pres-mood" value="${esc(pres.mood || '')}" placeholder="e.g. Anxious, cooperative">
              </div>
              <div class="form-group">
                <label for="${id('comm')}">Communication</label>
                <input type="text" id="${id('comm')}" class="phase-pres-comm" value="${esc(pres.communication || '')}" placeholder="e.g. Short sentences">
              </div>
            </div>
            <div class="form-group">
              <label for="${id('lines')}">Scripted patient lines</label>
              <textarea id="${id('lines')}" class="phase-pres-lines auto-grow" rows="2" placeholder="What the patient says, e.g. “It hurts when I breathe in.”">${esc(pres.keyLines || '')}</textarea>
            </div>
          </div>
          <button type="button" class="add-prompt" data-phase-add="pres"${hasPres ? ' hidden' : ''}><i class="fa-solid fa-plus" aria-hidden="true"></i> Add patient presentation</button>
        </div>
        <h4 class="phase-section-title">Learners</h4>
        ${sub('inv', 'Investigations available', 'Add investigation', '', 'fa-vial')}
        ${sub('act', 'Expected learner actions', 'Add expected action', 'is-success', 'fa-check')}
        ${sub('cue', 'Rescue prompts &amp; cues', 'Add rescue prompt', 'is-warning', 'fa-life-ring')}
        ${this.phaseManikinHtml(p, uid)}
      </div>
      <div class="phase-panel-foot">
        <button type="button" class="btn btn-ghost btn-sm phase-go" data-phase-go="prev"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> <span class="phase-go-text"></span></button>
        <button type="button" class="btn btn-secondary btn-sm phase-go" data-phase-go="next"><span class="phase-go-text"></span> <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
        <button type="button" class="add-prompt phase-go-add" data-phase-new><i class="fa-solid fa-plus" aria-hidden="true"></i> Add another phase</button>
      </div>`;
  },

  addPhaseRow(phaseData = null, { expanded = false, after = null, focus = false } = {}) {
    const list = document.getElementById('phases-repeater');
    if (!list) return null;
    if (list.children.length >= this.MAX_PHASES) {
      app.showToast(`A scenario can have up to ${this.MAX_PHASES} phases.`, 'error');
      return null;
    }
    const p = phaseData || {
      phaseName: `Phase ${list.children.length + 1}`, trigger: '', duration: '',
      vitals: {}, patientPresentation: {}, investigations: [], expectedActions: [], cues: []
    };
    const uid = `ph${++this._fieldSeq}`;
    const card = document.createElement('section');
    card.className = 'phase-editor';
    card.id = uid;
    card.dataset.uid = uid;
    card.setAttribute('role', 'tabpanel');
    card.setAttribute('aria-labelledby', `${uid}-tab`);
    card.hidden = true;
    card.innerHTML = this.phaseCardHtml(p, uid);
    (p.investigations || []).forEach(x => this.addPhaseSubRow(card, 'inv', x));
    (p.expectedActions || []).forEach(x => this.addPhaseSubRow(card, 'act', x));
    (p.cues || []).forEach(x => this.addPhaseSubRow(card, 'cue', x));
    if (after) after.after(card);
    else list.appendChild(card);
    // The Manikin panel says what the observations will set, as they're typed.
    const refresh = (e) => { if (e.target.closest('.phase-vitals, .phase-manikin')) this.refreshPhaseManikin(card); };
    card.addEventListener('input', refresh);
    card.addEventListener('change', refresh);
    // Opening or closing the Manikin section does the same in every phase,
    // so it stays as the author left it when they move between phases.
    card.addEventListener('toggle', (e) => {
      if (!e.target.matches('.phase-manikin')) return;
      this._phaseMkOpen = e.target.open;
      this.phaseCards().forEach(c => { const d = c.querySelector('.phase-manikin'); if (d && d.open !== e.target.open) d.open = e.target.open; });
    }, true);
    if (this._phaseMkOpen) card.querySelector('.phase-manikin').open = true;
    this.refreshPhaseManikin(card);
    if (expanded || !this._phaseSel) this._phaseSel = uid;
    this.renumberPhases();
    if (focus) card.querySelector('.phase-name-input').focus();
    return card;
  },

  // One labelled two-field row in a phase (investigation, expected action or
  // rescue prompt). Class names are what collectPhase() reads.
  addPhaseSubRow(card, kind, data = {}, focus = false) {
    const def = this.PHASE_SUBS[kind];
    const list = card.querySelector(def.list);
    const n = ++this._fieldSeq;
    const row = document.createElement('div');
    row.className = `sub-row sub-row-${kind}`;
    row.innerHTML = `
      <div class="form-group sub-a${def.a.narrow ? ' is-narrow' : ''}">
        <label for="sr${n}a">${def.a.label}</label>
        <input type="text" id="sr${n}a" class="${def.a.cls}" value="${esc(data[def.a.key] || '')}" placeholder="${esc(def.a.ph)}">
      </div>
      <div class="form-group sub-b">
        <label for="sr${n}b">${def.b.label}</label>
        <textarea id="sr${n}b" class="${def.b.cls} auto-grow" rows="1" placeholder="${esc(def.b.ph)}">${esc(data[def.b.key] || '')}</textarea>
      </div>
      <button type="button" class="icon-btn sub-row-remove" data-phase-remove aria-label="Remove this ${def.noun}" title="Remove"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`;
    list.appendChild(row);
    list.closest('.phase-sub').classList.remove('is-empty');
    if (focus) {
      row.querySelector('input').focus();
      row.querySelectorAll('textarea.auto-grow').forEach(t => this.autoGrow(t));
    }
    return row;
  },

  // Show one phase. With { focus: 'tab' } its tab takes focus (arrow keys
  // in the strip); with { focus: 'title' } its heading does, aligned under
  // the top bar (Previous / Next phase at the foot of a long phase).
  selectPhase(card, { focus = null } = {}) {
    if (!card) return;
    this._phaseSel = card.dataset.uid;
    this.refreshPhaseHeads();
    card.querySelectorAll('textarea.auto-grow').forEach(t => this.autoGrow(t));
    if (focus === 'tab') document.getElementById(`${card.dataset.uid}-tab`)?.focus();
    if (focus === 'title') {
      const rail = document.getElementById('phase-rail-wrap');
      const top = rail?.getBoundingClientRect().top ?? 0;
      if (top < 0 || top > window.innerHeight / 3) rail?.scrollIntoView({ block: 'start' });
      card.querySelector('.phase-panel-title').focus({ preventScroll: true });
    }
  },

  selectedPhase() {
    const cards = this.phaseCards();
    return cards.find(c => c.dataset.uid === this._phaseSel) || cards[0] || null;
  },

  collectPhase(card) {
    const val = (sel) => card.querySelector(sel)?.value ?? '';
    const rows = (sel, a, b) => [...card.querySelectorAll(`${sel} > .sub-row`)].map(r => ({
      [a[0]]: r.querySelector(`.${a[1]}`).value,
      [b[0]]: r.querySelector(`.${b[1]}`).value
    }));
    return {
      phaseName: val('.phase-name-input'),
      trigger: val('.phase-trigger-input'),
      duration: val('.phase-duration-input'),
      vitals: {
        hr: val('.phase-vital-hr'), rr: val('.phase-vital-rr'), spo2: val('.phase-vital-spo2'),
        bp: val('.phase-vital-bp'), temp: val('.phase-vital-temp'), gcs: val('.phase-vital-gcs')
      },
      patientPresentation: {
        appearance: val('.phase-pres-appearance'), mood: val('.phase-pres-mood'),
        communication: val('.phase-pres-comm'), keyLines: val('.phase-pres-lines')
      },
      investigations: rows('.phase-investigations-repeater', ['name', 'inv-name'], ['result', 'inv-result']),
      expectedActions: rows('.phase-actions-repeater', ['role', 'act-role'], ['action', 'act-desc']),
      cues: rows('.phase-cues-repeater', ['condition', 'cue-cond'], ['cue', 'cue-prompt']),
      manikin: this.collectPhaseManikin(card)
    };
  },

  phaseCards() {
    return [...document.querySelectorAll('#phases-repeater > .phase-editor')];
  },

  // Edge buttons, the empty state, the tab strip and every phase's heading.
  renumberPhases() {
    const cards = this.phaseCards();
    cards.forEach((card, i) => {
      card.querySelector('[data-phase-act="up"]').disabled = i === 0;
      card.querySelector('[data-phase-act="down"]').disabled = i === cards.length - 1;
    });
    const empty = document.getElementById('phases-empty');
    if (empty) empty.hidden = cards.length > 0;
    const rail = document.getElementById('phase-rail-wrap');
    if (rail) rail.hidden = cards.length === 0;
    const add = document.getElementById('phase-add-btn');
    if (add) add.disabled = cards.length >= this.MAX_PHASES;
    this.refreshPhaseHeads();
  },

  // One tab per phase, in order: "P1 · 3–5 min", the name and its target
  // observations. Tabs are kept and updated in place, never rebuilt, so
  // typing doesn't disturb them.
  syncPhaseTabs(cards) {
    const strip = document.getElementById('phase-rail');
    if (!strip) return [];
    const tabs = cards.map(card => {
      const uid = card.dataset.uid;
      let tab = document.getElementById(`${uid}-tab`);
      if (!tab) {
        tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'phase-tab';
        tab.id = `${uid}-tab`;
        tab.dataset.phaseTab = uid;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', uid);
        tab.innerHTML = `
          <span class="phase-tab-top"><span class="phase-index"></span><span class="phase-tab-dur"></span><span class="phase-tab-flag"></span></span>
          <span class="phase-tab-name"></span>
          <span class="phase-tab-obs"></span>`;
      }
      return tab;
    });
    tabs.forEach((tab, i) => { if (strip.children[i] !== tab) strip.insertBefore(tab, strip.children[i] || null); });
    while (strip.children.length > tabs.length) strip.lastElementChild.remove();
    return tabs;
  },

  refreshPhaseHeads() {
    const cards = this.phaseCards();
    const tabs = this.syncPhaseTabs(cards);
    const current = this.selectedPhase();
    const sums = cards.map(card => simRules.phaseSummary(this.collectPhase(card)));
    // "Phase 2 - Deterioration" reads "Deterioration" beside its P2.
    const names = sums.map((sum, i) => vitals.phaseLabel({ phaseName: sum.name }, i));
    const set = (el, html) => { if (el && el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } };
    cards.forEach((card, i) => {
      const sum = sums[i];
      const name = names[i];
      const on = card === current;
      const problem = card.dataset.mkProblem === 'error';
      card.hidden = !on;
      const tab = tabs[i];
      if (tab) {
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
        tab.classList.toggle('is-current', on);
        set(tab.querySelector('.phase-index'), `P${i + 1}`);
        set(tab.querySelector('.phase-tab-dur'), sum.duration ? esc(sum.duration) : '');
        set(tab.querySelector('.phase-tab-flag'), problem ? '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span class="sr-only">, has manikin settings to fix</span>' : '');
        set(tab.querySelector('.phase-tab-name'), esc(name));
        set(tab.querySelector('.phase-tab-obs'), sum.observations ? esc(sum.observations) : '<span class="muted">No observations yet</span>');
        tab.title = sum.observations ? `${name}: ${sum.observations}` : name;
      }
      set(card.querySelector('.phase-panel-pos'), `Phase ${i + 1} of ${cards.length}`);
      set(card.querySelector('.phase-panel-title'), esc(name));
      const label = (act, text) => card.querySelector(`[data-phase-act="${act}"]`).setAttribute('aria-label', text);
      label('up', `Move ${name} earlier`);
      label('down', `Move ${name} later`);
      label('copy', `Duplicate ${name}`);
      label('delete', `Delete ${name}`);
      // Foot: back to the phase before, on to the next, or add one.
      const prev = card.querySelector('[data-phase-go="prev"]');
      const next = card.querySelector('[data-phase-go="next"]');
      prev.hidden = i === 0;
      next.hidden = i === cards.length - 1;
      card.querySelector('.phase-go-add').hidden = i < cards.length - 1 || cards.length >= this.MAX_PHASES;
      if (i > 0) set(prev.querySelector('.phase-go-text'), `<span class="phase-go-dir">Previous phase<span class="phase-go-colon">:</span></span> P${i} ${esc(names[i - 1])}`);
      if (i < cards.length - 1) set(next.querySelector('.phase-go-text'), `<span class="phase-go-dir">Next phase<span class="phase-go-colon">:</span></span> P${i + 2} ${esc(names[i + 1])}`);
    });
  },

  phaseName(card) {
    return card.querySelector('.phase-panel-title').textContent;
  },

  movePhase(card, dir) {
    const sibling = dir < 0 ? card.previousElementSibling : card.nextElementSibling;
    if (!sibling) return;
    if (dir < 0) sibling.before(card);
    else sibling.after(card);
    this.renumberPhases();
    const own = card.querySelector(`[data-phase-act="${dir < 0 ? 'up' : 'down'}"]`);
    (own.disabled ? card.querySelector(`[data-phase-act="${dir < 0 ? 'down' : 'up'}"]`) : own).focus();
    const cards = this.phaseCards();
    this.editorAnnounce(`${this.phaseName(card)} moved to position ${cards.indexOf(card) + 1} of ${cards.length}.`);
    this.queueEditorProgress?.();
  },

  duplicatePhase(card) {
    const copy = this.addPhaseRow(simRules.copyPhase(this.collectPhase(card)), { after: card, expanded: true });
    if (!copy) return;
    copy.querySelector('.phase-name-input').focus();
    this.editorAnnounce(`Duplicated as ${this.phaseName(copy)}.`);
    this.queueEditorProgress?.();
  },

  // Deleting a phase is immediate, with Undo in the notification. The phase
  // after it (or before, for the last) is shown in its place.
  deletePhase(card) {
    const list = card.parentElement;
    const index = this.phaseCards().indexOf(card);
    const name = this.phaseName(card);
    const build = this.editorBuildId;
    const next = card.nextElementSibling || card.previousElementSibling;
    card.remove();
    if (next) this._phaseSel = next.dataset.uid;
    this.renumberPhases();
    (next ? document.getElementById(`${next.dataset.uid}-tab`) : document.querySelector('#phases-empty [data-phase-new]'))?.focus();
    this.queueEditorProgress?.();
    app.showToast(`Deleted ${name}.`, 'success', 8000, {
      label: 'Undo',
      onClick: () => {
        if (this.editorBuildId !== build || !list.isConnected) return;
        list.insertBefore(card, list.children[index] || null);
        this.renumberPhases();
        this.selectPhase(card, { focus: 'tab' });
        this.editorAnnounce(`Restored ${name}.`);
        this.queueEditorProgress?.();
      }
    });
  },

  // Arrow keys move along the phase tabs (and show each phase), Home and End
  // jump to the first and last.
  handlePhaseTabKey(e) {
    const tab = e.target.closest?.('[data-phase-tab]');
    if (!tab) return;
    const cards = this.phaseCards();
    const i = cards.findIndex(c => c.dataset.uid === tab.dataset.phaseTab);
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: cards.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    this.selectPhase(cards[Math.max(0, Math.min(cards.length - 1, to))], { focus: 'tab' });
  },

  // Clicks inside the progression step: pick a phase, go to the previous or
  // next one, move, duplicate, delete, add and remove rows, start an outline.
  handlePhaseClick(e) {
    const t = e.target;
    const tab = t.closest('[data-phase-tab]');
    if (tab) {
      this.selectPhase(document.getElementById(tab.dataset.phaseTab));
      return true;
    }
    const card = t.closest('.phase-editor');
    const go = t.closest('[data-phase-go]');
    if (go && card) {
      this.selectPhase(go.dataset.phaseGo === 'prev' ? card.previousElementSibling : card.nextElementSibling, { focus: 'title' });
      return true;
    }
    const act = t.closest('[data-phase-act]');
    if (act && card) {
      const kind = act.dataset.phaseAct;
      if (kind === 'up') this.movePhase(card, -1);
      else if (kind === 'down') this.movePhase(card, 1);
      else if (kind === 'copy') this.duplicatePhase(card);
      else if (kind === 'delete') this.deletePhase(card);
      return true;
    }
    const add = t.closest('[data-phase-add]');
    if (add && card) {
      if (add.dataset.phaseAdd === 'pres') {
        const sub = add.closest('.phase-sub');
        sub.classList.remove('is-empty');
        sub.querySelector('.phase-pres-fields').hidden = false;
        add.hidden = true;
        sub.querySelector('textarea, input').focus();
      } else this.addPhaseSubRow(card, add.dataset.phaseAdd, {}, true);
      return true;
    }
    const remove = t.closest('[data-phase-remove]');
    if (remove) {
      const row = remove.closest('.sub-row');
      const list = row.parentElement;
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!list.children.length) list.closest('.phase-sub').classList.add('is-empty');
      (next?.querySelector('input') || list.closest('.phase-sub').querySelector('[data-phase-add]')).focus();
      this.editorAnnounce('Removed.');
      return true;
    }
    if (t.closest('[data-phase-new]')) {
      const fresh = this.addPhaseRow(null, { expanded: true });
      if (fresh) this.selectPhase(fresh, { focus: 'title' });
      fresh?.querySelector('.phase-name-input').focus();
      return true;
    }
    if (t.closest('[data-phase-outline]')) {
      simRules.structureTemplate().progression.forEach(p => this.addPhaseRow(p));
      this.selectPhase(this.phaseCards()[0], { focus: 'tab' });
      return true;
    }
    return false;
  },

  // --- ASPiH standards ---
  // One row per standard: an explicit state (Not reviewed, Met, Needs work,
  // Not applicable) and its own evidence or notes. Saved answers are shown
  // as they were saved; older ones are explained, not changed.

  ASPIH_ICONS: { 'not-reviewed': 'fa-regular fa-circle-question', met: 'fa-solid fa-circle-check', 'needs-work': 'fa-solid fa-triangle-exclamation', 'not-applicable': 'fa-solid fa-circle-minus' },

  aspihItemHtml(e, i) {
    const name = `aspih-${i}`;
    const hints = [
      e.legacy ? `Saved before review states were added, from the earlier “Met” tick box (${e.assessment === 'met' ? 'ticked' : 'not ticked'}). Check it and choose a state.` : '',
      e.genericEvidence ? 'This is the general text earlier versions filled in for every standard. Replace it with evidence for this standard.' : ''
    ].filter(Boolean);
    return `
      <fieldset class="aspih-item" data-domain="${esc(e.domain)}">
        <legend class="aspih-domain">${esc(e.domain)}${e.standard ? '' : ' <span class="badge badge-neutral">Added outside the editor</span>'}</legend>
        <div class="aspih-states">
          ${simRules.ASPIH_STATES.map(st => `
            <label class="aspih-state is-${st.value}">
              <input type="radio" name="${name}" value="${st.value}" ${e.assessment === st.value ? 'checked' : ''}>
              <span><i class="${this.ASPIH_ICONS[st.value]}" aria-hidden="true"></i> ${st.label}</span>
            </label>`).join('')}
        </div>
        <div class="form-group aspih-notes-group">
          <label for="${name}-notes">Evidence or notes</label>
          <textarea id="${name}-notes" class="aspih-notes auto-grow" rows="1" placeholder="${esc(e.prompt || 'How this scenario covers the standard, or what still needs work.')}"${hints.length ? ` aria-describedby="${name}-hint"` : ''}>${esc(e.notes)}</textarea>
          ${hints.length ? `<p class="form-help is-warning" id="${name}-hint"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${esc(hints.join(' '))}</p>` : ''}
        </div>
      </fieldset>`;
  },

  // --- Starting points ---

  // New scenarios start blank, from a setup-only structure, or as a copy.
  async chooseStartingPoint(kind) {
    if (kind === this.editorStartKind && kind !== 'copy') return;
    if (this.isEditorDirty() && !(await app.confirm({
      title: 'Replace what you’ve entered?',
      message: 'Starting from somewhere else replaces everything entered so far in this new scenario.',
      confirmText: 'Replace it',
      cancelText: 'Keep editing',
      danger: true
    }))) return;
    if (kind === 'copy') { this.openStartFromCopy(); return; }
    const opts = { today: simRules.todayIso(), author: api.user?.name || '' };
    this.buildScenarioWizardForm(null, {
      seed: kind === 'structure' ? simRules.structureTemplate(opts) : simRules.blankScenario(opts),
      startKind: kind
    });
    document.querySelector(`[data-start="${kind}"]`)?.focus();
  },

  openStartFromCopy() {
    const card = document.getElementById('modal-card');
    if (!card) return;
    const candidates = [...this.allScenarios].sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const stateLabel = { draft: 'Draft', incomplete: 'Incomplete', ready: 'Ready for use' };
    card.innerHTML = `
      ${this.modalHeader('Copy an existing scenario')}
      <p class="modal-intro">The new scenario starts with that scenario’s content. Its review dates, sign-off and ASPiH reviews start again, and attached files aren’t copied. Nothing is saved until you save.</p>
      ${candidates.length ? `
      <form id="copy-pick-form">
        <div class="search-box planner-add-search">
          <i class="fa-solid fa-magnifying-glass search-icon" aria-hidden="true"></i>
          <label for="copy-pick-search" class="sr-only">Filter scenarios</label>
          <input type="search" id="copy-pick-search" placeholder="Filter by title or code">
        </div>
        <fieldset class="form-group" style="border: 0;">
          <legend class="sr-only">Scenario to copy</legend>
          <div class="programme-scenarios-select planner-add-list">
            ${candidates.map(s => `
              <label class="programme-scenario-option" data-search="${esc(`${s.title} ${s.code}`.toLowerCase())}">
                <input type="radio" name="copy-source" value="${esc(s.id)}">
                <span class="scenario-code">${esc(s.code)}</span>
                <span class="planner-add-text"><span>${esc(s.title)}</span><span class="text-xs muted">${esc(stateLabel[s.state] || '')}</span></span>
              </label>`).join('')}
          </div>
        </fieldset>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="copy-pick-submit" disabled>Copy this scenario</button>
        </div>
      </form>` : `
      <p class="empty-note">There are no scenarios to copy yet.</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button></div>`}`;
    const form = document.getElementById('copy-pick-form');
    if (form) {
      form.addEventListener('change', () => { document.getElementById('copy-pick-submit').disabled = !form.querySelector('input[type="radio"]:checked'); });
      document.getElementById('copy-pick-search').addEventListener('input', (e) => {
        const q = e.target.value.trim().toLowerCase();
        form.querySelectorAll('.programme-scenario-option').forEach(o => { o.hidden = q && !o.dataset.search.includes(q); });
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = form.querySelector('input[type="radio"]:checked')?.value;
        if (!id) return;
        this.closeModal();
        try {
          const source = await api.getScenario(id);
          const seed = simRules.copyForNewScenario(source, { today: simRules.todayIso(), author: api.user?.name || '' });
          this.buildScenarioWizardForm(null, { seed, startKind: 'copy', startSource: source });
          document.querySelector('[data-start="copy"]')?.focus();
        } catch (err) {
          app.showToast(`Couldn’t open that scenario: ${err.message}`, 'error');
        }
      });
    }
    this.showModal(form ? 'copy-pick-search' : null);
  },

  startPointHtml(kind, source) {
    // One line of link-buttons; the chosen one is ink and bold, with a tick.
    const opt = (k, icon, title, desc) => `
      <button type="button" class="start-option" data-start="${k}" aria-pressed="${k === kind}" title="${desc}">
        ${k === kind ? '<i class="fa-solid fa-check" aria-hidden="true"></i> ' : ''}${title}
      </button>`;
    const note = kind === 'copy' && source
      ? `<p class="start-note"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copied from <strong>${esc([source.code, source.title].filter(Boolean).join(' – '))}</strong>. Review dates, sign-off and ASPiH reviews start again; attached files aren’t copied.</p>`
      : kind === 'structure'
        ? '<p class="start-note"><i class="fa-solid fa-list-ol" aria-hidden="true"></i> Added: three empty phases, the prebrief safety checklist, the Diamond debrief questions and two faculty roles. No clinical content.</p>'
        : '';
    return `
      <div class="start-point" id="start-point" role="group" aria-labelledby="start-point-title">
        <p class="start-line">
          <span class="start-point-title" id="start-point-title">Start from</span>
          ${opt('blank', '', 'Blank scenario', 'Typical timings only.')}
          <span class="start-sep" aria-hidden="true">·</span>
          ${opt('structure', '', 'Standard structure', 'Empty phases, checklists and debrief questions.')}
          <span class="start-sep" aria-hidden="true">·</span>
          ${opt('copy', '', 'Copy a scenario…', 'Its content, with governance to redo.')}
        </p>
        ${note}
      </div>`;
  },

  // --- Review step ---
  // What's still needed before the scenario can be marked ready (with links
  // to each field), each section's status, timings and standards, and a
  // preview of the faculty brief built from what's entered now.
  renderReviewStep() {
    const root = document.getElementById('review-body');
    if (!root) return;
    let s;
    try { s = this.collectScenarioFromForm(); } catch { return; }
    const live = this.editorMode === 'live';
    const sections = simRules.sectionStatus(s);
    const { missing } = simRules.readiness(s);
    const blocking = this.editorClientErrors(s);
    const timing = simRules.sessionTiming(s);
    const aspih = simRules.aspihSummary(s.aspihMapping);
    const progId = document.getElementById('form-programme')?.value;
    const programme = this.allProgrammes.find(p => p.id === (progId || this.editorIntendedProgrammeId));
    const link = (m) => `<button type="button" class="link-btn" data-goto="${esc(m.path)}">${esc(m.message)}</button>`;
    const grouped = (items) => sections.map(sec => {
      const mine = items.filter(m => (simRules.FIELDS[m.path]?.step || 'tab-general') === sec.id);
      return mine.length ? `<li><span class="review-group-name">${esc(sec.label)}</span><ul>${mine.map(m => `<li>${link(m)}</li>`).join('')}</ul></li>` : '';
    }).join('');

    let readinessCard;
    if (blocking.length) {
      readinessCard = `
        <div class="review-card is-danger" id="review-readiness" tabindex="-1">
          <p class="review-card-title" id="review-readiness-title"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${blocking.length === 1 ? 'One thing to fix before saving' : `${blocking.length} things to fix before saving`}</p>
          <ul class="review-group">${grouped(blocking)}</ul>
        </div>`;
    } else if (missing.length) {
      readinessCard = `
        <div class="review-card is-warning" id="review-readiness" tabindex="-1">
          <p class="review-card-title" id="review-readiness-title"><i class="fa-solid fa-list-check" aria-hidden="true"></i> ${live
            ? `Incomplete: ${missing.length} governance detail${missing.length === 1 ? '' : 's'} missing`
            : `${missing.length} detail${missing.length === 1 ? '' : 's'} needed before it can be marked ready`}</p>
          <p>${live ? 'It stays in use. Add these when you can.' : 'These come from the template’s governance block and overview. You can save a draft now and come back to them.'}</p>
          <ul class="review-group">${grouped(missing)}</ul>
        </div>`;
    } else {
      readinessCard = `
        <div class="review-card is-success" id="review-readiness" tabindex="-1">
          <p class="review-card-title" id="review-readiness-title"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Everything needed for use is filled in</p>
          <p>${live ? 'This scenario is in use.' : `Marking it ready makes it visible to all faculty${programme ? ` and adds it to ${esc(programme.name)}` : ''}.`}
            Readiness covers the governance details and overview; check the clinical content (doses, observations, results and cues) yourself.</p>
        </div>`;
    }

    const statusOf = (sec) => sec.state === 'complete'
      ? '<span class="review-status is-complete"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Complete</span>'
      : sec.neededForUse.length
        ? `<span class="review-status is-needed"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${sec.neededForUse.length} needed for use</span>`
        : sec.state === 'partial'
          ? `<span class="review-status is-partial"><i class="fa-solid fa-circle-half-stroke" aria-hidden="true"></i> ${sec.done} of ${sec.total}</span>`
          : `<span class="review-status is-empty"><i class="fa-regular fa-circle" aria-hidden="true"></i> Not started</span>`;
    const sectionRows = sections.map((sec, si) => {
      const todo = sec.criteria.map((c, ci) => ({ c, ci })).filter(x => !x.c.done);
      return `
        <li class="review-sec sec-${sec.key}">
          <div class="review-sec-head">
            <span class="sec-marker" aria-hidden="true"></span>
            <span class="review-sec-label">${esc(sec.label)}${sec.required ? ' <span class="step-req">Required</span>' : ''}</span>
            ${statusOf(sec)}
            <button type="button" class="btn btn-ghost btn-sm" data-step="${sec.id}">Edit<span class="sr-only"> ${esc(sec.label)}</span></button>
          </div>
          ${todo.length ? `<p class="review-todo"><span>To complete:</span> ${todo.map(x => `<button type="button" class="criteria-chip" data-sec="${si}" data-crit="${x.ci}"><i class="fa-regular fa-circle" aria-hidden="true"></i> ${esc(x.c.label)}</button>`).join(' ')}</p>` : ''}
        </li>`;
    }).join('');

    const timingText = timing.total === null
      ? `Prebrief ${timing.prebrief ?? 0} + scenario ${timing.run ?? 0} + debrief ${timing.debrief ?? 0} = ${timing.sum} min. No total session time.`
      : `Prebrief ${timing.prebrief ?? 0} + scenario ${timing.run ?? 0} + debrief ${timing.debrief ?? 0} = ${timing.sum} min. Whole session ${timing.total} min${timing.state === 'extra' ? `, including ${timing.extra} min for setup, transitions or breaks` : timing.state === 'short' ? ' — shorter than its parts' : ''}.`;
    const previewState = live ? (missing.length ? 'incomplete' : 'ready') : 'draft';

    root.innerHTML = `
      ${readinessCard}
      <section class="review-section" aria-labelledby="review-sections-title">
        <h3 class="form-section-title" id="review-sections-title">Sections</h3>
        <p class="section-help">A section is complete when its key content is filled in. Required sections hold the details needed before a scenario can be marked ready; the others are optional but make a fuller faculty brief.</p>
        <ul class="review-sections">${sectionRows}</ul>
      </section>
      <section class="review-section" aria-labelledby="review-facts-title">
        <h3 class="form-section-title" id="review-facts-title">Timing and standards</h3>
        <dl class="review-facts">
          <div><dt><i class="fa-regular fa-clock" aria-hidden="true"></i> Session timing</dt><dd>${esc(timingText)} <button type="button" class="link-btn" data-goto="overview.totalSessionTime">Change</button></dd></div>
          <div><dt><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> ASPiH standards</dt><dd>${aspih.reviewed} of ${aspih.total} reviewed: ${aspih.counts.met} met, ${aspih.counts['needs-work']} needs work, ${aspih.counts['not-applicable']} not applicable, ${aspih.counts['not-reviewed']} not reviewed. <button type="button" class="link-btn" data-target="aspih-list">Review standards</button></dd></div>
        </dl>
      </section>
      <section class="review-section" aria-labelledby="review-preview-title">
        <h3 class="form-section-title" id="review-preview-title">Faculty brief preview</h3>
        <p class="section-help">Built from what’s entered now, as faculty will see it on the scenario page. Nothing is saved until you save.</p>
        <div class="brief-wrap review-brief">${this.scenarioBriefHtml(s, { kit: this.scenarioDocKit(s, { state: previewState }), idPrefix: 'review-brief', preview: true })}</div>
      </section>`;

    root.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => this.goToEditorField(b.dataset.goto)));
    root.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => this.goToStep(b.dataset.step)));
    root.querySelectorAll('[data-target]').forEach(b => b.addEventListener('click', () => this.focusEditorTarget(b.dataset.target)));
    root.querySelectorAll('[data-sec]').forEach(b => b.addEventListener('click', () => this.goToCriterion(sections[+b.dataset.sec].criteria[+b.dataset.crit])));
    vitals.bindTrends(root);
  },

  // --- Building the editor ---

  // existingData: a saved scenario to edit. Otherwise a new one from `seed`
  // (blank, standard structure or a copy; see simRules).
  buildScenarioWizardForm(existingData = null, { seed = null, startKind = 'blank', startSource = null } = {}) {
    const content = document.getElementById('form-tabs-content');
    if (!content) return;

    this.currentFormTab = 'tab-general';
    this.editorSaveAttempted = false;
    this.editorBaseline = null;
    this.editorBuildId = (this.editorBuildId || 0) + 1;
    this.lastSavedAt = null;
    this.lastSaveKind = null;
    this.editorStartKind = existingData ? null : startKind;
    // new: never saved · draft: saved as a draft · live: in use (approved or
    // older). New scenarios and drafts can be saved as a draft or marked ready.
    this.editorMode = !existingData ? 'new' : existingData.review?.status === 'draft' ? 'draft' : 'live';
    this.editorIntendedProgrammeId = existingData?.review?.intendedProgrammeId || null;
    // The saved version this edit starts from. Sent with each save so the
    // server can refuse it if someone else has saved in the meantime.
    this.editorBaseUpdatedAt = existingData?.updatedAt || null;

    // Keep statuses and hints live while the author types or adds and
    // removes rows (clicks settle first, hence the deferred update). Editing
    // a field clears its error; timing fields are checked once changed.
    const form = document.getElementById('scenario-form');
    if (form && !form.dataset.progressBound) {
      form.dataset.progressBound = '1';
      let queued = false;
      const queue = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; this.updateEditorProgress(); });
      };
      this.queueEditorProgress = queue;
      form.addEventListener('input', (e) => {
        // Changing any timing takes over a total that was held as saved.
        if (e.target.matches?.('.timing-input:not(#form-totalSessionTime)')) this.timingHold = false;
        this.clearFieldError(e.target);
        if (e.target.matches?.('textarea.auto-grow')) this.autoGrow(e.target);
        queue();
      });
      form.addEventListener('change', (e) => {
        this.clearFieldError(e.target);
        if (e.target.matches?.('.timing-input')) this.validateTimingFields();
        queue();
      });
      form.addEventListener('click', (e) => {
        const t = e.target;
        if (t.closest('#tab-progression') && this.handlePhaseClick(e)) { setTimeout(queue, 0); return; }
        const add = t.closest('[data-add]');
        if (add) this.addRowFromButton(add.dataset.add);
        const remove = t.closest('.repeater-remove');
        if (remove) this.removeRepeaterRow(remove);
        const start = t.closest('[data-start]');
        if (start) this.chooseStartingPoint(start.dataset.start);
        setTimeout(queue, 0);
      });
      form.addEventListener('keydown', (e) => this.handlePhaseTabKey(e));
      document.getElementById('editor-steps-toggle')?.addEventListener('click', () => this.toggleEditorSteps());
    }
    this.clearEditorErrors();

    const s = existingData || seed || simRules.blankScenario({ today: simRules.todayIso(), author: api.user?.name || '' });
    const n = this.EDITOR_TABS.length;
    // One requirement marker: "needed to mark ready". (Title and code are
    // also needed to save a draft; saving without them says so on the field.)
    const NEED = '<span class="need-mark">needed to mark ready</span>';
    const REQ = NEED;
    const USE = NEED;
    const sec = (id) => simRules.SECTIONS.find(x => x.id === id);
    const stepHead = (id) => {
      const x = sec(id);
      const i = this.EDITOR_TABS.indexOf(id);
      return `
        <header class="step-head sec-${x.key}">
          <p class="step-kicker"><span class="sec-marker" aria-hidden="true"></span>Step ${i + 1} of ${n} · ${x.required ? 'Required to mark ready' : 'Optional'}</p>
          <h2 class="step-title" id="${id}-title" tabindex="-1"><i class="fa-solid ${x.icon}" aria-hidden="true"></i> ${esc(x.label)}</h2>
          <p class="step-intro">${esc(x.intro)}</p>
          <div class="step-criteria" id="${id}-criteria"></div>
        </header>`;
    };
    const repeater = (id, title, addLabel, addKey, help = '') => `
        <section class="repeater-section" aria-labelledby="${id}-heading">
          <h3 class="form-section-title" id="${id}-heading">${title}</h3>
          ${help ? `<p class="section-help">${help}</p>` : ''}
          <div id="${id}" class="repeater-list"></div>
          <button type="button" class="add-prompt" data-add="${addKey}" data-add-for="${id}"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${addLabel}</button>
        </section>`;

    // Editors must place a NEW scenario into one of their allocated programmes
    // (they can only edit scenarios that live in their programmes). Admins
    // manage programme membership separately, so they don't see this selector.
    const showProgrammePicker = api.isEditor() && !existingData;
    const editorProgrammes = showProgrammePicker ? this.myEditableProgrammes() : [];
    const programmePickerHtml = showProgrammePicker ? `
        <div class="form-group w-lg">
          <label for="form-programme">Programme ${REQ}</label>
          <select id="form-programme" required aria-describedby="form-programme-help">
            ${editorProgrammes.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
          </select>
          <p class="form-help" id="form-programme-help">The scenario joins this programme once it’s marked ready.</p>
        </div>` : '';

    // Review dates use the browser's date picker (stored as YYYY-MM-DD). A
    // stored value that can't be read as a date is kept and flagged, never
    // silently dropped.
    const dateField = (id, label, value, help = '') => {
      const r = simRules.readDate(value);
      const legacy = r.state === 'invalid'
        ? `<p class="form-help is-warning" id="${id}-legacy"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> The saved value “${esc(r.raw)}” isn’t a date. Choose the date again.</p>` : '';
      const describedBy = [help ? `${id}-help` : '', legacy ? `${id}-legacy` : ''].filter(Boolean).join(' ');
      return `
          <div class="form-group w-date">
            <label for="${id}">${label} ${USE}</label>
            <input type="date" id="${id}" value="${r.state === 'ok' ? r.iso : ''}" min="1900-01-01" max="2200-12-31"
              ${r.state === 'invalid' ? `data-unreadable="${esc(r.raw)}"` : ''} ${describedBy ? `aria-describedby="${describedBy}"` : ''}>
            ${help ? `<p class="form-help" id="${id}-help">${help}</p>` : ''}
            ${legacy}
          </div>`;
    };
    const minutesValue = (v) => (v === undefined || v === null ? '' : esc(v));
    const minutesField = (id, label, value, { min = 0, tag = '', cls = 'timing-part', help = '' } = {}) => `
          <div class="form-group ${cls}">
            <label for="${id}">${label}<span class="sr-only"> (minutes)</span> ${tag}</label>
            <div class="input-unit">
              <input type="number" id="${id}" class="timing-input" min="${min}" max="1440" step="1" inputmode="numeric" value="${minutesValue(value)}"${help ? ` aria-describedby="${help}"` : ''}>
              <span class="unit" aria-hidden="true">min</span>
            </div>
          </div>`;
    const allergyState = simRules.allergyState(s.patientInfo?.background?.allergies);

    // Timing: a longer saved total becomes the buffer; a shorter or missing
    // one is held as saved and explained (see updateTimingUI).
    const timing = simRules.sessionTiming(s);
    this.timingHold = !!existingData && (timing.state === 'short' || timing.state === 'missing');
    const bufferValue = timing.state === 'extra' ? timing.extra : 0;

    // A saved modality outside the list is kept as its own option.
    const modalities = ['High-fidelity manikin', 'Simulated participant / Actor', 'Hybrid (Manikin + Actor)', 'Low-fidelity task trainer'];
    const modality = s.overview?.modality || '';
    const modalityOptions = `<option value="" ${modality ? '' : 'selected'}>Choose a modality</option>`
      + modalities.map(m => `<option value="${esc(m)}" ${modality === m ? 'selected' : ''}>${esc(m)}</option>`).join('')
      + (modality && !modalities.includes(modality) ? `<option value="${esc(modality)}" selected>${esc(modality)}</option>` : '');

    const aspihEntries = simRules.aspihEntries(s.aspihMapping);

    content.innerHTML = `
      <!-- STEP 1: OVERVIEW & TIMING -->
      <div id="tab-general" class="form-tab-group">
        ${stepHead('tab-general')}
        ${existingData ? '' : this.startPointHtml(startKind, startSource)}
        ${programmePickerHtml}
        <div class="form-group">
          <label for="form-title">Scenario title ${REQ}</label>
          <input type="text" id="form-title" aria-required="true" value="${esc(s.title)}" placeholder="e.g. Acute pulmonary embolism">
        </div>
        <div class="form-group w-md">
          <label for="form-code">Scenario code ${REQ}</label>
          <input type="text" id="form-code" class="mono-input" aria-required="true" value="${esc(s.code)}" placeholder="e.g. UHB-UG-PE-01" aria-describedby="form-code-help form-code-dup">
          <p class="form-help" id="form-code-help">Your local reference, shown on cards and file names. SimHub doesn’t generate codes because each organisation has its own pattern, e.g. site – programme – topic – number.</p>
          <p class="form-help is-warning" id="form-code-dup" hidden></p>
        </div>
        <div class="form-group">
          <label for="form-summary">Summary ${USE}</label>
          <textarea id="form-summary" class="auto-grow" rows="3" placeholder="Two or three sentences: what happens and what’s being tested.">${esc(s.overview?.summary || '')}</textarea>
        </div>
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-targetLearners">Target learners ${USE}</label>
            <input type="text" id="form-targetLearners" value="${esc(s.overview?.targetLearners || '')}" placeholder="e.g. Final-year medical students, FY1 doctors; groups of 4">
          </div>
          <div class="form-group w-lg">
            <label for="form-modality">Modality</label>
            <select id="form-modality">${modalityOptions}</select>
          </div>
        </div>
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-location">Location</label>
            <input type="text" id="form-location" value="${esc(s.overview?.location || '')}" placeholder="e.g. Simulation ward, bed 2">
          </div>
          <div class="form-group grow">
            <label for="form-prerequisites">Prerequisites</label>
            <input type="text" id="form-prerequisites" value="${esc(s.overview?.prerequisites || '')}" placeholder="e.g. E-learning module 4">
          </div>
        </div>

        <fieldset class="timing-block">
          <legend class="form-section-title">Session timing</legend>
          <p class="section-help">Whole minutes. The total session adds them up, with any time you allow for setup, transitions or breaks.</p>
          <div class="timing-sum-row">
            ${minutesField('form-prebrief-duration', 'Prebrief', s.prebrief?.duration)}
            <span class="timing-op" aria-hidden="true">+</span>
            ${minutesField('form-duration', 'Scenario run', s.overview?.duration, { min: 1, tag: USE })}
            <span class="timing-op" aria-hidden="true">+</span>
            ${minutesField('form-debriefDuration', 'Debrief', s.overview?.debriefDuration)}
            <span class="timing-op" aria-hidden="true">+</span>
            ${minutesField('form-session-buffer', 'Setup and breaks', bufferValue, { cls: 'timing-part timing-buffer' })}
          </div>
          <div class="timing-total form-group">
            <div class="timing-total-head">
              <label for="form-totalSessionTime" id="timing-sum-label">Total session ${USE}</label>
              <output id="timing-sum" aria-hidden="true">—</output>
              <input type="number" id="form-totalSessionTime" class="timing-input timing-total-input sr-only" readonly tabindex="-1" aria-describedby="session-hint" value="${minutesValue(s.overview?.totalSessionTime)}">
            </div>
            <div class="timing-bar" id="timing-bar" aria-hidden="true"></div>
            <p class="timing-key" aria-hidden="true"><span class="seg-pre">Prebrief</span><span class="seg-run">Scenario</span><span class="seg-deb">Debrief</span><span class="seg-buf">Setup and breaks</span></p>
          </div>
          <p class="form-help" id="session-hint" aria-live="polite"></p>
          ${existingData || startKind === 'copy' ? '' : '<p class="form-help">Typical timings are filled in. Change them to match your session.</p>'}
        </fieldset>
      </div>

      <!-- STEP 2: LEARNING OUTCOMES -->
      <div id="tab-outcomes" class="form-tab-group" hidden>
        ${stepHead('tab-outcomes')}
        ${repeater('tech-outcomes-repeater', 'Technical / clinical outcomes', 'Add a technical outcome', 'tech')}
        ${repeater('nontech-outcomes-repeater', 'Non-technical / behavioural outcomes', 'Add a non-technical outcome', 'nontech')}
      </div>

      <!-- STEP 3: PATIENT & SBAR -->
      <div id="tab-patient" class="form-tab-group" hidden>
        ${stepHead('tab-patient')}
        <h3 class="form-section-title">Patient</h3>
        <p class="section-help">Use fictional details only.</p>
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-patName">Patient name</label>
            <input type="text" id="form-patName" value="${esc(s.patientInfo?.demographics?.name || '')}" placeholder="e.g. Sam Phillips">
          </div>
          <div class="form-group w-xs">
            <label for="form-patAge">Age</label>
            <input type="text" id="form-patAge" value="${esc(s.patientInfo?.demographics?.age || '')}" placeholder="e.g. 42 yrs">
          </div>
          <div class="form-group w-sm">
            <label for="form-patSex">Sex</label>
            <input type="text" id="form-patSex" value="${esc(s.patientInfo?.demographics?.sex || '')}" placeholder="e.g. Female">
          </div>
          <div class="form-group w-xs">
            <label for="form-patWeight">Weight</label>
            <input type="text" id="form-patWeight" value="${esc(s.patientInfo?.demographics?.weight || '')}" placeholder="e.g. 87 kg">
          </div>
        </div>
        <div class="form-group w-md">
          <label for="form-patIdentifier">MRN / NHS number</label>
          <input type="text" id="form-patIdentifier" value="${esc(s.patientInfo?.demographics?.identifier || '')}" placeholder="Fictional identifier">
        </div>

        <h3 class="form-section-title">Clinical background</h3>
        <div class="form-group">
          <label for="form-patPC">Presenting complaint (lay words)</label>
          <input type="text" id="form-patPC" value="${esc(s.patientInfo?.background?.presentingComplaint || '')}" placeholder="What the patient complains of">
        </div>
        <div class="form-group">
          <label for="form-patHistory">History of presenting complaint</label>
          <textarea id="form-patHistory" class="auto-grow" rows="3" placeholder="Clinical timeline">${esc(s.patientInfo?.background?.history || '')}</textarea>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-patPMH">Past medical history</label>
            <textarea id="form-patPMH" class="auto-grow" rows="2" placeholder="Previous conditions and surgery">${esc(s.patientInfo?.background?.pastMedicalHistory || '')}</textarea>
          </div>
          <div class="form-group">
            <label for="form-patMeds">Current medications</label>
            <textarea id="form-patMeds" class="auto-grow" rows="2" placeholder="Drugs, doses, frequencies">${esc(s.patientInfo?.background?.currentMedications || '')}</textarea>
          </div>
        </div>
        <div class="form-group">
          <label for="form-patAllergies">Allergies &amp; reactions</label>
          <input type="text" id="form-patAllergies" value="${esc(s.patientInfo?.background?.allergies || '')}" placeholder="e.g. Penicillin (anaphylaxis)" aria-describedby="form-patAllergies-help" ${allergyState === 'none' ? 'readonly' : ''}>
          <label class="check-row allergy-confirm">
            <input type="checkbox" id="form-patNKA" ${allergyState === 'none' ? 'checked' : ''} data-change="components.toggleNoKnownAllergies" data-pass="checked">
            <span>No known allergies (confirmed)</span>
          </label>
          <p class="form-help" id="form-patAllergies-help">Leave blank if allergies haven’t been checked yet: the brief will say “Not entered”, not “No known allergies”.</p>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-patSocial">Social &amp; family history</label>
            <textarea id="form-patSocial" class="auto-grow" rows="2" placeholder="Smoking, alcohol, support, occupation">${esc(s.patientInfo?.background?.socialHistory || '')}</textarea>
          </div>
          <div class="form-group">
            <label for="form-patICE">Ideas, concerns, expectations (ICE)</label>
            <textarea id="form-patICE" class="auto-grow" rows="2" placeholder="Useful for communication briefs">${esc(s.patientInfo?.background?.ice || '')}</textarea>
          </div>
        </div>
        ${repeater('sbar-repeater', 'Learner handovers (SBAR)', 'Add a handover', 'sbar')}
      </div>

      <!-- STEP 4: FACULTY & SETUP -->
      <div id="tab-setup" class="form-tab-group" hidden>
        ${stepHead('tab-setup')}
        ${repeater('facilitators-repeater', 'Facilitator team', 'Add a facilitator', 'facilitator')}
        ${repeater('actors-repeater', 'Confederates and simulated participants', 'Add a role', 'actor')}

        <h3 class="form-section-title">Room at the start</h3>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-setup-location">Location / setting</label>
            <input type="text" id="form-setup-location" value="${esc(s.environment?.setup?.location || '')}" placeholder="e.g. Simulation ward, bay 2, curtains closed">
          </div>
          <div class="form-group">
            <label for="form-setup-simulator">Simulator</label>
            <input type="text" id="form-setup-simulator" value="${esc(s.environment?.setup?.simulator || '')}" placeholder="e.g. SimMan 3G, actor with moulage">
          </div>
          <div class="form-group">
            <label for="form-setup-position">Patient position</label>
            <input type="text" id="form-setup-position" value="${esc(s.environment?.setup?.position || '')}" placeholder="e.g. Semi-upright in bed">
          </div>
          <div class="form-group">
            <label for="form-setup-monitor">Monitor</label>
            <input type="text" id="form-setup-monitor" value="${esc(s.environment?.setup?.monitorSetup || '')}" placeholder="e.g. Blank until attached">
          </div>
          <div class="form-group">
            <label for="form-setup-access">Vascular access</label>
            <input type="text" id="form-setup-access" value="${esc(s.environment?.setup?.vascularAccess || '')}" placeholder="e.g. 20G cannula, right forearm">
          </div>
          <div class="form-group">
            <label for="form-setup-oxygen">Oxygen at start</label>
            <input type="text" id="form-setup-oxygen" value="${esc(s.environment?.setup?.oxygenAtStart || '')}" placeholder="e.g. None, 2 L via nasal cannula">
          </div>
          <div class="form-group">
            <label for="form-setup-fluids">Fluids running</label>
            <input type="text" id="form-setup-fluids" value="${esc(s.environment?.setup?.fluidsRunning || '')}" placeholder="e.g. None">
          </div>
        </div>
        <div class="form-group">
          <label for="form-setup-moulage">Moulage &amp; make-up</label>
          <textarea id="form-setup-moulage" class="auto-grow" rows="1" placeholder="e.g. Swollen, red left calf; sweat on forehead">${esc(s.environment?.setup?.moulage || '')}</textarea>
        </div>
        ${repeater('equipment-repeater', 'Equipment checklist', 'Add an item', 'equipment')}
        ${repeater('medications-repeater', 'Medications available', 'Add a medication', 'medication')}
      </div>

      <!-- STEP 5: PROGRESSION -->
      <div id="tab-progression" class="form-tab-group" hidden>
        ${stepHead('tab-progression')}
        <div class="phase-empty" id="phases-empty">
          <p>No phases yet. Many scenarios move from a baseline through deterioration to resolution.</p>
          <div class="phase-empty-actions">
            <button type="button" class="add-prompt" data-phase-new data-add-for="phases-repeater"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add a phase</button>
            <button type="button" class="btn btn-secondary btn-sm" data-phase-outline><i class="fa-solid fa-list-ol" aria-hidden="true"></i> Start with Baseline, Deterioration and Resolution</button>
          </div>
        </div>
        <div class="phase-rail-wrap" id="phase-rail-wrap" hidden>
          <div class="phase-rail-head">
            <h3 class="phase-rail-title" id="phase-rail-title">Phases, in the order they run</h3>
            ${this.manikinModelHtml(s)}
          </div>
          <div class="phase-rail-row">
            <div class="phase-rail" id="phase-rail" role="tablist" aria-labelledby="phase-rail-title"></div>
            <button type="button" class="add-prompt phase-rail-add" id="phase-add-btn" data-phase-new><i class="fa-solid fa-plus" aria-hidden="true"></i> Add phase</button>
          </div>
        </div>
        <div class="phase-list" id="phases-repeater"></div>
      </div>

      <!-- STEP 6: PREBRIEF & DEBRIEF -->
      <div id="tab-debrief" class="form-tab-group" hidden>
        ${stepHead('tab-debrief')}
        <h3 class="form-section-title">Prebrief</h3>
        <p class="timing-note" id="prebrief-time-note"></p>
        <div class="form-group w-lg">
          <label for="form-prebrief-lead">Prebrief lead</label>
          <input type="text" id="form-prebrief-lead" value="${esc(s.prebrief?.lead || '')}" placeholder="e.g. Lead facilitator">
        </div>
        <div class="form-group">
          <label for="form-prebrief-notes">Local variations and notes</label>
          <textarea id="form-prebrief-notes" class="auto-grow" rows="2" placeholder="e.g. Show learners the manikin’s safety features">${esc(s.prebrief?.notes || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-prebrief-checklist">Safety and orientation checklist</label>
          <textarea id="form-prebrief-checklist" class="auto-grow" rows="4" aria-describedby="form-prebrief-checklist-help" placeholder="Introductions and housekeeping&#10;Fiction contract&#10;Basic assumption&#10;Confidentiality&#10;Orientation to the simulator">${esc((s.prebrief?.checklist || []).join('\n'))}</textarea>
          <p class="form-help" id="form-prebrief-checklist-help">One item per line.</p>
        </div>

        <h3 class="form-section-title">Debrief (Diamond)</h3>
        <p class="timing-note" id="debrief-time-note"></p>
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-debrief-desc">1 · Description question</label>
            <input type="text" id="form-debrief-desc" value="${esc(s.debrief?.description?.question || '')}" placeholder="e.g. Can you describe what happened?">
          </div>
          ${minutesField('form-debrief-desc-dur', '<span class="sr-only">Description </span>Time', s.debrief?.description?.duration ?? 3, { cls: 'w-time' })}
        </div>
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-debrief-transition">2 · Transition question</label>
            <input type="text" id="form-debrief-transition" value="${esc(s.debrief?.transition?.question || '')}" placeholder="e.g. How did that feel?">
          </div>
          ${minutesField('form-debrief-transition-dur', '<span class="sr-only">Transition </span>Time', s.debrief?.transition?.duration ?? 3, { cls: 'w-time' })}
        </div>
        ${repeater('debrief-analysis-repeater', '3 · Analysis: technical and non-technical skills', 'Add an analysis question', 'analysis')}
        <div class="field-row">
          <div class="form-group grow">
            <label for="form-debrief-app">4 · Application question</label>
            <input type="text" id="form-debrief-app" value="${esc(s.debrief?.application?.question || '')}" placeholder="e.g. What will you take from this into your clinical practice?">
          </div>
          ${minutesField('form-debrief-app-dur', '<span class="sr-only">Application </span>Time', s.debrief?.application?.duration ?? 4, { cls: 'w-time' })}
        </div>
        <p class="form-help" id="debrief-hint" aria-live="polite"></p>
        <div class="form-group">
          <label for="form-debrief-app-points">Faculty take-home points</label>
          <textarea id="form-debrief-app-points" class="auto-grow" rows="3" aria-describedby="form-debrief-app-points-help" placeholder="Complete an A–E assessment before escalating&#10;Know the local anticoagulation guideline">${esc((s.debrief?.application?.points || []).join('\n'))}</textarea>
          <p class="form-help" id="form-debrief-app-points-help">One point per line.</p>
        </div>
      </div>

      <!-- STEP 7: GOVERNANCE & STANDARDS -->
      <div id="tab-governance" class="form-tab-group" hidden>
        ${stepHead('tab-governance')}
        <h3 class="form-section-title">Version and review</h3>
        <div class="field-row">
          <div class="form-group w-xs">
            <label for="form-version">Version ${USE}</label>
            <input type="text" id="form-version" value="${esc(s.version)}" placeholder="e.g. 1.0">
          </div>
          ${dateField('form-lastReviewed', 'Last reviewed', s.lastReviewed)}
          ${dateField('form-nextReviewDue', 'Next review due', s.nextReviewDue)}
          <div class="form-group w-md">
            <label for="form-lastReviewedBy">Last reviewed by</label>
            <input type="text" id="form-lastReviewedBy" value="${esc(s.lastReviewedBy || '')}" placeholder="Name and role" maxlength="500">
          </div>
        </div>
        <p class="form-help">The next review is on or after the last one. Scenarios due within 90 days are flagged. A new last-reviewed date is added to the scenario’s review history; you can also record reviews from the Reviews page.</p>

        <h3 class="form-section-title">Authorship and sign-off</h3>
        <div class="form-group">
          <label for="form-authors">Author(s) ${USE}</label>
          <input type="text" id="form-authors" value="${esc(s.authors)}" placeholder="Names, roles, institutions">
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-clinicalReviewer">Clinical sign-off ${USE}</label>
            <input type="text" id="form-clinicalReviewer" value="${esc(s.clinicalReviewer)}" placeholder="Name, role, date signed off" aria-describedby="signoff-help">
          </div>
          <div class="form-group">
            <label for="form-educationalReviewer">Educational sign-off ${USE}</label>
            <input type="text" id="form-educationalReviewer" value="${esc(s.educationalReviewer)}" placeholder="Name, role, date signed off" aria-describedby="signoff-help">
          </div>
        </div>
        <p class="form-help" id="signoff-help">Filled in by the reviewer once they’ve checked the scenario.</p>
        <div class="option-card">
          <label class="check-row">
            <input type="checkbox" id="form-basedOnRealCase" ${s.basedOnRealCase ? 'checked' : ''} data-change="components.toggleRealCaseNotes" data-pass="checked">
            <span>Based on a real clinical case</span>
          </label>
          <div id="real-case-notes-wrapper" class="form-group" ${s.basedOnRealCase ? '' : 'hidden'}>
            <label for="form-realCaseNotes">Anonymisation and sourcing notes</label>
            <textarea id="form-realCaseNotes" class="auto-grow" rows="2" placeholder="e.g. Anonymised from an emergency admission">${esc(s.realCaseNotes || '')}</textarea>
          </div>
        </div>

        <section class="aspih-section" aria-labelledby="aspih-heading">
          <div class="form-section-head">
            <h3 class="form-section-title" id="aspih-heading">ASPiH standards (2023)</h3>
            <p class="aspih-summary" id="aspih-summary" aria-live="polite"></p>
          </div>
          <p class="section-help">Give each standard a review state and evidence specific to this scenario. Nothing is marked met until someone reviews it.</p>
          <div class="aspih-list" id="aspih-list">
            ${aspihEntries.map((e, i) => this.aspihItemHtml(e, i)).join('')}
          </div>
        </section>

        <h3 class="form-section-title">References and supporting materials</h3>
        <div class="form-group">
          <label for="form-ref-guidelines">Clinical guidelines</label>
          <textarea id="form-ref-guidelines" class="auto-grow" rows="1" placeholder="e.g. NICE NG158">${esc(s.references?.guidelines || '')}</textarea>
        </div>
        <div class="form-group">
          <label for="form-ref-evidence">Evidence base and key papers</label>
          <textarea id="form-ref-evidence" class="auto-grow" rows="1" placeholder="Author, title, year or DOI">${esc(s.references?.evidenceBase || '')}</textarea>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label for="form-ref-prelearn">Pre-learning links</label>
            <input type="text" id="form-ref-prelearn" value="${esc(s.references?.preLearning || '')}" placeholder="Learning platform or article links">
          </div>
          <div class="form-group">
            <label for="form-ref-related">Related scenarios</label>
            <input type="text" id="form-ref-related" value="${esc(s.references?.relatedScenarios || '')}" placeholder="Codes or titles">
          </div>
        </div>
        ${repeater('history-repeater', 'Version history', 'Add a version', 'version')}
      </div>

      <!-- STEP 8: REVIEW -->
      <div id="tab-review" class="form-tab-group" hidden>
        <header class="step-head sec-review">
          <p class="step-kicker"><span class="sec-marker" aria-hidden="true"></span>Step ${n} of ${n} · Final check</p>
          <h2 class="step-title" id="tab-review-title" tabindex="-1"><i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> Review scenario</h2>
          <p class="step-intro">See what’s still needed, preview the faculty brief, then save a draft or mark it ready for use.</p>
        </header>
        <div id="review-body"></div>
      </div>
    `;

    // Rows from the scenario being edited (or the starting point).
    document.getElementById('form-scenario-id').value = existingData ? s.id : '';
    (s.learningOutcomes?.technical || []).forEach(o => this.addTechOutcomeRow(o.outcome, o.mapping));
    (s.learningOutcomes?.nonTechnical || []).forEach(o => this.addNonTechOutcomeRow(o.outcome, o.mapping));
    (s.handover || []).forEach(h => this.addSbarRow(h.role, h.situation, h.background, h.assessment, h.recommendation));
    (s.faculty?.facilitators || []).forEach(f => this.addFacilitatorRow(f.role, f.responsibilities, f.required));
    (s.faculty?.inScenarioRoles || []).forEach(sp => this.addActorRow(sp.role, sp.purpose, sp.script));
    (s.environment?.equipment || []).forEach(e => this.addEquipmentRow(e.category, e.item, e.qty));
    (s.environment?.medications || []).forEach(m => this.addMedicationRow(m.drug, m.route, m.strength, m.notes));
    (s.debrief?.analysis || []).forEach(a => this.addDebriefAnalysisRow(a.point, a.focus, a.question));
    this._phaseSel = null;
    (s.progression || []).forEach(p => this.addPhaseRow(p));
    (s.versionHistory || []).forEach(v => this.addVersionRow(v.version, v.date, v.author, v.change));
    this.renumberPhases();

    this.renderEditorNav();
    this.applyEditorMode();
    this.updateTimingUI();
    this.switchEditorTab('tab-general');
    this.markEditorClean();
    this.updateEditorProgress();
  },

  // "No known allergies (confirmed)" fills and locks the allergy field;
  // unticking it clears the field again. Blank stays "not entered".
  toggleNoKnownAllergies(on) {
    const input = document.getElementById('form-patAllergies');
    if (!input) return;
    if (on) input.value = simRules.NO_KNOWN_ALLERGIES;
    else if (simRules.allergyState(input.value) === 'none') input.value = '';
    input.readOnly = on;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  },

  async editScenarioForm(id) {
    try {
      const scenario = await api.getScenario(id);
      document.getElementById('editor-title').innerText = `Edit: ${scenario.title}`;
      this.buildScenarioWizardForm(scenario);
      app.navigate('scenario-form');
      window.scrollTo(0, 0);
    } catch (err) {
      if (err.status === 404 || err.status === 403) app.showNotFound('That scenario doesn’t exist any more, or you don’t have access to it.');
      else app.showToast(err.message, 'error');
    }
  },

  newScenarioForm() {
    document.getElementById('editor-title').innerText = 'New scenario';
    this.buildScenarioWizardForm(null, { seed: simRules.blankScenario({ today: simRules.todayIso(), author: api.user?.name || '' }), startKind: 'blank' });
    app.navigate('scenario-form');
    window.scrollTo(0, 0);
  },

  // Read the whole editor into a scenario object. No side effects, so it
  // also serves dirty tracking, statuses and the review preview.
  collectScenarioFromForm() {
    const code = document.getElementById('form-code').value;
    const title = document.getElementById('form-title').value;
    const id = document.getElementById('form-scenario-id').value;
    const value = (elId) => document.getElementById(elId)?.value ?? '';
    // Whole minutes, or undefined when left empty; anything else is passed
    // through so validation can name the field.
    const minutes = (elId) => {
      const raw = document.getElementById(elId)?.value.trim();
      return raw === '' || raw === undefined ? undefined : Number(raw);
    };
    const minutesOr = (elId, fallback) => minutes(elId) ?? fallback;
    // Date pickers give YYYY-MM-DD. An unreadable stored value is kept until
    // the author picks a date, so it's reported rather than silently lost.
    const dateValue = (elId) => {
      const el = document.getElementById(elId);
      return el.value || el.dataset.unreadable || '';
    };
    const rows = (sel, map) => [...document.querySelectorAll(`#${sel} > .repeater-card`)].map(map);
    const q = (row, cls) => row.querySelector(`.${cls}`).value;
    const lines = (elId) => value(elId).split('\n').filter(l => l.trim().length > 0);

    const technical = rows('tech-outcomes-repeater', (row, idx) => ({ id: idx + 1, outcome: q(row, 'tech-outcome-desc'), mapping: q(row, 'tech-outcome-map') }));
    const nonTechnical = rows('nontech-outcomes-repeater', (row, idx) => ({ id: idx + 1, outcome: q(row, 'nontech-outcome-desc'), mapping: q(row, 'nontech-outcome-map') }));
    const handover = rows('sbar-repeater', row => ({
      role: q(row, 'sbar-role'), situation: q(row, 'sbar-s'), background: q(row, 'sbar-b'), assessment: q(row, 'sbar-a'), recommendation: q(row, 'sbar-r')
    }));
    const facilitators = rows('facilitators-repeater', row => ({ role: q(row, 'fac-role'), responsibilities: q(row, 'fac-resp'), required: q(row, 'fac-req') }));
    const inScenarioRoles = rows('actors-repeater', row => ({ role: q(row, 'actor-role'), purpose: q(row, 'actor-purpose'), script: q(row, 'actor-script') }));
    const equipment = rows('equipment-repeater', row => ({ category: q(row, 'equip-cat'), item: q(row, 'equip-item'), qty: q(row, 'equip-qty') }));
    const medications = rows('medications-repeater', row => ({ drug: q(row, 'med-drug'), route: q(row, 'med-route'), strength: q(row, 'med-strength'), notes: q(row, 'med-notes') }));
    const versionHistory = rows('history-repeater', row => ({ version: q(row, 'hist-ver'), date: q(row, 'hist-date'), author: q(row, 'hist-auth'), change: q(row, 'hist-change') }));
    const analysis = rows('debrief-analysis-repeater', row => ({
      point: q(row, 'debrief-analysis-point'), focus: q(row, 'debrief-analysis-focus'), question: q(row, 'debrief-analysis-question')
    }));

    // Every standard with its review state and notes (see simRules.aspihRecord).
    const aspihMapping = [...document.querySelectorAll('#aspih-list .aspih-item')].map(item => simRules.aspihRecord({
      domain: item.dataset.domain,
      notes: item.querySelector('.aspih-notes').value,
      assessment: item.querySelector('input[type="radio"]:checked')?.value || 'not-reviewed'
    }));

    const progression = this.phaseCards().map(card => this.collectPhase(card));
    const basedOnRealCase = document.getElementById('form-basedOnRealCase').checked;

    return {
      id,
      code,
      title,
      version: value('form-version'),
      lastReviewed: dateValue('form-lastReviewed'),
      lastReviewedBy: value('form-lastReviewedBy').trim(),
      nextReviewDue: dateValue('form-nextReviewDue'),
      authors: value('form-authors'),
      clinicalReviewer: value('form-clinicalReviewer'),
      educationalReviewer: value('form-educationalReviewer'),
      basedOnRealCase,
      realCaseNotes: basedOnRealCase ? value('form-realCaseNotes') : '',
      overview: {
        summary: value('form-summary'),
        targetLearners: value('form-targetLearners'),
        prerequisites: value('form-prerequisites'),
        modality: value('form-modality'),
        location: value('form-location'),
        duration: minutes('form-duration'),
        debriefDuration: minutes('form-debriefDuration'),
        totalSessionTime: minutes('form-totalSessionTime')
      },
      learningOutcomes: { technical, nonTechnical },
      patientInfo: {
        demographics: {
          name: value('form-patName'),
          age: value('form-patAge'),
          sex: value('form-patSex'),
          weight: value('form-patWeight'),
          identifier: value('form-patIdentifier')
        },
        background: {
          presentingComplaint: value('form-patPC'),
          history: value('form-patHistory'),
          pastMedicalHistory: value('form-patPMH'),
          currentMedications: value('form-patMeds'),
          allergies: value('form-patAllergies'),
          socialHistory: value('form-patSocial'),
          ice: value('form-patICE')
        }
      },
      handover,
      faculty: { facilitators, inScenarioRoles },
      environment: {
        setup: {
          location: value('form-setup-location'),
          simulator: value('form-setup-simulator'),
          position: value('form-setup-position'),
          monitorSetup: value('form-setup-monitor'),
          vascularAccess: value('form-setup-access'),
          oxygenAtStart: value('form-setup-oxygen'),
          fluidsRunning: value('form-setup-fluids'),
          moulage: value('form-setup-moulage')
        },
        equipment, medications
      },
      progression,
      manikin: { model: value('form-manikin-model') || simManikin.DEFAULT_MODEL },
      prebrief: {
        lead: value('form-prebrief-lead'),
        duration: minutes('form-prebrief-duration'),
        notes: value('form-prebrief-notes'),
        checklist: lines('form-prebrief-checklist')
      },
      debrief: {
        description: { question: value('form-debrief-desc'), duration: minutesOr('form-debrief-desc-dur', 3) },
        transition: { question: value('form-debrief-transition'), duration: minutesOr('form-debrief-transition-dur', 3) },
        analysis,
        application: { question: value('form-debrief-app'), points: lines('form-debrief-app-points'), duration: minutesOr('form-debrief-app-dur', 4) }
      },
      aspihMapping,
      references: {
        guidelines: value('form-ref-guidelines'),
        evidenceBase: value('form-ref-evidence'),
        preLearning: value('form-ref-prelearn'),
        relatedScenarios: value('form-ref-related')
      },
      versionHistory
    };
  },

  // Problems the editor can find before sending: the required code and
  // title, half-typed dates or numbers, and the shared rules (timings,
  // review-date order). The server applies the same rules.
  editorClientErrors(payload) {
    const errors = [];
    if (!payload.code.trim()) errors.push({ path: 'code', message: 'Add a scenario code. It’s needed to save, even as a draft.' });
    if (!payload.title.trim()) errors.push({ path: 'title', message: 'Add a scenario title. It’s needed to save, even as a draft.' });
    for (const path of ['lastReviewed', 'nextReviewDue']) {
      if (this.editorInputFor(path)?.validity?.badInput) errors.push({ path, message: `${simRules.fieldLabel(path)} isn’t a complete date. Finish it or clear it.` });
    }
    for (const path of this.TIMING_PATHS) {
      const input = this.editorInputFor(path);
      if (input?.validity?.badInput) {
        errors.push({ path, message: `${simRules.fieldLabel(path)} must be a whole number of minutes.` });
        continue;
      }
      // The debrief phase times aren't covered by the shared duration rules.
      if (path.startsWith('debrief.') && input && input.value.trim() !== '') {
        const n = Number(input.value);
        if (!Number.isInteger(n)) errors.push({ path, message: `${simRules.fieldLabel(path)} must be a whole number of minutes.` });
        else if (n < 0) errors.push({ path, message: `${simRules.fieldLabel(path)} can’t be negative.` });
        else if (n > 1440) errors.push({ path, message: `${simRules.fieldLabel(path)} can’t be more than 1440 minutes (24 hours).` });
      }
    }
    for (const p of simRules.scenarioProblems(payload)) {
      if (!errors.some(e => e.path === p.path)) errors.push(p);
    }
    return errors;
  },

  // Save from the editor.
  //   'draft'  keeps it out of use (and out of programmes) until marked ready
  //   'ready'  saves and marks it ready; needs the governance details
  //   'live'   saves an in-use scenario, which stays in use
  // `stay` keeps the author in the editor (Save draft / Save changes);
  // otherwise the scenario's page opens.
  async saveScenario(saveAs = 'ready', { stay = saveAs === 'draft' } = {}) {
    if (this.editorSaving) return;
    if (this.editorMode === 'live') saveAs = 'live';
    const payload = this.collectScenarioFromForm();

    const errors = this.editorClientErrors(payload);
    if (errors.length) {
      this.editorSaveAttempted = true;
      this.showEditorErrors(errors);
      return;
    }
    if (saveAs === 'ready') {
      const { missing } = simRules.readiness(payload);
      if (missing.length) {
        this.showEditorErrors(missing.map(m => ({ path: m.path, message: m.message })), {
          title: `${missing.length} detail${missing.length === 1 ? '' : 's'} needed before it can be marked ready`,
          offerDraft: true
        });
        return;
      }
    }
    this.clearEditorErrors();

    const isNew = !payload.id;
    const body = { ...payload, id: payload.id || `scenario_${Date.now()}` };
    if (saveAs !== 'live') body.saveAs = saveAs;
    if (!isNew) body.baseUpdatedAt = this.editorBaseUpdatedAt || null;

    // Editors creating a scenario must attach it to one of their programmes;
    // the server validates this against their actual allocations.
    const programmeSelect = document.getElementById('form-programme');
    if (isNew && programmeSelect) {
      if (!programmeSelect.value) {
        this.showEditorErrors([{ path: 'programme', message: 'Choose a programme for the new scenario.' }]);
        return;
      }
      body.programmeId = programmeSelect.value;
    }
    const wasDraft = this.editorMode === 'draft';
    const prog = this.allProgrammes.find(p => p.id === (body.programmeId || this.editorIntendedProgrammeId));

    this.editorSaving = true;
    this.updateSaveState();
    const buttons = ['btn-save-scenario', 'btn-save-draft', 'btn-next-tab'].map(id => document.getElementById(id)).filter(Boolean);
    buttons.forEach(b => { b.disabled = true; });
    try {
      const saved = isNew ? await api.createScenario(body) : await api.updateScenario(body.id, body);
      const id = saved?.id || body.id;
      this.editorBaseUpdatedAt = saved?.updatedAt || null;
      if (stay) {
        // Keep working: the editor now edits the saved scenario.
        document.getElementById('form-scenario-id').value = id;
        if (isNew) {
          this.editorMode = saveAs === 'draft' ? 'draft' : 'live';
          this.editorIntendedProgrammeId = body.programmeId || null;
          if (programmeSelect) programmeSelect.disabled = true;
          document.getElementById('start-point')?.remove();
        }
        document.getElementById('editor-title').innerText = `Edit: ${payload.title}`;
        this.lastSavedAt = new Date();
        this.lastSaveKind = saveAs === 'draft' ? 'draft' : 'save';
        this.editorSaving = false;
        this.markEditorClean();
        this.applyEditorMode();
        this.updateWizardButtons();
        this.updateEditorProgress();
        if (this.currentFormTab === this.REVIEW_TAB) this.renderReviewStep();
        this.editorAnnounce(saveAs === 'draft'
          ? `Draft saved.${prog && isNew ? ` It joins ${prog.name} once it’s marked ready.` : ''}`
          : 'Changes saved.');
        app.syncUrl('scenario-form', { replace: true });
        app.updateDocumentTitle('scenario-form');
        this.init(); // refresh the library lists in the background
      } else {
        this.markEditorClean();
        if (saveAs === 'ready' && (isNew || wasDraft)) app.showToast(`Saved and marked ready for use.${prog ? ` It’s now in ${prog.name}.` : ''}`, 'success');
        await this.init();
        this.viewScenarioDetail(id);
      }
    } catch (err) {
      // Someone else saved first. The editor stays open with this person's
      // work intact, so nothing typed is lost.
      if (err.conflict) app.showToast(err.message, 'error', 12000);
      else if (Array.isArray(err.errors) && err.errors.length) this.showEditorErrors(err.errors);
      else if (Array.isArray(err.missing) && err.missing.length) {
        this.showEditorErrors(err.missing.map(m => ({ path: m.path, message: m.message })), { title: 'Details needed before it can be marked ready', offerDraft: true });
      } else app.showToast(`Couldn’t save the scenario: ${err.message}`, 'error');
    } finally {
      this.editorSaving = false;
      buttons.forEach(b => { b.disabled = false; });
      this.updateSaveState();
      if (this.currentFormTab === this.REVIEW_TAB) this.updateWizardButtons();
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
    this.renderAuditLog();
  },

  // --- AUDIT LOG ---

  AUDIT_LABELS: {
    'auth.login': 'Signed in',
    'auth.login_failed': 'Sign-in failed',
    'auth.login_throttled': 'Sign-in blocked (too many attempts)',
    'auth.logout': 'Signed out',
    'auth.mfa_failed': 'Wrong two-step code',
    'auth.mfa_recovery_code_used': 'Used a recovery code',
    'auth.password_change': 'Changed own password',
    'mfa.enable': 'Turned on two-step sign-in',
    'mfa.disable': 'Turned off two-step sign-in',
    'mfa.reset_by_admin': 'Reset someone’s two-step sign-in',
    'mfa.recovery_codes_regenerated': 'Made new recovery codes',
    'setup.admin_provisioned': 'First administrator created',
    'setup.code_rejected': 'Wrong setup code',
    'user.create': 'Created an account',
    'user.update': 'Changed an account',
    'user.role_change': 'Changed a role',
    'user.delete': 'Deleted an account',
    'user.bulk_create': 'Bulk-created accounts',
    'user.bulk_delete': 'Bulk-deleted accounts',
    'user.bulk_disable': 'Disabled accounts',
    'user.bulk_enable': 'Enabled accounts',
    'user.bulk_set_role': 'Bulk-changed roles',
    'apikey.create': 'Created an API key',
    'apikey.revoke': 'Revoked an API key',
    'apikey.rejected': 'Invalid API key used',
    'apikey.endpoint_denied': 'API key refused',
    'authz.admin_denied': 'Admin-only action refused',
    'export.lleap': 'Exported a LLEAP theme',
    'export.lleap_bulk': 'Exported LLEAP themes',
    'import.lleap': 'Imported a LLEAP theme',
    'import.iris': 'Imported an iRIS briefing',
    'backup.export': 'Downloaded a backup',
    'backup.import': 'Restored from a backup',
    'scenario.delete': 'Moved a scenario to the recycle bin',
    'scenario.restore': 'Restored a scenario',
    'scenario.purge': 'Permanently deleted a scenario',
    'programme.delete': 'Deleted a programme',
    'category.delete': 'Deleted a category',
    'checklists.update': 'Edited the session checklists',
    'checklists.reset': 'Restored the original checklists',
    'file.delete': 'Deleted a file',
    'security.csrf_rejected': 'Unverified request blocked',
    'security.cross_origin_blocked': 'Cross-site request blocked',
    'security.csp_violation': 'Blocked content on a page',
    'system.start': 'Server started',
    'system.stop': 'Server stopped',
    'system.default_password_locked': 'Default-password account locked',
    'system.users_file_rejected': 'Accounts file rejected at start-up',
    'audit.verified': 'Checked audit log integrity'
  },

  auditState: { entries: [], next: null, wired: false, timer: null },

  wireAuditPanel() {
    const st = this.auditState;
    if (st.wired) return;
    st.wired = true;
    const reload = () => this.renderAuditLog();
    document.getElementById('audit-event')?.addEventListener('change', reload);
    document.getElementById('audit-outcome')?.addEventListener('change', reload);
    document.getElementById('audit-actor')?.addEventListener('input', () => {
      clearTimeout(st.timer);
      st.timer = setTimeout(reload, 300);
    });
    document.getElementById('audit-more')?.addEventListener('click', () => this.renderAuditLog({ more: true }));
    document.getElementById('audit-verify')?.addEventListener('click', () => this.verifyAuditLog());
  },

  async renderAuditLog({ more = false } = {}) {
    const tbody = document.getElementById('audit-tbody');
    if (!tbody) return;
    this.wireAuditPanel();
    const st = this.auditState;
    try {
      const data = await api.getAudit({
        limit: 50,
        event: document.getElementById('audit-event').value,
        outcome: document.getElementById('audit-outcome').value,
        actor: document.getElementById('audit-actor').value.trim(),
        before: more ? st.next : null
      });
      st.entries = more ? st.entries.concat(data.entries) : data.entries;
      st.next = data.next;
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="table-empty">${esc('Couldn’t load the audit log: ' + err.message)}</td></tr>`;
      return;
    }
    document.getElementById('audit-more').hidden = !st.next;
    if (!st.entries.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="table-empty">No entries match.</td></tr>';
      return;
    }
    tbody.innerHTML = st.entries.map(e => {
      const who = e.actor?.email
        ? `${e.actor.email}${e.actor.type === 'api-key' ? ' (API key)' : ''}`
        : e.actor?.type === 'system' ? 'SimHub' : 'Not signed in';
      const outcomeBadge = e.outcome === 'success' ? '' : `<span class="badge ${e.outcome === 'denied' ? 'badge-warning' : 'badge-danger'}">${e.outcome === 'denied' ? 'Refused' : 'Failed'}</span> `;
      return `
        <tr>
          <td class="nowrap" title="${esc(this.fullTimestamp(e.ts))}">${esc(this.formatDate(e.ts))} ${esc(new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</td>
          <td>${outcomeBadge}${esc(this.AUDIT_LABELS[e.event] || e.event)}</td>
          <td class="mono">${esc(who)}${e.ip ? `<div class="cell-muted">${esc(e.ip)}</div>` : ''}</td>
          <td class="audit-details">${esc(this.auditSummary(e))}</td>
        </tr>`;
    }).join('');
  },

  // One line saying what the entry touched, from its target and details.
  auditSummary(e) {
    const parts = [];
    const t = e.target || {};
    if (t.email) parts.push(t.email);
    if (t.emails) parts.push(`${t.emails.length} account${t.emails.length === 1 ? '' : 's'}: ${t.emails.slice(0, 3).join(', ')}${t.emails.length > 3 ? '…' : ''}`);
    if (t.code || t.title) parts.push([t.code, t.title].filter(Boolean).join(' '));
    if (t.scenarioIds && !t.code) parts.push(`${t.scenarioIds.length} scenario${t.scenarioIds.length === 1 ? '' : 's'}`);
    if (t.name) parts.push(t.name);
    const d = e.details || {};
    if (d.changed) parts.push(`changed ${d.changed.join(', ')}`);
    if (d.before?.role && d.after?.role) parts.push(`${d.before.role} → ${d.after.role}`);
    if (d.reason) parts.push(String(d.reason).replace(/-/g, ' '));
    if (d.role && !d.before) parts.push(d.role);
    if (d.name && !t.name) parts.push(d.name);
    if (d.method && e.event === 'auth.login') parts.push(String(d.method).replace(/\+/g, ' + '));
    if (d.path) parts.push(`${d.method ? d.method + ' ' : ''}${d.path}`);
    if (d.directive) parts.push(`${d.directive} blocked ${d.blockedUri || ''}`.trim());
    if (d.origin) parts.push(`from ${d.origin}`);
    return parts.join(' · ');
  },

  async verifyAuditLog() {
    try {
      const r = await api.verifyAudit();
      if (r.ok) {
        app.showToast(`Audit log intact: ${r.entries} entries in ${r.files} file${r.files === 1 ? '' : 's'}, unbroken chain.`, 'success');
      } else {
        await app.confirm({
          title: 'The audit log has been altered',
          message: `${r.problems.length} problem${r.problems.length === 1 ? '' : 's'} found. The first: ${r.problems[0]}. Keep a copy of the data/audit folder and compare it with your central log store.`,
          confirmText: 'OK',
          cancelText: 'Close'
        });
      }
      this.renderAuditLog();
    } catch (err) {
      app.showToast(err.message, 'error');
    }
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
      tbody.innerHTML = `
        <tr><td colspan="6" class="table-empty">
          <div class="table-empty-state">
            <span class="empty-icon" aria-hidden="true"><i class="fa-solid fa-key"></i></span>
            <p class="table-empty-title">No API keys yet</p>
            <p>Create a key to let an AI assistant or script read and draft scenarios as one of your users.</p>
            <button type="button" class="btn btn-secondary btn-sm" data-click="components.openApiKeyModal"><i class="fa-solid fa-plus" aria-hidden="true"></i> New API key</button>
          </div>
        </td></tr>`;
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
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
        <button type="button" class="btn btn-primary" data-click="components.closeModal">Done</button>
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

  // Avatar initials: first and last name initials ("Clinical Faculty" → "CF").
  initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  },

  // A stable avatar colour per person, from the category palette. Red and
  // amber are left out so an avatar never reads as an error or warning.
  AVATAR_COLOURS: ['blue', 'green', 'orange', 'purple', 'pink', 'cyan'],
  avatarClass(seed) {
    const str = String(seed || '').toLowerCase();
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return `avatar-${this.AVATAR_COLOURS[h % this.AVATAR_COLOURS.length]}`;
  },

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
              <span class="user-avatar ${this.avatarClass(u.name || u.email)}" aria-hidden="true">${esc(this.initials(u.name))}</span>
              <span class="user-name">${esc(u.name)}</span>${isSelf ? '<span class="you">(you)</span>' : ''}
              ${u.disabled ? '<span class="badge badge-disabled" title="This account cannot sign in until re-enabled."><i class="fa-solid fa-user-slash" aria-hidden="true"></i> Disabled</span>' : ''}
              ${u.lockedDefault ? '<span class="badge badge-warning" title="Still on the default password from an earlier release, so it can’t sign in. Edit the account to set a new password."><i class="fa-solid fa-lock" aria-hidden="true"></i> Default password</span>' : ''}
              ${u.mfaEnabled ? '<span class="badge badge-success" title="Signs in with a password and an authenticator app."><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Two-step</span>' : ''}
            </div>
          </td>
          <td class="mono">${esc(u.email)}</td>
          <td><span class="${roleBadgeClass}">${esc(u.role)}</span>${allocHint}</td>
          <td class="cell-muted" title="${esc(this.fullTimestamp(u.createdAt) || 'Not recorded (account predates creation dates)')}">${esc(this.formatDate(u.createdAt, '—'))}</td>
          <td class="nowrap" title="${esc(this.fullTimestamp(u.lastLogin))}">${this.lastLoginCell(u.lastLogin)}</td>
          <td class="col-actions">
            <button class="icon-btn" data-action="edit-user" data-email="${esc(u.email)}" title="Edit account" aria-label="Edit ${esc(u.name)}">
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
            </button>
            ${u.mfaEnabled && !isSelf ? `<button class="icon-btn" data-action="reset-mfa" data-email="${esc(u.email)}" title="Reset two-step sign-in (lost phone)" aria-label="Reset two-step sign-in for ${esc(u.name)}">
              <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
            </button>` : ''}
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
    tbody.querySelectorAll('[data-action="reset-mfa"]').forEach(btn =>
      btn.addEventListener('click', () => this.resetUserMfa(btn.dataset.email)));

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
    // Revoking at once can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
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
        <button type="button" class="btn btn-primary" data-click="components.closeModal">Done</button>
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
          <select id="user-role" required ${isSelf ? 'disabled aria-describedby="user-role-help"' : ''} data-change="components.toggleProgrammeAllocation">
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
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
          ${forced ? '' : '<button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>'}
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
        if (api.user) api.user.mustChangePassword = false;
        // Policy may also require two-step sign-in before the app opens.
        if (api.user?.mfaEnrolRequired) { this.openMfaModal({ forced: true }); return; }
        app.boot();
      }
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  // --- Two-step sign-in (TOTP) ---
  // From the account menu, or forced (locked, no way out but enrolling) when
  // policy requires it at sign-in. Steps: status → scan → recovery codes.
  async openMfaModal({ forced = false } = {}) {
    app.closeUserMenu?.();
    this._mfaForced = forced;
    if (forced) return this.startMfaEnrolment();
    let status;
    try { status = await api.getMfaStatus(); } catch (err) { app.showToast(err.message, 'error'); return; }
    const card = document.getElementById('modal-card');
    const since = status.enabledAt ? new Date(status.enabledAt).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    card.innerHTML = `
      ${this.modalHeader('Two-step sign-in')}
      ${status.enabled ? `
        <p><span class="badge badge-success"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> On</span> since ${esc(since)}. Signing in needs your password and a code from your authenticator app.</p>
        <p class="form-help${status.recoveryCodesLeft <= 3 ? ' is-warning' : ''}">${status.recoveryCodesLeft} recovery code${status.recoveryCodesLeft === 1 ? '' : 's'} left.</p>
        <form id="mfa-manage-form">
          <div class="form-group">
            <label for="mfa-manage-password">Your password</label>
            <input type="password" id="mfa-manage-password" autocomplete="current-password" required>
          </div>
          <div class="modal-actions">
            ${status.required ? '' : '<button type="button" class="btn btn-secondary" id="mfa-turn-off">Turn off</button>'}
            <button type="submit" class="btn btn-primary">Make new recovery codes</button>
          </div>
        </form>
        ${status.required ? '<p class="form-help">Your organisation requires two-step sign-in, so it can’t be turned off. To move it to a new phone, ask an administrator to reset it.</p>' : ''}`
      : `
        <p>Add a second step to signing in: after your password, SimHub asks for a 6-digit code from an authenticator app on your phone (such as Microsoft Authenticator, Google Authenticator or 1Password). Someone who learns your password still can’t get in.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Not now</button>
          <button type="button" class="btn btn-primary" id="mfa-start">Set up</button>
        </div>`}
    `;
    document.getElementById('mfa-start')?.addEventListener('click', () => this.startMfaEnrolment());
    document.getElementById('mfa-manage-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { recoveryCodes } = await api.regenerateRecoveryCodes(document.getElementById('mfa-manage-password').value);
        this.showRecoveryCodes(recoveryCodes, 'Your old recovery codes no longer work.');
      } catch (err) { app.showToast(err.message, 'error'); }
    });
    document.getElementById('mfa-turn-off')?.addEventListener('click', async () => {
      const password = document.getElementById('mfa-manage-password');
      if (!password.value) { password.focus(); app.showToast('Enter your password to turn off two-step sign-in.', 'error'); return; }
      try {
        await api.disableMfa(password.value);
        if (api.user) api.user.mfaEnabled = false;
        this.closeModal();
        app.showToast('Two-step sign-in is off. Remove SimHub from your authenticator app.', 'success');
      } catch (err) { app.showToast(err.message, 'error'); }
    });
    this.showModal(status.enabled ? 'mfa-manage-password' : 'mfa-start');
  },

  async startMfaEnrolment() {
    let setup;
    try { setup = await api.startMfaSetup(); } catch (err) { app.showToast(err.message, 'error'); return; }
    const card = document.getElementById('modal-card');
    // Drawn here from the otpauth address: the secret never leaves SimHub.
    let qrSvg = '';
    try {
      const qr = qrcode(0, 'M');
      qr.addData(setup.otpauthUri);
      qr.make();
      qrSvg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: 'QR code for your authenticator app' });
    } catch { /* the key below still works */ }
    const grouped = setup.secret.match(/.{1,4}/g).join(' ');
    card.innerHTML = `
      ${this.modalHeader('Set up two-step sign-in', !this._mfaForced)}
      ${this._mfaForced ? `<p class="modal-intro"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Your organisation requires two-step sign-in for your account. Set it up to continue.</p>` : ''}
      <ol class="mfa-steps">
        <li>In your authenticator app, add an account and scan this code.
          ${qrSvg ? `<div class="mfa-qr">${qrSvg}</div>` : ''}
          <p class="form-help">Can’t scan? Enter this key instead:</p>
          <p class="mfa-key"><code class="mfa-secret" id="mfa-secret">${esc(grouped)}</code>
          <button type="button" class="link-btn" id="mfa-copy-secret">Copy</button></p>
        </li>
        <li>
          <form id="mfa-enable-form">
            <div class="form-group">
              <label for="mfa-enable-code">Enter the 6-digit code the app shows</label>
              <input type="text" id="mfa-enable-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required spellcheck="false">
            </div>
            <div class="modal-actions">
              ${this._mfaForced ? '<button type="button" class="btn btn-secondary" data-click="app.logout">Sign out</button>' : '<button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>'}
              <button type="submit" class="btn btn-primary">Turn on</button>
            </div>
          </form>
        </li>
      </ol>`;
    document.getElementById('mfa-copy-secret').addEventListener('click', () => {
      navigator.clipboard?.writeText(setup.secret)
        .then(() => app.showToast('Key copied.', 'success'))
        .catch(() => app.showToast('Select the key and copy it.', 'error'));
    });
    document.getElementById('mfa-enable-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { recoveryCodes } = await api.enableMfa(document.getElementById('mfa-enable-code').value);
        if (api.user) { api.user.mfaEnabled = true; api.user.mfaEnrolRequired = false; }
        this.showRecoveryCodes(recoveryCodes, 'Two-step sign-in is on.');
      } catch (err) {
        app.showToast(err.message, 'error');
        document.getElementById('mfa-enable-code').select();
      }
    });
    this.showModal('mfa-enable-code', this._mfaForced);
  },

  // Shown once; only hashes are kept on the server.
  showRecoveryCodes(codes, lead) {
    const card = document.getElementById('modal-card');
    const text = codes.join('\n');
    card.innerHTML = `
      ${this.modalHeader('Save your recovery codes', false)}
      <p>${esc(lead)} If you lose your phone, each of these codes lets you sign in once. Keep them somewhere safe, such as a password manager. You won’t see them again.</p>
      <pre class="mfa-codes" tabindex="0" aria-label="Recovery codes">${esc(text)}</pre>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="mfa-codes-copy"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>
        <button type="button" class="btn btn-secondary" id="mfa-codes-download"><i class="fa-solid fa-download" aria-hidden="true"></i> Download</button>
        <button type="button" class="btn btn-primary" id="mfa-codes-done">I’ve saved them</button>
      </div>`;
    document.getElementById('mfa-codes-copy').addEventListener('click', () => {
      navigator.clipboard?.writeText(text)
        .then(() => app.showToast('Recovery codes copied.', 'success'))
        .catch(() => app.showToast('Select the codes and copy them.', 'error'));
    });
    document.getElementById('mfa-codes-download').addEventListener('click', () => {
      this.downloadFile(`SimHub recovery codes for ${api.user?.email || 'your account'}\n\n${text}\n`, 'simhub-recovery-codes.txt', 'text/plain');
    });
    document.getElementById('mfa-codes-done').addEventListener('click', () => {
      const forced = this._mfaForced;
      this._mfaForced = false;
      this.closeModal();
      if (forced) app.boot();
    });
    this.showModal('mfa-codes-done', true);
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

  // For someone who has lost their phone and their recovery codes. Check
  // who's asking before you do this: it's how an impostor would get in.
  async resetUserMfa(email) {
    const ok = await app.confirm({
      title: 'Reset two-step sign-in?',
      message: `${email} will be able to sign in with their password alone, and is signed out everywhere now. Only do this once you’re sure the request really comes from them.`,
      confirmText: 'Reset',
      danger: true
    });
    if (!ok) return;
    try {
      await api.resetUserMfa(email);
      app.showToast('Two-step sign-in reset. They can set it up again from their account menu.', 'success');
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

      const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
      grid.innerHTML = scenarios.map((s, i) => `
        <article class="panel scenario-card recycle-card" style="--i: ${Math.min(i, 8)}">
          <div class="scenario-card-top">
            <span class="icon-square" aria-hidden="true"><i class="fa-solid fa-trash-can"></i></span>
            <span class="badge badge-danger">Deleted</span>
          </div>
          <div class="scenario-card-name">
            <span class="scn-tile-code">${esc(s.code)}</span>
            <h3>${esc(s.title)}</h3>
          </div>
          <p class="scenario-summary-text">${esc(s.summary) || 'No summary provided.'}</p>
          <div class="scenario-card-foot">
            <span class="scn-tile-row">
              <span class="scn-tile-modality">${esc(s.authors) || 'Unknown author'}</span>
              <span class="scenario-timing">Deleted ${esc(when(s.deletedAt))}</span>
            </span>
            <div class="scenario-actions">
              <button class="btn btn-secondary btn-grow" data-click="components.restoreScenario" data-arg="${esc(s.id)}">
                <i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Restore
              </button>
              <button class="btn btn-danger" data-click="components.permanentlyDeleteScenario" data-arg="${esc(s.id)}">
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
      // only: null (everything) or 'none' (just scenarios in no programme).
      this.planner = { layout, selected: new Set(), selectedCol: null, drag: null, only: null };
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
    this.syncSearchClear('planner-search');

    const desc = document.getElementById('planner-desc');
    if (desc) {
      // Instructions for the layout on screen. Changes save as they're made
      // (with Undo in the confirmation), so say that too.
      const copyKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥ Option' : 'Alt';
      desc.textContent = !canEdit
        ? 'See which scenarios are in each programme. Only Admins can change programme membership.'
        : st.layout === 'matrix'
          ? 'Tick a box to add a scenario to that programme; untick it to remove it. Every change saves at once and can be undone.'
          : matchMedia('(pointer: coarse)').matches
            ? 'Use a card’s ⋯ menu to move it to another programme, copy it or remove it. Every change saves at once and can be undone.'
          : `Drag a card to move it to another programme; hold ${copyKey} as you drop to copy it. The ⋯ menu does the same without dragging. Every change saves at once and can be undone.`;
    }
    this.renderPlannerSummary();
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

    // Redrawing would reset the board's sideways scroll (and the matrix's),
    // throwing the user back to the first lane after every drop; keep it.
    const scroller = root.querySelector('.planner-board, .planner-matrix-wrap');
    const scroll = scroller ? { left: scroller.scrollLeft, top: scroller.scrollTop, layout: st.layout } : null;

    root.innerHTML = st.layout === 'matrix'
      ? this.plannerMatrixHtml(q, canEdit)
      : this.plannerBoardHtml(q, canEdit);
    const next = root.querySelector('.planner-board, .planner-matrix-wrap');
    if (next && scroll && scroll.layout === st.layout) { next.scrollLeft = scroll.left; next.scrollTop = scroll.top; }
    this.renderPlannerBulk();
    this.bindPlanner();
    this.updateBoardEdges();
    if (refocus) root.querySelector(refocus)?.focus({ preventScroll: true });
  },

  // Three figures over the toolbar: what's in the library, how many
  // programmes, and (the one that needs attention) how many scenarios sit in
  // no programme. That last one is a toggle that shows only those.
  renderPlannerSummary() {
    const el = document.getElementById('planner-summary');
    if (!el) return;
    const st = this.plannerState();
    const assigned = new Set(this.allProgrammes.flatMap(p => p.scenarioIds || []));
    const total = this.allScenarios.length;
    const loose = this.allScenarios.filter(s => !assigned.has(s.id) && s.status !== 'draft').length;
    const drafts = this.allScenarios.filter(s => s.status === 'draft').length;
    const shared = this.allScenarios.filter(s => this.membershipCount(s.id) > 1).length;
    const progs = this.allProgrammes.length;
    if (!loose && st.only === 'none') st.only = null;
    const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    el.innerHTML = `
      <span class="planner-fig"><strong>${total}</strong> scenario${total === 1 ? '' : 's'}</span>
      <span class="planner-fig"><strong>${progs}</strong> programme${progs === 1 ? '' : 's'}</span>
      ${shared ? `<span class="planner-fig" title="The same scenario, shared: editing it changes it everywhere"><i class="fa-solid fa-link" aria-hidden="true"></i><strong>${shared}</strong> in more than one</span>` : ''}
      ${drafts ? `<span class="planner-fig"><span class="badge badge-draft">Draft</span><strong>${drafts}</strong> awaiting approval</span>` : ''}
      ${loose
        ? `<button type="button" class="planner-fig planner-fig-alert" data-only="none" aria-pressed="${st.only === 'none'}">
             <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
             <span><strong>${loose}</strong> not in a programme</span>
             <span class="planner-fig-action">${st.only === 'none' ? 'Show all' : 'Show only these'}</span>
           </button>`
        : total ? `<span class="planner-fig planner-fig-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i>Every scenario is in a programme</span>` : ''}
      <span class="sr-only" role="status">${st.only === 'none' ? `Showing only the ${plural(loose, 'scenario')} not in a programme.` : ''}</span>`;
  },

  // While programme lanes run off screen: a fade at the board's edge, and in
  // the toolbar "Showing 3–5 of 8 programmes" with ‹ › buttons.
  updateBoardEdges() {
    const nav = document.getElementById('planner-lanes-nav');
    const board = document.querySelector('#planner-root .planner-board');
    const wrap = board?.parentElement;
    if (!board || !wrap) { if (nav) nav.hidden = true; return; }
    const max = board.scrollWidth - board.clientWidth;
    const left = board.scrollLeft > 4;
    const right = board.scrollLeft < max - 4;
    wrap.classList.toggle('has-more-left', left);
    wrap.classList.toggle('has-more-right', right);
    if (!nav) return;
    nav.hidden = max <= 4;
    if (nav.hidden) return;
    // Programme lanes whose middle is in view, past the pinned unassigned lane.
    const none = board.querySelector('.planner-col-none');
    const r = board.getBoundingClientRect();
    const from = Math.max(r.left, none && getComputedStyle(none).position === 'sticky' ? none.getBoundingClientRect().right : r.left);
    const lanes = [...board.querySelectorAll('.planner-col:not(.planner-col-none)')];
    const seen = lanes.map((c, i) => {
      const b = c.getBoundingClientRect();
      const mid = b.left + b.width / 2;
      return mid >= from && mid <= r.right ? i + 1 : 0;
    }).filter(Boolean);
    const text = !seen.length ? `${lanes.length} programmes`
      : seen.length === 1 ? `Showing ${seen[0]} of ${lanes.length} programmes`
      : `Showing ${seen[0]}–${seen[seen.length - 1]} of ${lanes.length} programmes`;
    document.getElementById('planner-lanes-text').textContent = text;
    nav.querySelector('[data-board-scroll="-1"]').disabled = !left;
    nav.querySelector('[data-board-scroll="1"]').disabled = !right;
  },

  plannerBoardHtml(q, canEdit) {
    const st = this.plannerState();
    const onlyNone = st.only === 'none';
    const match = s => !q || this.scenarioMatches(s, q);
    const columns = this.plannerColumns().map(col => {
      const isNone = col.id === this.NO_PROGRAMME;
      const n = col.scenarios.length;
      // "Show only these" keeps every lane (so cards can still be dropped
      // into a programme) but empties the programme lanes of other cards.
      const shown = col.scenarios.filter(s => match(s) && (!onlyNone || isNone));
      const hidden = n - shown.length;
      const meta = isNone
        ? `<span class="fig">${n}</span> scenario${n === 1 ? '' : 's'}`
        : `<span class="fig">${n}</span> scenario${n === 1 ? '' : 's'} · <span class="fig">${this.minutesOf(col.scenarios)}</span> min run`;
      const empty = q && hidden ? `<p>No matches for “${esc(q)}”.</p>`
        : onlyNone && !isNone && n ? `<p>${n} scenario${n === 1 ? '' : 's'} hidden while showing only those not in a programme.</p>`
        : isNone ? `<p><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Every scenario is in a programme.</p>`
        : canEdit ? `<p>No scenarios yet. Drag cards here, or</p>
            <button type="button" class="btn btn-secondary btn-sm" data-col-add="${esc(col.id)}"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add scenarios</button>`
        : '<p>No scenarios yet.</p>';
      const cat = col.category;
      return `
        <section class="planner-col ${isNone ? 'planner-col-none' : ''}" data-col="${esc(col.id)}" aria-labelledby="planner-col-${esc(col.id)}">
          <header class="planner-col-head">
            <div class="planner-col-kicker">
              ${isNone
                ? '<span class="planner-col-cat"><i class="fa-solid fa-inbox" aria-hidden="true"></i> Unassigned</span>'
                : cat ? `<span class="planner-col-cat"><span class="cat-dot cat-${esc(cat.color)}" aria-hidden="true"></span>${esc(cat.name)}</span>`
                : (this.allCategories || []).length ? '<span class="planner-col-cat">No category</span>' : ''}
              ${canEdit && !isNone ? `
              <span class="planner-col-tools">
                <button type="button" class="icon-btn" data-col-add="${esc(col.id)}" aria-label="Add scenarios to ${esc(col.name)}" title="Add scenarios">
                  <i class="fa-solid fa-plus" aria-hidden="true"></i>
                </button>
                <button type="button" class="icon-btn" data-col-menu="${esc(col.id)}" aria-label="More actions for ${esc(col.name)}" aria-haspopup="menu" aria-expanded="false">
                  <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
                </button>
              </span>` : ''}
            </div>
            <h2 class="planner-col-title" id="planner-col-${esc(col.id)}" title="${esc(col.name)}">${esc(col.name)}</h2>
            <p class="planner-col-meta">${meta}${hidden && q ? ` · <span class="planner-col-filtered">${hidden} hidden by filter</span>` : ''}</p>
          </header>
          <ol class="planner-list" data-col="${esc(col.id)}">
            ${shown.map(s => this.plannerCardHtml(s, col.id, canEdit, st)).join('') || `<li class="planner-empty">${empty}</li>`}
          </ol>
        </section>`;
    }).join('');
    return `
      <div class="planner-board-wrap">
        <div class="planner-board">${columns}</div>
      </div>`;
  },

  plannerCardHtml(s, colId, canEdit, st) {
    const memberOf = this.allProgrammes.filter(p => (p.scenarioIds || []).includes(s.id));
    const others = memberOf.filter(p => p.id !== colId).map(p => p.name);
    const selected = st.selectedCol === colId && st.selected.has(s.id);
    const draft = s.status === 'draft';
    const shared = others.length > 0;
    return `
      <li class="planner-card ${selected ? 'is-selected' : ''} ${draft ? 'is-draft' : ''} ${shared ? 'is-shared' : ''}" data-sid="${esc(s.id)}" ${canEdit && !draft ? 'draggable="true"' : ''}>
        ${canEdit && !draft ? `<input type="checkbox" class="planner-check" data-select="${esc(s.id)}" ${selected ? 'checked' : ''} aria-label="Select ${esc(s.title)}">` : ''}
        <button type="button" class="planner-card-main" data-open="${esc(s.id)}">
          <span class="planner-card-top">
            <span class="scenario-code" title="${esc(s.code)}">${esc(s.code)}</span>
            <span class="planner-card-mins">${esc(s.duration)} min</span>
          </span>
          <span class="planner-card-title">${esc(s.title)}</span>
          ${draft ? '<span class="planner-card-note"><span class="badge badge-draft">Draft</span> Approve it before adding it to a programme</span>' : ''}
          ${shared ? `<span class="planner-card-shared" title="${esc(`The same scenario is also in ${others.join(', ')}`)}"><i class="fa-solid fa-link" aria-hidden="true"></i> Also in ${others.length === 1 ? esc(others[0]) : `${others.length} other programmes`}<span class="sr-only">${others.length === 1 ? '' : `: ${esc(others.join(', '))}`}</span></span>` : ''}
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
    const st = this.plannerState();
    const scenarios = this.allScenarios
      .filter(s => !q || this.scenarioMatches(s, q))
      .filter(s => st.only !== 'none' || (s.status !== 'draft' && this.membershipCount(s.id) === 0))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));

    const head = progs.map((p, i) => {
      const cat = this.programmeCategory(p);
      const n = (p.scenarioIds || []).length;
      return `
      <th scope="col" class="pm-head" data-pm-col="${i}">
        ${cat ? `<span class="pm-head-cat"><span class="cat-dot cat-${esc(cat.color)}" aria-hidden="true"></span>${esc(cat.name)}</span>` : ((this.allCategories || []).length ? '<span class="pm-head-cat">No category</span>' : '')}
        <button type="button" class="pm-head-btn" data-open-prog="${esc(p.id)}" title="Open ${esc(p.name)}">${esc(p.name)}</button>
        <span class="pm-head-count">${n} scenario${n === 1 ? '' : 's'}</span>
      </th>`;
    }).join('');

    const rows = scenarios.map(s => {
      const count = this.membershipCount(s.id);
      const cells = progs.map((p, i) => {
        const inProg = (p.scenarioIds || []).includes(s.id);
        const label = `${s.title} in ${p.name}`;
        return `<td class="pm-cell ${inProg ? 'is-in' : ''}" data-pm-col="${i}">${canEdit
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
          <td class="pm-total">${s.status === 'draft' ? '<span class="badge badge-draft">Draft</span>' : count === 0 ? '<span class="badge badge-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Not in any</span>' : count}</td>
        </tr>`;
    }).join('') || `<tr><td class="table-empty" colspan="${progs.length + 2}">${q ? `No scenarios match “${esc(q)}”.` : 'No scenarios to show.'}</td></tr>`;

    return `
      <div class="panel planner-matrix-panel">
        <div class="planner-matrix-wrap">
          <table class="planner-matrix">
            <thead>
              <tr>
                <th scope="col" class="pm-corner">Scenario</th>
                ${head}
                <th scope="col" class="pm-head pm-total-head">In how many</th>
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
      <span class="planner-bulk-text">
        <span class="planner-bulk-count">${n} scenario${n === 1 ? '' : 's'} selected</span>
        <span class="planner-bulk-from"></span>
      </span>
      <div class="planner-bulk-actions">
        ${fromNone ? '' : '<button type="button" class="btn btn-secondary btn-sm" data-bulk="move"><i class="fa-solid fa-arrow-right-arrow-left" aria-hidden="true"></i> Move to…</button>'}
        <button type="button" class="btn btn-secondary btn-sm" data-bulk="copy"><i class="fa-regular fa-copy" aria-hidden="true"></i> ${fromNone ? 'Add to…' : 'Copy to…'}</button>
        ${fromNone ? '' : '<button type="button" class="btn btn-danger btn-sm" data-bulk="remove"><i class="fa-solid fa-circle-minus" aria-hidden="true"></i> Remove</button>'}
        <button type="button" class="icon-btn planner-bulk-clear" data-bulk="clear" aria-label="Clear selection" title="Clear selection (Esc)"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>`;
    bar.querySelector('.planner-bulk-from').textContent = fromNone ? 'from Not in a programme' : `from ${colName}`;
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

    // "N not in a programme" shows only those, on either layout.
    document.getElementById('planner-summary')?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-only]');
      if (!t) return;
      st.only = st.only === t.dataset.only ? null : t.dataset.only;
      this.clearPlannerSelection();
      this.renderPlanner();
      app.syncUrl('planner', { replace: true });
      document.querySelector(`#planner-summary [data-only="${t.dataset.only}"]`)?.focus();
    });

    root.addEventListener('scroll', (e) => {
      if (e.target.classList?.contains('planner-board')) this.updateBoardEdges();
    }, true);
    window.addEventListener('resize', () => { if (app.currentView === 'planner') this.updateBoardEdges(); });

    // A scenario can be in several programmes; pointing at one card outlines
    // the same scenario in the other lanes, so it reads as one scenario
    // shared, not separate copies.
    const linkCards = (card) => {
      root.querySelectorAll('.planner-card.is-linked').forEach(c => c.classList.remove('is-linked'));
      if (!card?.classList.contains('is-shared')) return;
      root.querySelectorAll(`.planner-card[data-sid="${CSS.escape(card.dataset.sid)}"]`).forEach(c => { if (c !== card) c.classList.add('is-linked'); });
    };
    root.addEventListener('pointerover', (e) => { if (!st.drag) linkCards(e.target.closest?.('.planner-card')); });
    root.addEventListener('pointerleave', () => {
      linkCards(null);
      root.querySelectorAll('.pm-head.is-hot').forEach(h => h.classList.remove('is-hot'));
    });
    root.addEventListener('focusin', (e) => linkCards(e.target.closest?.('.planner-card')));

    // Matrix: light the programme heading of the column under the pointer.
    root.addEventListener('pointerover', (e) => {
      const cell = e.target.closest?.('[data-pm-col]');
      const col = cell?.dataset.pmCol;
      root.querySelectorAll('.pm-head.is-hot').forEach(h => { if (h.dataset.pmCol !== col) h.classList.remove('is-hot'); });
      if (col !== undefined) root.querySelector(`.pm-head[data-pm-col="${col}"]`)?.classList.add('is-hot');
    });

    // ‹ › in the toolbar page the board by the lanes in view.
    document.getElementById('planner-lanes-nav')?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-board-scroll]');
      const board = root.querySelector('.planner-board');
      const lane = board?.querySelector('.planner-col:not(.planner-col-none)');
      if (!t || !board || !lane) return;
      const step = lane.offsetWidth + 12;
      const none = board.querySelector('.planner-col-none');
      const pinned = none && getComputedStyle(none).position === 'sticky' ? none.offsetWidth + 12 : 0;
      const page = Math.max(step, Math.floor((board.clientWidth - pinned) / step) * step);
      board.scrollBy({ left: Number(t.dataset.boardScroll) * page, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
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
  // A drop that would change nothing (every dragged scenario is already in
  // the target) is refused, and the slot says why.
  plannerDropOperation(from, to, copyKey, sids = []) {
    const NONE = this.NO_PROGRAMME;
    const name = (id) => this.allProgrammes.find(p => p.id === id)?.name || 'its programme';
    const what = sids.length > 1 ? `${sids.length} scenarios` : '';
    if (to === NONE) return from === NONE ? null : { action: 'remove', effect: 'move', label: `Drop to remove ${what || 'it'} from ${name(from)}` };
    if (from !== to) {
      const target = this.allProgrammes.find(p => p.id === to);
      const already = sids.filter(id => (target?.scenarioIds || []).includes(id)).length;
      if (already && already === sids.length) {
        return { blocked: true, label: sids.length > 1 ? 'All of these are already in this programme' : 'Already in this programme' };
      }
      const note = already ? ` (${already} already here)` : '';
      if (from === NONE) return { action: 'add', effect: 'copy', label: `Add ${what || 'here'}${what ? ' here' : ''}${note}` };
      return copyKey
        ? { action: 'copy', effect: 'copy', label: `Copy ${what ? `${what} ` : ''}here, keeping ${sids.length > 1 ? 'them' : 'it'} in ${name(from)}${note}` }
        : { action: 'move', effect: 'move', label: `Move ${what ? `${what} ` : ''}here from ${name(from)}${note}` };
    }
    return { action: 'move', effect: 'move', label: 'Move here' };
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
      if (!st.drag) return; // the drag already ended
      const root = document.getElementById('planner-root');
      root?.classList.add('is-dragging');
      root?.querySelectorAll('.planner-card.is-linked').forEach(c => c.classList.remove('is-linked'));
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
    const op = this.plannerDropOperation(st.drag.from, to, e.altKey, st.drag.sids);
    if (!op) { this.plannerDropCleanup(); return; }
    // A refused drop doesn't call preventDefault, so the browser shows "no drop".
    if (!op.blocked) {
      e.preventDefault();
      e.dataTransfer.dropEffect = op.effect;
    }

    document.querySelectorAll('.planner-col.is-drop-target, .planner-col.is-drop-blocked').forEach(c => {
      if (c.dataset.col !== to) c.classList.remove('is-drop-target', 'is-drop-blocked');
    });
    const lane = list.closest('.planner-col');
    lane.classList.toggle('is-drop-target', !op.blocked);
    lane.classList.toggle('is-drop-blocked', !!op.blocked);

    let marker = document.getElementById('planner-drop');
    if (!marker) {
      marker = document.createElement('li');
      marker.id = 'planner-drop';
      marker.setAttribute('aria-hidden', 'true');
    }
    marker.className = `planner-drop${op.blocked ? ' is-blocked' : op.effect === 'copy' ? ' is-copy' : ''}${op.action === 'remove' ? ' is-remove' : ''}`;
    marker.innerHTML = `<i class="fa-solid ${op.blocked ? 'fa-ban' : op.action === 'remove' ? 'fa-circle-minus' : op.effect === 'copy' ? 'fa-plus' : 'fa-arrow-right-to-bracket'}" aria-hidden="true"></i>`;
    marker.append(document.createTextNode(op.label));
    if (op.action === 'remove' || op.blocked) {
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
    document.querySelectorAll('.planner-col.is-drop-target, .planner-col.is-drop-blocked').forEach(c => c.classList.remove('is-drop-target', 'is-drop-blocked'));
    if (all) {
      document.querySelectorAll('.planner-card.is-dragging').forEach(c => c.classList.remove('is-dragging'));
      document.getElementById('planner-root')?.classList.remove('is-dragging');
    }
  },

  plannerDrop(e) {
    const st = this.plannerState();
    const list = e.target.closest?.('.planner-list');
    if (!st.drag || !list) return;
    e.preventDefault();
    const { sids, from } = st.drag;
    const to = list.dataset.col;
    const op = this.plannerDropOperation(from, to, e.altKey, sids);
    const before = this.plannerCardBefore(list, e.clientY);
    st.drag = null;
    this.plannerDropCleanup(true);
    if (!op || op.blocked) return;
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
      // Focus goes back to the menu button first, so a dialog the item
      // opens returns there when it closes.
      btn.addEventListener('click', () => { this.closeMenu(true); item.onClick(); });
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="planner-add-submit" disabled>Add scenarios</button>
        </div>
      </form>` : `
      <p class="empty-note">Every scenario is already in this programme.</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button></div>`}`;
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
              <label class="programme-scenario-option ${allIn(p) ? 'is-unavailable' : ''}">
                <input type="radio" name="planner-target" value="${esc(p.id)}" ${p === firstOpen ? 'checked' : ''} ${allIn(p) ? 'disabled' : ''}>
                <span class="planner-add-text"><span>${esc(p.name)}</span><span class="text-xs muted">${(p.scenarioIds || []).length} scenario${(p.scenarioIds || []).length === 1 ? "" : "s"}${allIn(p) ? ` · already includes ${sids.length === 1 ? 'it' : 'them'}` : ''}</span></span>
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="planner-transfer-submit" ${firstOpen ? '' : 'disabled'}>${mode === 'move' ? 'Move' : fromNone ? 'Add' : 'Copy'}</button>
        </div>
      </form>` : `
      <p class="empty-note">There are no other programmes yet.</p>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button></div>`}`;
    const fromName = this.allProgrammes.find(p => p.id === fromCol)?.name || 'this programme';
    card.querySelector('.modal-intro').textContent = mode === 'move'
      ? `Choose where to move ${what}. ${sids.length === 1 ? 'It' : 'They'} will leave ${fromName}.`
      : fromNone ? `Choose a programme for ${what}.`
      : `Choose where to copy ${what}. ${sids.length === 1 ? 'It stays' : 'They stay'} in ${fromName} too.`;
    // The primary button names the outcome once a programme is chosen.
    const submitBtn = document.getElementById('planner-transfer-submit');
    const verb = mode === 'move' ? 'Move' : fromNone ? 'Add' : 'Copy';
    const syncSubmit = () => {
      const p = this.allProgrammes.find(x => x.id === card.querySelector('input[name="planner-target"]:checked')?.value);
      if (!submitBtn) return;
      submitBtn.disabled = !p;
      submitBtn.textContent = p ? `${verb} to ${p.name.length > 32 ? `${p.name.slice(0, 31)}…` : p.name}` : verb;
    };
    card.querySelector('#planner-transfer-form')?.addEventListener('change', syncSubmit);
    syncSubmit();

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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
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
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary">${verb} file</button>
        </div>
      </form>` : `
      <p class="empty-note">There are no other scenarios you can edit.</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button>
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

  // "UHB-UG-PE-01 Acute Pulmonary Embolism - Brief.pdf", safe on every OS.
  pdfFilename(scenario, view) {
    const base = [scenario?.code, scenario?.title].filter(Boolean).join(' ') || 'SimHub scenario';
    const clean = base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `${clean} - ${view === 'full' ? 'Full document' : 'Brief'}.pdf`;
  },

  // Blocks that must not be cut by a page break. Multi-column grids are kept
  // whole as units: a spacer placed inside one would become a grid cell.
  PDF_KEEP_TOGETHER: ['.doc-header', '.draft-banner', '.detail-section-header', '.brief-title', '.brief-subhead', '.brief-sub', '.doc-subhead', '.phase-head',
    '.phase-trigger', '.presenting', '.patient-card', '.sbar-row', '.fact-grid', '.vitals-row', '.trend',
    '.phase-track', '.outcomes-grid', '.brief-outcomes', '.split-2', '.debrief-phase', '.debrief-guidance', '.meta-table tr', '.check-list li',
    '.block-title', '.debrief-stage-head'],

  // Push any block that would straddle a page boundary onto the next page,
  // with a spacer before it. html2pdf cuts the capture every (width × page
  // ratio) pixels, so pages are measured the same way, from the top of the
  // capture container and live after each spacer. Blocks taller than a page
  // are left to break where they must.
  paginateForPdf(container, pageRatio, scale = 2) {
    if (!container || !pageRatio) return;
    // Exactly as html2pdf slices: the canvas is ceil(width) × scale pixels
    // wide, and each page floor(canvas width × ratio) pixels tall.
    const canvasWidth = Math.ceil(container.getBoundingClientRect().width) * scale;
    const pageHeight = Math.floor(canvasWidth * pageRatio) / scale;
    // html2canvas draws its own copy, whose text can sit a few pixels off
    // this layout; keep every protected block this far clear of each cut.
    const SAFETY = 16;
    const base = () => container.getBoundingClientRect().top;
    const HEADINGS = '.detail-section-header, .doc-subhead, .brief-title, .phase-head, .block-title';
    container.querySelectorAll(this.PDF_KEEP_TOGETHER.join(', ')).forEach(el => {
      if (!el.getClientRects().length) return; // hidden view
      const top0 = base();
      const r = el.getBoundingClientRect();
      const top = r.top - top0;
      let height = r.height;
      // A heading travels with the start of what follows it (up to 120px),
      // so it's never left alone at the foot of a page.
      if (el.matches(HEADINGS)) {
        const next = el.nextElementSibling || el.parentElement?.nextElementSibling;
        if (next?.getClientRects().length) {
          const n = next.getBoundingClientRect();
          height = Math.max(height, Math.min(n.bottom, n.top + 120) - r.top);
        }
      }
      if (height <= 0 || height > pageHeight * 0.95) return;
      const offset = top % pageHeight;
      if (offset + height <= pageHeight - SAFETY) return;
      const pad = document.createElement('div');
      pad.style.cssText = `display:block;height:${Math.ceil(pageHeight - offset + SAFETY)}px`;
      pad.setAttribute('aria-hidden', 'true');
      // A table row can't take a div before it; push the whole table instead.
      let target = el.tagName === 'TR' ? (el.closest('.table-scroll') || el.closest('table')) : el;
      // Headings directly above the block move with it.
      for (let i = 0; i < 2; i++) {
        const prev = target.previousElementSibling;
        if (prev && prev.matches(HEADINGS)) target = prev; else break;
      }
      if (target !== el) {
        const t = target.getBoundingClientRect();
        if (t.height > pageHeight * 0.95) return;
        pad.style.height = `${Math.ceil(pageHeight - ((t.top - top0) % pageHeight) + SAFETY)}px`;
      }
      target.parentNode.insertBefore(pad, target);
    });
  },

  // Download the open view (Brief or Full document) as a PDF. html2pdf
  // renders the page to images and saves a file; there's no print dialog.
  async exportScenarioToPDF(scenarioId) {
    const element = document.getElementById('scenario-detail-content');
    if (!element || this.pdfExporting) return;
    const view = this.detailView === 'full' ? 'full' : 'brief';
    const summary = this.allScenarios.find(s => s.id === scenarioId)
      || { code: element.querySelector('.scenario-code')?.textContent, title: element.querySelector('.doc-title')?.textContent };
    const filename = this.pdfFilename(summary, view);

    // Busy state on the button for the few seconds the capture takes.
    this.pdfExporting = true;
    const btn = document.getElementById('btn-export-pdf');
    const label = btn?.querySelector('.btn-pdf-label');
    const icon = btn?.querySelector('i');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    if (label) label.textContent = 'Preparing PDF…';
    if (icon) icon.className = 'fa-solid fa-spinner fa-spin';

    // Add printing class to body to enforce high-contrast light styles and hide layout headers
    document.body.classList.add('pdf-printing');

    // html2canvas can't parse the oklch() design tokens, so pin sRGB equivalents
    // on <html> for the duration of the capture. The values are colour-exact, so
    // the page looks the same; the inline overrides are removed afterwards.
    const tokenOverrides = srgbTokenOverrides();
    const rootStyle = document.documentElement.style;
    for (const [prop, value] of Object.entries(tokenOverrides)) rootStyle.setProperty(prop, value);
    let restoreCharts = () => {};

    const opt = {
      margin:       [12, 15, 12, 15],
      // Hidden tab panels don't render, so this exports whichever view is open.
      filename,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, logging: false, useCORS: true, letterRendering: true },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' },
      // Page breaks are placed by paginateForPdf (below), not html2pdf.
      pagebreak:    { mode: [] }
    };

    try {
      restoreCharts = await vitals.swapChartsForImages(element);
      // html2pdf lays the copy out at the page's inner width; place the page
      // breaks in that copy before it's drawn.
      const paginate = this.paginateForPdf.bind(this);
      await html2pdf().set(opt).from(element).toContainer()
        .then(function () { paginate(this.prop.container, this.prop.pageSize.inner.ratio, opt.html2canvas.scale); })
        .save();
      app.showToast(`Downloaded “${filename}”.`, 'success', 5000);
    } catch (err) {
      console.error('PDF export error:', err);
      app.showToast(`Couldn’t create the PDF (${err.message}). Try again, or use your browser’s Print → Save as PDF.`, 'error', 9000,
        { label: 'Try again', onClick: () => this.exportScenarioToPDF(scenarioId) });
    } finally {
      // Restore standard styles immediately
      document.body.classList.remove('pdf-printing');
      for (const prop of Object.keys(tokenOverrides)) rootStyle.removeProperty(prop);
      restoreCharts();
      this.pdfExporting = false;
      if (btn) { btn.disabled = this.detailView === 'files'; btn.removeAttribute('aria-busy'); }
      if (label) label.textContent = 'Download PDF';
      if (icon) icon.className = 'fa-solid fa-file-arrow-down';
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
