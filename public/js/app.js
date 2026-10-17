const app = {
  currentView: 'dashboard',

  init() {
    // 1. Check Authentication on Load
    this.checkSession();
    components.watchScrollRegions();

    // 2. Setup Login Form Handler
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', (e) => this.handleLogin(e));
    }

    // 3. "/" focuses the search on the programme dashboard or a programme's
    // list. A single-key shortcut, so it can be turned off in the account
    // menu (WCAG 2.1.4), e.g. by someone using speech input.
    this.applySlashShortcut();
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || !this.slashShortcutOn() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) return;
      const searchId = { dashboard: 'programme-search', programme: 'scenario-search', planner: 'planner-search', reviews: 'review-search' }[this.currentView];
      const search = searchId && document.getElementById(searchId);
      if (search) {
        e.preventDefault();
        search.focus();
      }
    });

    // 4. Close the user-chip dropdown on any click outside it, or on Escape
    document.addEventListener('click', (e) => {
      const menu = document.getElementById('user-menu');
      if (menu && !menu.contains(e.target)) this.closeUserMenu();
    });
    // The account panel is a disclosure: Escape closes it (focus back on its
    // button), and so does moving focus out of it.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const inside = document.getElementById('user-menu')?.contains(document.activeElement);
      const open = document.getElementById('user-dropdown')?.style.display === 'block';
      this.closeUserMenu();
      if (open && inside) document.getElementById('user-chip')?.focus();
    });
    document.getElementById('user-menu')?.addEventListener('focusout', (e) => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) this.closeUserMenu();
    });

    // 5. Escape or a backdrop click dismisses an open (non-forced) modal.
    // The confirm dialog and the forced password change manage their own
    // dismissal, so they opt out via data-locked / their own handlers.
    const modal = document.getElementById('modal-container');
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && modal.style.display !== 'none' && !modal.dataset.locked && !modal.onclick) {
        components.closeModal();
      }
    });
    if (modal) {
      modal.addEventListener('mousedown', (e) => {
        if (e.target === modal && !modal.dataset.locked && !modal.onclick) components.closeModal();
      });
    }

    // 6. Back / Forward move between routes (see ROUTES below).
    window.addEventListener('popstate', () => {
      if (document.getElementById('app-shell')?.style.display === 'none') return;
      this.applyRoute(location.hash);
    });

    // 7. A "Back to top" button once a long scenario document is scrolled.
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const btn = document.getElementById('btn-back-to-top');
        if (btn) btn.hidden = !(this.currentView === 'scenario-detail' && window.scrollY > 900);
      });
    }, { passive: true });

    // 8. Closing or reloading the tab with unsaved editor changes asks first.
    window.addEventListener('beforeunload', (e) => {
      if (this.currentView === 'scenario-form' && components.isEditorDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  },

  // --- USER CHIP DROPDOWN ---

  toggleUserMenu(event) {
    // Stop the click from reaching the document handler that closes the menu.
    if (event) event.stopPropagation();
    const dropdown = document.getElementById('user-dropdown');
    if (!dropdown) return;
    const isOpen = dropdown.style.display === 'block';
    if (isOpen) this.closeUserMenu();
    else this.openUserMenu();
  },

  openUserMenu() {
    const dropdown = document.getElementById('user-dropdown');
    const chip = document.getElementById('user-chip');
    if (!dropdown) return;
    dropdown.style.display = 'block';
    if (chip) {
      chip.classList.add('open');
      chip.setAttribute('aria-expanded', 'true');
    }
  },

  closeUserMenu() {
    const dropdown = document.getElementById('user-dropdown');
    const chip = document.getElementById('user-chip');
    if (dropdown) dropdown.style.display = 'none';
    if (chip) {
      chip.classList.remove('open');
      chip.setAttribute('aria-expanded', 'false');
    }
  },

  slashShortcutOn() {
    try { return localStorage.getItem('simhub_slash_shortcut') !== 'off'; } catch { return true; }
  },

  applySlashShortcut() {
    const on = this.slashShortcutOn();
    document.body.classList.toggle('no-slash-shortcut', !on);
    document.getElementById('slash-shortcut-toggle')?.setAttribute('aria-pressed', String(on));
  },

  toggleSlashShortcut() {
    const on = !this.slashShortcutOn();
    try { localStorage.setItem('simhub_slash_shortcut', on ? 'on' : 'off'); } catch { /* storage blocked */ }
    this.applySlashShortcut();
    this.showToast(on ? 'Pressing / now jumps to search.' : 'The / shortcut is off.', 'success');
  },

  openChangePassword() {
    this.closeUserMenu();
    components.openChangePasswordModal();
  },

  async checkSession() {
    try {
      const user = await api.checkAuth();
      if (user) {
        this.onLoginSuccess(user);
      } else {
        this.showLoginScreen();
      }
    } catch (err) {
      this.showLoginScreen();
    }
  },

  async handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;

    // A failed sign-in is said in the form, beside the fields it concerns,
    // and stays until the next attempt.
    const error = document.getElementById('login-error');
    const fields = ['login-email', 'login-password'].map(id => document.getElementById(id));
    const showError = (message) => {
      error.hidden = !message;
      error.innerHTML = message ? '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ' : '';
      if (message) error.append(message);
      fields.forEach(f => {
        if (message) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', 'login-error'); }
        else { f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby'); }
      });
    };
    showError('');
    try {
      const user = await api.login(email, password);
      // Silent success: the dashboard greets the user by name.
      this.onLoginSuccess(user);
    } catch (err) {
      showError(err.message);
      fields[1].focus();
    }
  },

  onLoginSuccess(user) {
    // Hide login screen
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-shell').style.display = 'grid';
    this.startSessionWatch();

    // Populate user details in Header
    document.getElementById('user-display-name').innerText = user.name;
    // Named as it reads (name and role) even when narrow screens hide both.
    document.getElementById('user-chip').setAttribute('aria-label', `${user.name} ${user.role}, account menu`);
    document.getElementById('user-dropdown-name').innerText = user.name;
    document.getElementById('user-dropdown-email').innerText = user.email || '';
    const avatar = document.getElementById('user-avatar');
    avatar.innerText = components.initials(user.name);
    avatar.className = `user-avatar ${components.avatarClass(user.name || user.email)}`;
    
    const badge = document.getElementById('user-display-badge');
    badge.innerText = user.role;
    badge.className = user.role === 'Admin' ? 'badge badge-admin'
      : user.role === 'Editor' ? 'badge badge-editor' : 'badge badge-readonly';

    // Apply role-based visibility restrictions across DOM
    this.applyRoleRestrictions();

    // Accounts on a provisional password (seeded default, admin reset or
    // generated temp password) must rotate it first. The server rejects all
    // other API calls until then, so defer loading the app: the modal's
    // success handler boots components and navigates instead.
    if (user.mustChangePassword) {
      components.openChangePasswordModal(true);
      return;
    }

    this.boot();
  },

  // Load the library, open the page in the address bar (the dashboard by
  // default), and offer the welcome tour to anyone who hasn't seen it once
  // the dashboard has its data.
  async boot() {
    const loaded = components.init();
    const route = this.parseRoute(location.hash);
    if (route.name === 'dashboard') this.applyRoute(location.hash);
    await loaded;
    if (route.name !== 'dashboard') await this.applyRoute(location.hash);
    else components.renderDashboard();
    tour.offer();
  },

  // "Skip to main content": focus the open page's heading (or main). The
  // link handles this itself because addresses are hash routes.
  skipToMain() {
    const target = document.querySelector('main > .view-section.active h1') || document.getElementById('main-content');
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  },

  // --- Session time limit (WCAG 2.2.1) ---
  // The server ends a session after 8 hours without a request (server.js,
  // SESSION_TTL_MS). Two minutes before that, a notice offers to stay
  // signed in; one click renews the session, as often as needed.
  SESSION_TTL_MS: 8 * 60 * 60 * 1000,
  SESSION_WARN_MS: 2 * 60 * 1000,

  startSessionWatch() {
    try { localStorage.setItem('simhub_activity', String(Date.now())); } catch { /* storage blocked */ }
    clearInterval(this._sessionTimer);
    this._sessionTimer = setInterval(() => this.checkSessionTime(), 15000);
  },

  stopSessionWatch() {
    clearInterval(this._sessionTimer);
    this.hideSessionNotice();
  },

  lastActivity() {
    try { return Number(localStorage.getItem('simhub_activity')) || Date.now(); } catch { return Date.now(); }
  },

  checkSessionTime() {
    const left = this.SESSION_TTL_MS - (Date.now() - this.lastActivity());
    if (left > this.SESSION_WARN_MS) { this.hideSessionNotice(); return; }
    this.showSessionNotice(left <= 0);
  },

  showSessionNotice(ended) {
    let box = document.getElementById('session-notice');
    const state = ended ? 'ended' : 'warn';
    if (box?.dataset.state === state) return;
    if (!box) {
      box = document.createElement('div');
      box.id = 'session-notice';
      box.className = 'session-notice';
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-labelledby', 'session-notice-text');
      document.body.appendChild(box);
      this._sessionReturnFocus = document.activeElement;
    }
    box.dataset.state = state;
    const at = new Date(this.lastActivity() + this.SESSION_TTL_MS).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    box.innerHTML = ended
      ? `<p id="session-notice-text"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> You’ve been signed out after 8 hours without activity. Copy anything you haven’t saved, then sign in again.</p>
         <button type="button" class="btn btn-primary btn-sm" id="session-signin">Sign in again</button>`
      : `<p id="session-notice-text"><i class="fa-regular fa-clock" aria-hidden="true"></i> For your security, you’ll be signed out at ${at} because nothing has been saved or opened for nearly 8 hours.</p>
         <button type="button" class="btn btn-primary btn-sm" id="session-stay">Stay signed in</button>`;
    document.getElementById('session-stay')?.addEventListener('click', () => this.staySignedIn());
    document.getElementById('session-signin')?.addEventListener('click', () => location.reload());
    box.querySelector('button').focus();
  },

  hideSessionNotice() {
    const box = document.getElementById('session-notice');
    if (!box) return;
    const hadFocus = box.contains(document.activeElement);
    box.remove();
    if (hadFocus) components.restoreFocus(this._sessionReturnFocus);
    this._sessionReturnFocus = null;
  },

  async staySignedIn() {
    try {
      await api.request('/api/me');
      this.hideSessionNotice();
      this.showToast('You’re still signed in.', 'success');
    } catch {
      this.showSessionNotice(true);
    }
  },

  showLoginScreen() {
    this.stopSessionWatch();
    this.routeReady = false;
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-shell').style.display = 'none';
    this.updateDocumentTitle(null);
  },

  async logout() {
    this.closeUserMenu();
    if (this.currentView === 'scenario-form') {
      if (!(await components.confirmLeaveEditor())) return;
      components.markEditorClean();
    }
    try {
      await api.logout();
      this.showLoginScreen();
      this.showToast('You have been logged out.', 'success');
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  applyRoleRestrictions() {
    const isAdmin = api.isAdmin();
    const adminElements = document.querySelectorAll('.admin-only');
    
    adminElements.forEach(el => {
      if (isAdmin) {
        el.style.display = '';
        if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
          el.removeAttribute('disabled');
        }
      } else {
        el.style.display = 'none';
        if (el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
          el.setAttribute('disabled', 'true');
        }
      }
    });

    // The dashboard's tool sidebar is admin-only; without it the programme
    // grid takes the full width.
    document.querySelector('.dashboard-grid')?.classList.toggle('has-sidebar', isAdmin);

    // New scenario navbar nav-button — also available to Editors who hold at
    // least one programme allocation (the .admin-only loop above hid/disabled
    // it for non-admins, so re-enable it here when appropriate).
    const newScenarioNav = document.getElementById('nav-btn-new-scenario');
    if (newScenarioNav) {
      const canCreate = api.canCreateScenarios();
      newScenarioNav.style.display = canCreate ? 'flex' : 'none';
      if (canCreate) newScenarioNav.removeAttribute('disabled');
    }

    // Admin users navbar nav-button
    const adminUsersNav = document.getElementById('nav-btn-admin-users');
    if (adminUsersNav) {
      adminUsersNav.style.display = isAdmin ? 'flex' : 'none';
    }
  },

  // --- SPA ROUTING ---
  
  navigate(viewId, { force = false } = {}) {
    // The separate Programmes view was merged into the dashboard.
    if (viewId === 'programmes') viewId = 'dashboard';

    // Leaving the editor (or starting another scenario) with unsaved changes
    // asks first. Choosing to keep editing puts the editor's address back if
    // Back/Forward had already changed it.
    if (!force && this.currentView === 'scenario-form' && viewId !== 'scenario-form' && components.isEditorDirty()) {
      const fromHistory = this.applyingRoute;
      const wantedHash = location.hash;
      this.leavePending = true;
      components.confirmLeaveEditor().then(ok => {
        this.leavePending = false;
        if (ok) {
          components.markEditorClean();
          if (fromHistory) this.applyRoute(wantedHash);
          else this.navigate(viewId, { force: true });
        } else if (fromHistory) {
          history.pushState(null, '', this.routeFor('scenario-form'));
        }
      });
      return false;
    }

    if (viewId !== this.currentView) this.clearActionToasts();
    this.currentView = viewId;
    const backToTop = document.getElementById('btn-back-to-top');
    if (backToTop) backToTop.hidden = true;

    // Highlight the matching header tab
    const activeNavId = (viewId === 'dashboard' || viewId === 'programme') ? 'nav-btn-home'
      // The editor counts as "New scenario" only for a new one; editing an
      // existing scenario stays under Programmes, where it was opened.
      : viewId.startsWith('scenario-form')
        ? (document.getElementById('form-scenario-id')?.value ? 'nav-btn-home' : 'nav-btn-new-scenario')
      : viewId === 'admin-users' ? 'nav-btn-admin-users'
      : viewId === 'planner' ? 'nav-btn-planner'
      : viewId === 'reviews' ? 'nav-btn-reviews' : null;
    document.querySelectorAll('header nav button').forEach(btn => {
      const on = btn.id === activeNavId;
      btn.classList.toggle('active', on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    // Toggle CSS views sections
    const sections = document.querySelectorAll('main > .view-section');
    sections.forEach(s => s.classList.remove('active'));

    if (viewId === 'scenario-form-new') {
      components.newScenarioForm();
      return;
    }

    const activeSec = document.getElementById(`view-${viewId}`);
    if (activeSec) {
      activeSec.classList.add('active');
    }

    // Load data specific to view
    if (viewId === 'dashboard') {
      components.renderDashboard();
    } else if (viewId === 'programme') {
      components.renderProgrammeView();
    } else if (viewId === 'planner') {
      components.openPlanner();
    } else if (viewId === 'reviews') {
      components.loadReviews();
    } else if (viewId === 'admin-users') {
      components.renderAdminUsersView();
    } else if (viewId === 'recycle-bin') {
      components.renderRecycleBinView();
    }

    this.updateDocumentTitle(viewId);
    this.syncUrl(viewId);
    return true;
  },

  // --- ROUTES ---
  // Each main view and record has a stable address, so a reload keeps the
  // page and Back/Forward work:
  //   #/                         Programmes (dashboard), ?q= keeps a search
  //   #/programmes/<id | all>    a programme's scenarios, ?q= keeps a filter
  //   #/scenarios/<id>           a scenario, ?view=brief|full|files
  //   #/scenarios/<id>/edit      the editor
  //   #/scenarios/new            a new scenario
  //   #/reviews                  the review schedule, ?status= ?q= ?programme=
  //   #/organiser  #/users  #/recycle-bin

  parseRoute(hash) {
    const [path, query = ''] = String(hash || '').replace(/^#/, '').split('?');
    const params = new URLSearchParams(query);
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
    const q = params.get('q') || '';
    if (!parts.length) return { name: 'dashboard', q };
    if (parts[0] === 'programmes' && parts[1]) return { name: 'programme', id: parts[1] === 'all' ? null : parts[1], q };
    if (parts[0] === 'scenarios' && parts[1] === 'new') return { name: 'new' };
    if (parts[0] === 'scenarios' && parts[1] && parts[2] === 'edit') return { name: 'edit', id: parts[1] };
    if (parts[0] === 'scenarios' && parts[1]) return { name: 'scenario', id: parts[1], view: params.get('view') };
    if (parts[0] === 'organiser') return { name: 'planner' };
    if (parts[0] === 'reviews') return { name: 'reviews', status: params.get('status') || 'all', q, programme: params.get('programme') || 'all' };
    if (parts[0] === 'users') return { name: 'admin-users' };
    if (parts[0] === 'recycle-bin') return { name: 'recycle-bin' };
    return { name: 'unknown' };
  },

  routeFor(viewId) {
    const withQuery = (base, q) => (q ? `${base}?q=${encodeURIComponent(q)}` : base);
    switch (viewId) {
      case 'dashboard': return withQuery('#/', document.getElementById('programme-search')?.value.trim());
      case 'programme': return withQuery(`#/programmes/${encodeURIComponent(components.activeProgrammeId || 'all')}`, document.getElementById('scenario-search')?.value.trim());
      case 'scenario-detail': {
        const id = components.currentScenarioId;
        if (!id) return '#/';
        const view = components.detailView && components.detailView !== 'brief' ? `?view=${components.detailView}` : '';
        return `#/scenarios/${encodeURIComponent(id)}${view}`;
      }
      case 'scenario-form': {
        const id = document.getElementById('form-scenario-id')?.value;
        return id ? `#/scenarios/${encodeURIComponent(id)}/edit` : '#/scenarios/new';
      }
      case 'planner': return '#/organiser';
      case 'reviews': {
        const st = components.reviewsState();
        const params = new URLSearchParams();
        if (st.status !== 'all') params.set('status', st.status);
        if (st.programme !== 'all') params.set('programme', st.programme);
        if (st.q) params.set('q', st.q);
        const query = params.toString();
        return query ? `#/reviews?${query}` : '#/reviews';
      }
      case 'admin-users': return '#/users';
      case 'recycle-bin': return '#/recycle-bin';
      default: return null;
    }
  },

  // Record the current page in the address bar: a new history entry when
  // the page changes, an in-place update when only its query/view changes.
  syncUrl(viewId = this.currentView, { replace = false } = {}) {
    // Until the address has been read on boot, rendering must not rewrite it.
    if (this.applyingRoute || !this.routeReady) return;
    const target = this.routeFor(viewId);
    if (!target) return;
    const current = location.hash || '#/';
    if (target === current) return;
    const samePage = target.split('?')[0] === current.split('?')[0];
    if (replace || samePage) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
  },

  // Open the page an address points at. Records that no longer exist (or
  // that this account can't see) land on a "not found" page with a way back.
  async applyRoute(hash) {
    const route = this.parseRoute(hash);
    this.applyingRoute = true;
    try {
      switch (route.name) {
        case 'dashboard': {
          const input = document.getElementById('programme-search');
          if (input) input.value = route.q;
          this.navigate('dashboard');
          break;
        }
        case 'programme': {
          if (route.id && !components.allProgrammes.some(p => p.id === route.id)) {
            this.showNotFound('That programme doesn’t exist any more, or you don’t have access to it.');
            break;
          }
          components.activeProgrammeId = route.id;
          const input = document.getElementById('scenario-search');
          if (input) input.value = route.q;
          this.navigate('programme');
          break;
        }
        case 'scenario':
          await components.viewScenarioDetail(route.id, { view: route.view });
          break;
        case 'edit':
          if (!components.canEditScenario(route.id)) { await components.viewScenarioDetail(route.id); break; }
          await components.editScenarioForm(route.id);
          break;
        case 'new':
          if (api.canCreateScenarios()) this.navigate('scenario-form-new');
          else this.navigate('dashboard');
          break;
        case 'admin-users':
          this.navigate(api.isAdmin() ? 'admin-users' : 'dashboard');
          break;
        case 'recycle-bin':
          this.navigate(api.isAdmin() ? 'recycle-bin' : 'dashboard');
          break;
        case 'planner':
          this.navigate('planner');
          break;
        case 'reviews': {
          const st = components.reviewsState();
          const statuses = ['all', ...simRules.REVIEW_BUCKETS.map(b => b.value)];
          st.status = statuses.includes(route.status) ? route.status : 'all';
          st.programme = route.programme;
          st.q = route.q;
          const input = document.getElementById('review-search');
          if (input) input.value = route.q;
          this.navigate('reviews');
          break;
        }
        default:
          this.showNotFound('There’s no page at that address.');
      }
    } finally {
      this.applyingRoute = false;
      this.routeReady = true;
    }
    // Normalise the address (e.g. an unknown programme falls back), unless
    // the editor is still asking whether to discard changes.
    if (!this.leavePending && this.currentView !== 'not-found') this.syncUrl(this.currentView, { replace: true });
  },

  showNotFound(message) {
    const text = document.getElementById('not-found-message');
    if (text) text.textContent = message;
    this.navigate('not-found');
  },

  // Browser tab title: the page's own heading, then the product name.
  updateDocumentTitle(viewId) {
    const text = (sel) => document.querySelector(sel)?.textContent.trim();
    const page = {
      dashboard: 'Programmes',
      programme: text('#catalog-title'),
      planner: 'Organiser',
      reviews: 'Reviews',
      'admin-users': 'Users',
      'recycle-bin': 'Recycle bin',
      'scenario-form': text('#editor-title'),
      'scenario-detail': text('#scenario-detail-content .doc-title'),
      'not-found': 'Not found'
    }[viewId];
    document.title = page ? `${page} · SimHub` : 'SimHub — Clinical Simulation Scenarios';
  },

  // --- TOAST NOTIFICATIONS ---

  // Stacked, animated toasts with an auto-dismiss progress bar. Each call
  // creates its own element so rapid successive messages never clobber
  // each other. Message is injected via textContent: it can contain
  // user-controlled data (e.g. an account name or email in a message)
  // and must never be parsed as markup.
  // `action` ({ label, onClick }) adds a button, e.g. Undo; using it closes the toast.
  showToast(message, type = 'success', duration = 3500, action = null) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = type === 'error' ? 'toast toast-error' : 'toast toast-success';
    toast.style.setProperty('--toast-duration', `${duration}ms`);

    const icon = document.createElement('i');
    icon.className = `fa-solid ${type === 'error' ? 'fa-circle-xmark' : 'fa-circle-check'}`;
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(icon, text);

    // A toast with an action (Undo, Open) has no time limit: it stays until
    // it's used, dismissed (its × or Escape) or the page changes, so anyone
    // can reach it, however long that takes (WCAG 2.2.1). Plain messages
    // fade after `duration`; the live region has already announced them.
    const opener = document.activeElement;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      const hadFocus = toast.contains(document.activeElement);
      toast.classList.add('toast-leaving');
      toast.addEventListener('animationend', () => toast.remove(), { once: true });
      setTimeout(() => toast.remove(), 300); // fallback (reduced motion)
      if (hadFocus) components.restoreFocus(opener);
    };
    toast.close = close;
    if (action) {
      toast.classList.add('is-sticky');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => { close(); action.onClick(); });
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'toast-dismiss';
      dismiss.setAttribute('aria-label', 'Dismiss');
      dismiss.title = 'Dismiss';
      dismiss.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      dismiss.addEventListener('click', close);
      toast.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
      toast.append(btn, dismiss);
    }
    container.appendChild(toast);

    // Keep the stack tidy if messages arrive in bursts.
    while (container.children.length > 4) container.firstElementChild.remove();

    if (!action) setTimeout(close, duration);
  },

  // A new page makes any Undo or Open offer out of date.
  clearActionToasts() {
    document.querySelectorAll('#toast-container .toast.is-sticky').forEach(t => t.close?.());
  },

  // --- CONFIRMATION DIALOG ---

  // Styled replacement for window.confirm(). Returns a Promise<boolean>.
  // Title/message are injected via textContent because they can include
  // user-authored data (e.g. an account email in a delete prompt).
  confirm({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false } = {}) {
    return new Promise(resolve => {
      const modal = document.getElementById('modal-container');
      const card = document.getElementById('modal-card');
      if (!modal || !card) return resolve(window.confirm(message || title));

      card.innerHTML = `
        <div class="confirm-icon ${danger ? 'danger' : ''}" aria-hidden="true">
          <i class="fa-solid ${danger ? 'fa-triangle-exclamation' : 'fa-circle-question'}"></i>
        </div>
        <h2 id="confirm-title" class="confirm-title"></h2>
        <p id="confirm-message" class="confirm-message"></p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="confirm-cancel-btn"></button>
          <button type="button" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" id="confirm-accept-btn"></button>
        </div>
      `;
      card.setAttribute('aria-labelledby', 'confirm-title');
      document.getElementById('confirm-title').textContent = title;
      document.getElementById('confirm-message').textContent = message;
      document.getElementById('confirm-cancel-btn').textContent = cancelText;
      document.getElementById('confirm-accept-btn').textContent = confirmText;

      // Focus stays in the dialog and goes back to whatever opened it.
      components.openModalShell();
      const close = (result) => {
        modal.style.display = 'none';
        modal.onclick = null;
        document.removeEventListener('keydown', onKey);
        components.closeModalShell();
        resolve(result);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(false);
      };

      document.getElementById('confirm-cancel-btn').onclick = () => close(false);
      document.getElementById('confirm-accept-btn').onclick = () => close(true);
      modal.onclick = (e) => { if (e.target === modal) close(false); };
      document.addEventListener('keydown', onKey);

      modal.style.display = 'flex';
      // Destructive questions start on the safe choice, so Enter can't
      // discard work by accident.
      document.getElementById(danger ? 'confirm-cancel-btn' : 'confirm-accept-btn').focus();
    });
  }
};

// Start application
window.onload = () => app.init();
