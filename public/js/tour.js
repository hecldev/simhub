// Welcome tour: a short walkthrough of where things live, tailored to the
// user's role. It's offered once per account after the first sign-in (the
// server records that it was seen) and can be replayed from the user menu.
//
// A scrim with a cut-out spotlights one part of the real interface at a time,
// with a card beside it explaining what it's for. The tour moves between views
// itself (programmes, an example scenario, the organiser) and drops any stop
// whose element isn't on screen for this user, so the count stays honest.

const tour = {
  active: false,
  steps: [],
  index: -1,
  goToken: 0,

  // Called once the dashboard has loaded: start with the welcome card for
  // anyone who hasn't seen the tour.
  offer() {
    if (this.active || !api.user || api.user.tourCompletedAt || api.user.mustChangePassword) return;
    if (document.getElementById('modal-container')?.style.display === 'flex') return;
    this.start({ intro: true });
  },

  // From the user menu. The tour changes page, so leaving the editor asks first.
  async replay() {
    if (this.active) return;
    if (app.currentView.startsWith('scenario-form')) {
      if (!(await components.confirmLeaveEditor('The tour moves between pages, so your unsaved changes to this scenario would be lost.'))) return;
      components.markEditorClean();
    }
    this.start({ intro: false });
  },

  start({ intro }) {
    this.active = true;
    this.firstRun = intro;
    this.returnFocus = document.activeElement;
    // Show every programme while the tour runs (a remembered category tab can
    // be empty); the viewer's tab comes back when it ends.
    this.savedCategory = components._activeCategory;
    components._activeCategory = 'all';
    if (app.currentView !== 'dashboard') app.navigate('dashboard');
    else components.renderProgrammeCards();
    this.steps = this.buildSteps(intro);
    this.mount();
    this.go(0);
  },

  // --- STEPS ---

  // A finished scenario to show as the example, preferring one in a programme.
  sampleScenario() {
    const inProgramme = new Set(components.allProgrammes.flatMap(p => Array.isArray(p.scenarioIds) ? p.scenarioIds : []));
    const ready = components.allScenarios.filter(s => s.status !== 'draft');
    return ready.find(s => inProgramme.has(s.id)) || ready[0] || null;
  },

  roleSummary() {
    const role = api.user?.role;
    if (role === 'Admin') {
      return { badge: 'badge-admin', text: 'You can manage everything: scenarios, programmes, categories and people.' };
    }
    if (role === 'Editor') {
      return {
        badge: 'badge-editor',
        text: api.canCreateScenarios()
          ? 'You can write and edit scenarios in the programmes you’re assigned to.'
          : 'Once an Admin assigns you a programme, you can write and edit its scenarios.'
      };
    }
    return { badge: 'badge-readonly', text: 'You can browse every scenario, brief from it and export it as a PDF.' };
  },

  buildSteps(intro) {
    const isAdmin = api.isAdmin();
    const canCreate = api.canCreateScenarios();
    // Keyboard and drag tips only help people with a keyboard and mouse.
    const desktop = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const copyKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥ Option' : 'Alt';
    const sample = this.sampleScenario();
    const hasCategories = (components.allCategories || []).length > 0;
    const shown =(id) => { const el = document.getElementById(id); return !!el && !el.hidden; };

    const steps = [
      intro && { id: 'welcome', intro: true },
      {
        id: 'nav',
        view: 'dashboard',
        target: () => [...document.querySelectorAll('.nav-links .nav-button')].filter(b => b.style.display !== 'none'),
        title: 'Find your way around',
        body: `<p>The top bar is on every page. <strong>Programmes</strong> is your home page, the <strong>Organiser</strong> shows the whole curriculum at once, and <strong>Reviews</strong> keeps track of when each scenario is due for review.</p>`
      },
      {
        id: 'search',
        view: 'dashboard',
        target: () => document.getElementById('programme-search')?.closest('.search-box'),
        title: 'Search everything',
        body: `<p>Find any programme or scenario by its title, code or a word from its summary.${desktop ? ' Press <kbd>/</kbd> to jump here from anywhere on the page.' : ''}</p>`
      },
      // Without categories, only Admins see the bar (as a prompt to add one).
      shown('programme-category-bar') && (hasCategories ? {
        id: 'categories',
        view: 'dashboard',
        target: () => document.getElementById('programme-category-bar'),
        title: 'Browse by category',
        body: `<p>Programmes are grouped into colour-coded categories. Choose a tab to see one group, or <strong>All</strong> to see everything.</p>`
          + (isAdmin ? `<p>Use <strong>New category</strong> and the sliders button to add, rename, recolour or reorder them.</p>` : '')
      } : {
        id: 'categories',
        view: 'dashboard',
        target: () => document.getElementById('programme-category-bar'),
        title: 'Group programmes',
        body: `<p>Sort programmes into colour-coded categories, such as Undergraduate or Foundation, and they appear here as tabs. Choose <strong>New category</strong> to add the first one.</p>`
      }),
      {
        id: 'programmes',
        view: 'dashboard',
        target: () => document.querySelector('#programmes-grid .programme-card:not(.programme-card-all)')
          || document.querySelector('#programmes-grid .programme-card-all'),
        title: 'Open a programme',
        body: `<p>Each programme is a teaching track, such as a year group or an induction. Open one to see its scenarios, their codes and run times.</p>
               <p><strong>All scenarios</strong>, at the end of the list, includes any not yet in a programme.</p>`
      },
      shown('dashboard-drafts') && {
        id: 'drafts',
        view: 'dashboard',
        target: () => document.getElementById('dashboard-drafts'),
        title: 'Drafts',
        body: `<p>Drafts saved in the editor, and scenarios written by an AI assistant or a script, wait here until they're ready for use. Each shows what it still needs.</p><p>Open one to finish it in the editor, or check the clinical content and mark it ready.</p>`
      },
      isAdmin && {
        id: 'sidebar',
        view: 'dashboard',
        target: () => document.getElementById('dashboard-sidebar'),
        title: 'Library tools',
        body: `<p>Start a new scenario or programme here. The <strong>⋯</strong> button holds the <strong>Recycle bin</strong>, which restores deleted scenarios, and <strong>Export library</strong>, which saves a full backup you can import later.</p>`
      },
      sample && {
        id: 'scenario',
        prepare: async () => {
          if (app.currentView !== 'scenario-detail') await components.viewScenarioDetail(sample.id);
        },
        target: () => document.querySelector('#view-scenario-detail > .page-header'),
        title: 'Read a scenario',
        context: `Example: <span class="scenario-code">${esc(sample.code)}</span> ${esc(sample.title)}`,
        body: `<p><strong>Brief</strong> is a one-page sheet for running the session. <strong>Full document</strong> has every section of the template, and <strong>Files</strong> holds handouts, ECGs and images.</p>
               <p><strong>Export PDF</strong> saves the open view, ready to print.${
                 components.canEditScenario(sample.id) ? ' <strong>Edit</strong> opens the scenario in the editor.'
                 : api.isEditor() ? ' You can edit the scenarios in your own programmes.' : ''}</p>`
      },
      {
        id: 'organiser',
        view: 'planner',
        target: () => document.querySelector('#view-planner .planner-toolbar'),
        title: 'See the whole curriculum',
        body: `<p><strong>Board</strong> shows each programme as a column of scenario cards. <strong>Matrix</strong> lays scenarios against programmes, so overlaps stand out.</p>`
          + (isAdmin && desktop ? `<p>Drag a card to move it to another programme. Hold <kbd>${copyKey}</kbd> as you drop to copy it instead.</p>` : '')
      },
      {
        id: 'reviews',
        view: 'reviews',
        target: () => document.getElementById('reviews-tiles'),
        title: 'Keep scenarios up to date',
        body: `<p><strong>Reviews</strong> shows when each scenario was written, when it was last reviewed and by whom, and when it’s next due. Overdue and due-soon scenarios are highlighted; choose a figure to see just those.</p>`
          + (isAdmin || api.isEditor() ? `<p>Record a review, move a due date, rename or copy scenarios from each row’s <strong>⋯</strong> menu, or tick several to do it in bulk.</p>` : '')
      },
      canCreate && {
        id: 'new-scenario',
        view: 'dashboard',
        target: () => document.getElementById('nav-btn-new-scenario'),
        title: 'Write a scenario',
        body: `<p>The editor follows the master template, from the overview and timings to governance and sign-off. Each step says what it needs to be complete.</p><p><strong>Save draft</strong> is always at the bottom of the screen. The final <strong>Review</strong> step shows what’s still needed and previews the faculty brief before you mark a scenario ready for use.</p>`
      },
      isAdmin && {
        id: 'users',
        view: 'dashboard',
        target: () => document.getElementById('nav-btn-admin-users'),
        title: 'People and access',
        body: `<p>Add faculty accounts, set each person’s role, and choose which programmes an Editor can change. API keys for scripts and AI assistants are here too.</p>`
      },
      {
        id: 'guide',
        view: 'dashboard',
        target: () => document.getElementById('nav-btn-guide'),
        title: 'Help on every page',
        body: `<p>The <strong>?</strong> button opens the guide at the article for the page you’re on: step-by-step help with everything SimHub does, and a search to find any answer.</p>`
      },
      {
        id: 'account',
        view: 'dashboard',
        target: () => document.getElementById('user-chip'),
        title: 'Your account',
        body: `<p>Change your password or sign out from this menu. You can take this tour again, or open the <strong>Guide</strong>, from here at any time.</p>`
      }
    ];
    return steps.filter(Boolean);
  },

  // --- LAYER ---

  mount() {
    const layer = document.createElement('div');
    layer.className = 'tour-layer';
    layer.innerHTML = `
      <div class="tour-spotlight is-empty" aria-hidden="true"></div>
      <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" tabindex="-1"></div>
      <p class="sr-only" aria-live="polite" id="tour-live"></p>`;
    document.body.appendChild(layer);
    this.layer = layer;
    this.spot = layer.querySelector('.tour-spotlight');
    this.card = layer.querySelector('.tour-card');
    this.target = null;

    // The page underneath can't be reached while the tour runs.
    document.getElementById('app-shell').inert = true;

    this.card.addEventListener('click', (e) => {
      const action = e.target.closest('[data-tour]')?.dataset.tour;
      if (action === 'next') this.next();
      else if (action === 'back') this.back();
      else if (action === 'close') this.close();
    });

    this.onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); this.next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); this.back(); }
      else if (e.key === 'Tab') this.trapTab(e);
    };
    this.onMove = () => {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => { this.frame = null; this.position(); });
    };
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onMove);
    window.addEventListener('scroll', this.onMove, { capture: true, passive: true });
  },

  trapTab(e) {
    const items = [...this.card.querySelectorAll('button:not(:disabled)')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const nextIdx = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1);
    e.preventDefault();
    items[nextIdx].focus();
  },

  // --- MOVING BETWEEN STOPS ---

  next() {
    if (this.index >= this.steps.length - 1) this.finish();
    else this.go(this.index + 1, 1);
  },

  back() {
    const firstStop = this.steps[0]?.intro ? 1 : 0;
    if (this.index > firstStop) this.go(this.index - 1, -1);
  },

  async go(i, dir = 1) {
    const token = ++this.goToken;
    while (i >= 0 && i < this.steps.length) {
      const step = this.steps[i];
      // Changing page: hide the card and close the cut-out until the next
      // stop is on screen, so nothing points at the old page.
      const changingPage = (step.view && app.currentView !== step.view) || (step.prepare && app.currentView !== 'scenario-detail');
      if (changingPage) {
        this.card.classList.add('is-waiting');
        this.target = null;
        this.position();
      }
      if (step.view && app.currentView !== step.view) app.navigate(step.view);
      if (step.prepare) await step.prepare();
      // A new page may still be loading; on the current page a missing
      // element won't appear, so move straight on.
      const el = step.intro ? null : await this.waitForTarget(step, changingPage ? 3000 : 0);
      if (token !== this.goToken || !this.active) return;
      if (step.intro || el) {
        this.index = i;
        await this.show(step, el);
        return;
      }
      // Not on screen for this user (or failed to load): drop the stop.
      this.steps.splice(i, 1);
      if (dir < 0) i -= 1;
    }
    if (dir < 0) this.go(0, 1);
    else this.finish();
  },

  // Targets can be a single element or a group (spotlit as one).
  resolveTarget(step) {
    const found = step.target();
    const els = (Array.isArray(found) ? found : [found]).filter(el => el && el.getClientRects().length);
    return els.length ? els : null;
  },

  waitForTarget(step, timeout = 3000) {
    return new Promise(resolve => {
      const started = Date.now();
      const check = () => {
        const els = this.resolveTarget(step);
        if (els || Date.now() - started > timeout) return resolve(els);
        setTimeout(check, 50);
      };
      check();
    });
  },

  async show(step, els) {
    this.target = els;
    this.renderCard(step);

    if (els) {
      const el = els[0];
      const inHeader = !!el.closest('.app-header');
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      if (inHeader) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        const r = this.unionRect(els);
        const top = document.querySelector('.app-header')?.getBoundingClientRect().bottom || 0;
        const reserve = window.innerWidth <= 720 ? this.card.offsetHeight + 24 : 0;
        if (r.top < top + 16 || r.bottom > window.innerHeight - 16 - reserve) {
          const tall = r.height > window.innerHeight - top - reserve - 48;
          el.scrollIntoView({ block: tall || reserve ? 'start' : 'center', behavior });
          await this.settleScroll();
          // The sticky header covers whatever "start" put under it.
          const after = this.unionRect(els);
          if (after.top < top + 16) window.scrollBy({ top: after.top - top - 24, behavior: 'auto' });
        }
      }
    }
    if (!this.active) return;

    this.position();
    this.card.classList.remove('tour-card-in', 'is-waiting');
    void this.card.offsetWidth; // restart the entrance animation
    this.card.classList.add('tour-card-in');

    const live = document.getElementById('tour-live');
    if (live) live.textContent = `${this.card.querySelector('.tour-count')?.textContent || ''} ${this.card.querySelector('#tour-title').textContent}. ${this.card.querySelector('#tour-body').textContent.replace(/\s+/g, ' ').trim()}`;
    this.card.querySelector('[data-tour="next"]')?.focus({ preventScroll: true });
  },

  settleScroll() {
    return new Promise(resolve => {
      let last = null, still = 0, frames = 0;
      const tick = () => {
        const y = window.scrollY;
        still = y === last ? still + 1 : 0;
        last = y;
        if (still >= 3 || ++frames > 90) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  },

  // --- RENDERING ---

  renderCard(step) {
    const hasIntro = this.steps[0]?.intro;
    const offset = hasIntro ? 1 : 0;
    const total = this.steps.length - offset;
    this.card.classList.toggle('is-intro', !!step.intro);

    if (step.intro) {
      const first = String(api.user?.name || '').trim().split(/\s+/)[0];
      const role = this.roleSummary();
      this.card.innerHTML = `
        <span class="brand-mark tour-mark" aria-hidden="true"><i class="fa-solid fa-heart-pulse"></i></span>
        <h2 id="tour-title" class="tour-title">Welcome to SimHub${first ? `, ${esc(first)}` : ''}</h2>
        <div id="tour-body" class="tour-body">
          <p>SimHub is your faculty’s shared library of clinical simulation scenarios. This short tour shows you where everything lives.</p>
          <p class="tour-role"><span class="badge ${role.badge}">${esc(api.user?.role || '')}</span><span>${role.text}</span></p>
        </div>
        <div class="tour-foot">
          <span class="tour-meta"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${total} stops · about a minute</span>
          <div class="tour-actions">
            <button type="button" class="btn btn-secondary" data-tour="close">Not now</button>
            <button type="button" class="btn btn-primary" data-tour="next">Show me around</button>
          </div>
        </div>`;
      return;
    }

    const n = this.index - offset + 1;
    const last = this.index === this.steps.length - 1;
    const dots = Array.from({ length: total }, (_, k) =>
      `<span class="${k + 1 === n ? 'is-current' : k + 1 < n ? 'is-done' : ''}"></span>`).join('');
    this.card.innerHTML = `
      <div class="tour-card-head">
        <p class="tour-count">${n} of ${total}</p>
        <button type="button" class="icon-btn" data-tour="close" aria-label="Close tour">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
      <h2 id="tour-title" class="tour-title">${step.title}</h2>
      ${step.context ? `<p class="tour-context">${step.context}</p>` : ''}
      <div id="tour-body" class="tour-body">${step.body}</div>
      <div class="tour-foot">
        <div class="tour-progress" aria-hidden="true">${dots}</div>
        <div class="tour-actions">
          ${n > 1 ? '<button type="button" class="btn btn-secondary" data-tour="back">Back</button>' : ''}
          <button type="button" class="btn btn-primary" data-tour="next">${last ? 'Finish' : 'Next <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'}</button>
        </div>
      </div>`;
  },

  unionRect(els) {
    const rects = els.map(el => el.getBoundingClientRect());
    const left = Math.min(...rects.map(r => r.left));
    const top = Math.min(...rects.map(r => r.top));
    const right = Math.max(...rects.map(r => r.right));
    const bottom = Math.max(...rects.map(r => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  },

  // Place the spotlight over the target and the card beside it: below, then
  // above, right or left, whichever fits first. Phones dock the card to the
  // bottom (or top, if the target is down there).
  position() {
    if (!this.active || !this.card) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const gap = 16, pad = 8, offset = 12;
    const card = this.card, spot = this.spot;
    const cw = card.offsetWidth, ch = card.offsetHeight;

    if (!this.target) {
      spot.classList.add('is-empty');
      Object.assign(spot.style, { left: `${vw / 2}px`, top: `${vh / 2}px`, width: '0px', height: '0px' });
      Object.assign(card.style, { left: `${Math.max(gap, (vw - cw) / 2)}px`, top: `${Math.max(gap, (vh - ch) / 2)}px` });
      return;
    }

    const r = this.unionRect(this.target);
    const s = {
      left: Math.max(r.left - pad, 4),
      top: Math.max(r.top - pad, 4),
      right: Math.min(r.right + pad, vw - 4),
      bottom: Math.min(r.bottom + pad, vh - 4)
    };
    const pill = this.target.length === 1 && parseFloat(getComputedStyle(this.target[0]).borderRadius) >= 100;
    spot.classList.remove('is-empty');
    Object.assign(spot.style, {
      left: `${s.left}px`,
      top: `${s.top}px`,
      width: `${Math.max(0, s.right - s.left)}px`,
      height: `${Math.max(0, s.bottom - s.top)}px`,
      borderRadius: pill ? '999px' : ''
    });

    const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));
    let left, top;
    if (vw <= 720) {
      left = (vw - cw) / 2;
      const bottomTop = vh - ch - offset;
      top = s.bottom > bottomTop - offset && s.top > ch + 2 * offset ? offset : bottomTop;
    } else {
      const alignX = clamp(s.left, gap, vw - cw - gap);
      const alignY = clamp(s.top, gap, vh - ch - gap);
      const options = [
        [alignX, s.bottom + offset, s.bottom + offset + ch <= vh - gap],
        [alignX, s.top - offset - ch, s.top - offset - ch >= gap],
        [s.right + offset, alignY, s.right + offset + cw <= vw - gap],
        [s.left - offset - cw, alignY, s.left - offset - cw >= gap]
      ];
      const fit = options.find(o => o[2]);
      [left, top] = fit ? fit : [(vw - cw) / 2, vh - ch - gap];
    }
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  },

  // --- ENDING ---

  finish() {
    this.close({ finished: true });
  },

  close({ finished = false } = {}) {
    if (!this.active) return;
    this.active = false;
    this.goToken++;

    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onMove);
    window.removeEventListener('scroll', this.onMove, { capture: true });
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
    document.getElementById('app-shell').inert = false;

    components._activeCategory = this.savedCategory;
    if (app.currentView === 'dashboard') components.renderProgrammeCards();

    const layer = this.layer;
    this.layer = this.card = this.spot = this.target = null;
    layer.classList.add('tour-leaving');
    layer.addEventListener('animationend', () => layer.remove(), { once: true });
    setTimeout(() => layer.remove(), 300); // fallback (reduced motion)

    // Seen means seen, whether finished or dismissed: don't offer it again.
    if (!api.user?.tourCompletedAt) {
      api.markTourSeen().catch(err => console.warn('Could not record the tour as seen:', err.message));
    }
    // Someone who stops early on their first visit can't see where to find it again.
    if (this.firstRun && !finished) {
      app.showToast('You can take the tour any time from the menu under your name.', 'success', 5000);
    }

    const back = finished ? document.getElementById('user-chip') : this.returnFocus;
    if (back && back.isConnected && back.getClientRects().length) back.focus({ preventScroll: true });
  }
};
