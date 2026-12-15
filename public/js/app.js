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
    document.getElementById('mfa-form')?.addEventListener('submit', (e) => this.handleMfa(e));
    document.getElementById('mfa-use-recovery')?.addEventListener('click', () => this.toggleRecoveryCode());
    document.getElementById('mfa-back')?.addEventListener('click', () => this.showSignInStep('password'));
    document.getElementById('setup-form')?.addEventListener('submit', (e) => this.handleSetup(e));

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
      if ((this.currentView === 'scenario-form' && components.isEditorDirty())
        || (this.currentView === 'checklists' && checklists.isDirty())) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  },

  // --- USER CHIP DROPDOWN ---

  replayTour() {
    this.closeUserMenu();
    tour.replay();
  },

  scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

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

  // Which version of SimHub is running (see lib/version.js), fetched once
  // per sign-in and shown at the foot of the menu under the user's name and
  // in the guide's "About this version". Resolves to null if unavailable.
  buildInfo: null,
  buildInfoPromise: null,
  loadBuildInfo() {
    if (!this.buildInfoPromise) {
      this.buildInfoPromise = api.getAppVersion().then(info => {
        this.buildInfo = info;
        const label = document.getElementById('user-dropdown-version');
        if (label) {
          label.textContent = `SimHub v${info.display}`;
          label.setAttribute('aria-label', `SimHub version ${info.display}${info.release ? '' : ', development build'}. About this version`);
        }
        return info;
      }).catch(() => {
        this.buildInfoPromise = null; // try again next time it's needed
        return null;
      });
    }
    return this.buildInfoPromise;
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
        return;
      }
      // No session: a server without an administrator yet shows setup.
      const { setupRequired } = await api.getSetupStatus().catch(() => ({}));
      this.showLoginScreen();
      if (setupRequired) this.showSignInStep('setup');
    } catch (err) {
      this.showLoginScreen();
    }
  },

  // The sign-in card has three steps: 'password', 'mfa' and 'setup'.
  showSignInStep(step) {
    const forms = { password: 'login-form', mfa: 'mfa-form', setup: 'setup-form' };
    for (const [name, id] of Object.entries(forms)) document.getElementById(id).hidden = name !== step;
    const text = {
      password: ['Sign in', 'Use your SimHub faculty account.'],
      mfa: ['Two-step sign-in', 'Open your authenticator app and enter the code it shows for SimHub.'],
      setup: ['Set up SimHub', 'Create the first administrator. You can add everyone else from the Users page afterwards.']
    }[step];
    document.getElementById('login-heading').textContent = text[0];
    document.getElementById('login-sub').textContent = text[1];
    document.getElementById('login-foot').hidden = step === 'setup';
    if (step === 'mfa') {
      this.toggleRecoveryCode(false);
      document.getElementById('mfa-code').value = '';
      document.getElementById('mfa-recovery').value = '';
      this.showFormError('mfa-error', '', []);
    }
    if (step === 'password') this._mfaToken = null;
    const first = { password: 'login-email', mfa: 'mfa-code', setup: 'setup-code' }[step];
    document.getElementById(first)?.focus();
  },

  // A form error is said in the form, beside the fields it concerns, and
  // stays until the next attempt.
  showFormError(errorId, message, fieldIds) {
    const error = document.getElementById(errorId);
    const fields = fieldIds.map(id => document.getElementById(id)).filter(Boolean);
    error.hidden = !message;
    error.innerHTML = message ? '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ' : '';
    if (message) error.append(message);
    fields.forEach(f => {
      if (message) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', errorId); }
      else { f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby'); }
    });
  },

  async handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const passwordField = document.getElementById('login-password');
    const fieldIds = ['login-email', 'login-password'];
    this.showFormError('login-error', '', fieldIds);
    try {
      const result = await api.login(email, passwordField.value);
      if (result.mfaRequired) {
        this._mfaToken = result.mfaToken;
        passwordField.value = '';
        this.showSignInStep('mfa');
        return;
      }
      // Silent success: the dashboard greets the user by name.
      this.onLoginSuccess(result);
    } catch (err) {
      this.showFormError('login-error', err.message, fieldIds);
      passwordField.focus();
    }
  },

  toggleRecoveryCode(force) {
    const recovery = document.getElementById('mfa-recovery-group');
    const show = typeof force === 'boolean' ? force : recovery.hidden;
    recovery.hidden = !show;
    document.getElementById('mfa-code-group').hidden = show;
    document.getElementById('mfa-use-recovery').textContent = show ? 'Use the authenticator app' : 'Use a recovery code';
    if (typeof force !== 'boolean') document.getElementById(show ? 'mfa-recovery' : 'mfa-code').focus();
  },

  async handleMfa(e) {
    e.preventDefault();
    const useRecovery = !document.getElementById('mfa-recovery-group').hidden;
    const fieldId = useRecovery ? 'mfa-recovery' : 'mfa-code';
    const value = document.getElementById(fieldId).value.trim();
    this.showFormError('mfa-error', '', ['mfa-code', 'mfa-recovery']);
    try {
      const user = await api.loginMfa(this._mfaToken, useRecovery ? { recoveryCode: value } : { code: value });
      this._mfaToken = null;
      this.onLoginSuccess(user);
      if (useRecovery) this.showToast('Recovery code used. Each code works once; make new ones under Two-step sign-in when you run low.', 'success');
    } catch (err) {
      if (err.restart) {
        this.showSignInStep('password');
        this.showFormError('login-error', err.message, ['login-email', 'login-password']);
        return;
      }
      this.showFormError('mfa-error', err.message, [fieldId]);
      document.getElementById(fieldId).select();
    }
  },

  async handleSetup(e) {
    e.preventDefault();
    const val = (id) => document.getElementById(id).value;
    const fieldIds = ['setup-code', 'setup-name', 'setup-email', 'setup-password', 'setup-confirm'];
    this.showFormError('setup-error', '', fieldIds);
    if (val('setup-password') !== val('setup-confirm')) {
      this.showFormError('setup-error', 'The passwords don’t match.', ['setup-confirm']);
      document.getElementById('setup-confirm').focus();
      return;
    }
    try {
      const user = await api.completeSetup({ code: val('setup-code'), name: val('setup-name'), email: val('setup-email'), password: val('setup-password') });
      document.getElementById('setup-form').reset();
      this.showSignInStep('password');
      this.onLoginSuccess(user);
      this.showToast('SimHub is set up. Add your colleagues from the Users page.', 'success');
    } catch (err) {
      const field = err.field ? `setup-${err.field}` : null;
      this.showFormError('setup-error', err.message, field ? [field] : []);
      if (field) document.getElementById(field)?.focus();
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
    
    this.loadBuildInfo();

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
    // Likewise when policy requires two-step sign-in and it isn't set up.
    if (user.mfaEnrolRequired) {
      components.openMfaModal({ forced: true });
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
  // The server ends a session after a spell without a request (8 hours by
  // default), and in any case at a fixed time after sign-in (12 hours by
  // default); /api/me reports both. Two minutes before the idle limit, a
  // notice offers to stay signed in; one click renews the session, as often
  // as needed. The fixed limit can't be extended, so its notice comes
  // earlier and asks the user to save and sign in again.
  SESSION_WARN_MS: 2 * 60 * 1000,
  SESSION_FIXED_WARN_MS: 10 * 60 * 1000,

  idleLimitMs() {
    return api.session?.idleTimeoutMs || 8 * 60 * 60 * 1000;
  },

  fixedEnd() {
    const t = Date.parse(api.session?.expiresAt || '');
    return Number.isFinite(t) ? t : Infinity;
  },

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
    const idleLeft = this.idleLimitMs() - (Date.now() - this.lastActivity());
    const fixedLeft = this.fixedEnd() - Date.now();
    if (idleLeft <= 0 || fixedLeft <= 0) { this.showSessionNotice(true, fixedLeft <= 0 ? 'fixed' : 'idle'); return; }
    if (fixedLeft <= this.SESSION_FIXED_WARN_MS && fixedLeft <= idleLeft) { this.showSessionNotice(false, 'fixed'); return; }
    if (idleLeft <= this.SESSION_WARN_MS) { this.showSessionNotice(false, 'idle'); return; }
    this.hideSessionNotice();
  },

  showSessionNotice(ended, reason = 'idle') {
    let box = document.getElementById('session-notice');
    const state = `${ended ? 'ended' : 'warn'}-${reason}`;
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
    const hours = Math.round(this.idleLimitMs() / 3600000);
    const idleSpan = hours >= 1 ? `${hours} hour${hours === 1 ? '' : 's'}` : `${Math.round(this.idleLimitMs() / 60000)} minutes`;
    const end = reason === 'fixed' ? this.fixedEnd() : this.lastActivity() + this.idleLimitMs();
    const at = new Date(end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    box.innerHTML = ended
      ? `<p id="session-notice-text"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${reason === 'fixed' ? 'Your session has reached its time limit and you’ve been signed out.' : `You’ve been signed out after ${idleSpan} without activity.`} Copy anything you haven’t saved, then sign in again.</p>
         <button type="button" class="btn btn-primary btn-sm" id="session-signin">Sign in again</button>`
      : reason === 'fixed'
        ? `<p id="session-notice-text"><i class="fa-regular fa-clock" aria-hidden="true"></i> For your security, sessions last a fixed time. You’ll be signed out at ${at}: save your work, then sign in again to carry on.</p>
           <button type="button" class="btn btn-primary btn-sm" id="session-signin">Sign in again now</button>`
        : `<p id="session-notice-text"><i class="fa-regular fa-clock" aria-hidden="true"></i> For your security, you’ll be signed out at ${at} because nothing has been saved or opened for nearly ${idleSpan}.</p>
           <button type="button" class="btn btn-primary btn-sm" id="session-stay">Stay signed in</button>`;
    document.getElementById('session-stay')?.addEventListener('click', () => this.staySignedIn());
    document.getElementById('session-signin')?.addEventListener('click', () => this.signInAgain(ended));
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

  // From the session notice. A session that's still open is ended first, so
  // the new sign-in starts a fresh fixed period.
  async signInAgain(ended) {
    if (!ended && this.currentView === 'scenario-form' && !(await components.confirmLeaveEditor())) return;
    components.markEditorClean?.();
    if (!ended) await api.logout();
    location.reload();
  },

  showLoginScreen() {
    this.stopSessionWatch();
    this.routeReady = false;
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-shell').style.display = 'none';
    this.updateDocumentTitle(null);
    analytics.trackView('sign-in');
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

    // New scenario (the top bar's ink button) — also available to Editors who hold at
    // least one programme allocation (the .admin-only loop above hid/disabled
    // it for non-admins, so re-enable it here when appropriate).
    const newScenarioNav = document.getElementById('nav-btn-new-scenario');
    if (newScenarioNav) {
      const canCreate = api.canCreateScenarios();
      newScenarioNav.style.display = canCreate ? 'flex' : 'none';
      if (canCreate) newScenarioNav.removeAttribute('disabled');
    }

    // Users, in the account menu (Admins)
    const adminUsersNav = document.getElementById('nav-btn-admin-users');
    if (adminUsersNav) {
      adminUsersNav.style.display = isAdmin ? 'flex' : 'none';
    }
    const analyticsNav = document.getElementById('nav-btn-analytics');
    if (analyticsNav) analyticsNav.style.display = isAdmin ? 'flex' : 'none';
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

    // Leaving the checklists with unsaved edits asks too.
    if (!force && this.currentView === 'checklists' && viewId !== 'checklists' && typeof checklists !== 'undefined' && checklists.isDirty()) {
      const fromHistory = this.applyingRoute;
      const wantedHash = location.hash;
      this.leavePending = true;
      checklists.confirmLeave().then(ok => {
        this.leavePending = false;
        if (ok) {
          if (fromHistory) this.applyRoute(wantedHash);
          else this.navigate(viewId, { force: true });
        } else if (fromHistory) {
          history.pushState(null, '', this.routeFor('checklists'));
        }
      });
      return false;
    }
    if (this.currentView === 'checklists' && viewId !== 'checklists' && typeof checklists !== 'undefined') checklists.draft = null;

    if (viewId !== this.currentView) this.clearActionToasts();
    if (this.currentView === 'guide' && viewId !== 'guide') guide.leave();
    this.currentView = viewId;
    const backToTop = document.getElementById('btn-back-to-top');
    if (backToTop) backToTop.hidden = true;
    this.closeUserMenu();

    // Highlight the matching header tab. Library is every scenario (the
    // programme view with no programme chosen); a programme stays under Home.
    const activeNavId = viewId === 'dashboard' ? 'nav-btn-home'
      : viewId === 'programme' ? (components.activeProgrammeId ? 'nav-btn-home' : 'nav-btn-library')
      : viewId === 'planner' ? 'nav-btn-library'
      : viewId === 'reviews' ? 'nav-btn-reviews'
      : viewId === 'insights' ? 'nav-btn-insights'
      : viewId === 'checklists' ? 'nav-btn-checklists'
      : viewId === 'guide' ? 'nav-btn-guide' : null;
    // The phone tab bar mirrors the top nav; "More" holds Insights, the
    // guide and the Admin pages.
    const inMore = ['nav-btn-insights', 'nav-btn-guide'].includes(activeNavId) || ['admin-users', 'recycle-bin', 'iris-import', 'analytics'].includes(viewId);
    document.querySelectorAll('header nav button, #nav-btn-guide, #tab-bar [data-nav]').forEach(btn => {
      const key = btn.dataset.nav || btn.id;
      const on = key === 'more' ? inMore : key === activeNavId;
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
    } else if (viewId === 'iris-import') {
      irisImport.render();
    } else if (viewId === 'insights') {
      insights.open();
    } else if (viewId === 'analytics') {
      analytics.open();
    } else if (viewId === 'checklists') {
      checklists.open(this.pendingChecklist || null);
      this.pendingChecklist = null;
    } else if (viewId === 'guide') {
      guide.open();
    }

    this.updateDocumentTitle(viewId);
    this.syncUrl(viewId);
    analytics.trackView(viewId);
    return true;
  },

  // --- ROUTES ---
  // Each main view and record has a stable address, so a reload keeps the
  // page and Back/Forward work:
  //   #/                         Home (dashboard), ?q= keeps a search
  //   #/programmes/<id | all>    a programme's scenarios, ?q= keeps a filter
  //   #/scenarios/<id>           a scenario, ?view=brief|full|files
  //   #/scenarios/<id>/edit      the editor
  //   #/scenarios/new            a new scenario
  //   #/reviews                  the review schedule, ?status= ?q= ?programme=
  //   #/insights                 the library at a glance, ?programme=
  //   #/checklists               session checklists, ?list= picks one
  //   #/guide                    the guide's home, ?q= keeps a search
  //   #/guide/<article>          a guide article, ?section= scrolls to one part
  //   #/organiser (?show=unassigned: only scenarios in no programme)
  //   #/users  #/recycle-bin  #/import (Admins: import from iRIS)
  //   #/analytics (Admins: site usage from Umami), ?range=24h|7d|30d|90d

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
    if (parts[0] === 'organiser') return { name: 'planner', show: params.get('show') };
    if (parts[0] === 'reviews') return { name: 'reviews', status: params.get('status') || 'all', q, programme: params.get('programme') || 'all' };
    if (parts[0] === 'insights') return { name: 'insights', programme: params.get('programme') || 'all' };
    if (parts[0] === 'checklists') return { name: 'checklists', list: params.get('list') };
    if (parts[0] === 'guide') return { name: 'guide', article: parts[1] || null, section: params.get('section'), q };
    if (parts[0] === 'users') return { name: 'admin-users' };
    if (parts[0] === 'recycle-bin') return { name: 'recycle-bin' };
    if (parts[0] === 'import') return { name: 'iris-import' };
    if (parts[0] === 'analytics') return { name: 'analytics', range: params.get('range') };
    return { name: 'unknown' };
  },

  // Phones: the tab bar's More menu.
  openMoreMenu() {
    const anchor = document.getElementById('tab-more');
    if (!anchor) return;
    components.openMenu(anchor, [
      { icon: 'fa-chart-simple', label: 'Insights', onClick: () => this.navigate('insights') },
      { icon: 'fa-table-columns', label: 'Organiser', onClick: () => this.navigate('planner') },
      { icon: 'fa-book-open', label: 'Guide', onClick: () => guide.openHome() },
      ...(api.isAdmin() ? ['sep', { icon: 'fa-users', label: 'Users', onClick: () => this.navigate('admin-users') },
        { icon: 'fa-trash-can', label: 'Recycle bin', onClick: () => this.navigate('recycle-bin') },
        { icon: 'fa-chart-line', label: 'Analytics', onClick: () => this.navigate('analytics') }] : []),
      'sep',
      { icon: 'fa-compass', label: 'Take the tour', onClick: () => this.replayTour() }
    ]);
  },

  // From the home page's "Not in a programme": the Organiser showing only
  // the scenarios in no programme.
  openOrganiserUnassigned() {
    components.plannerState().only = 'none';
    this.navigate('planner');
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
      case 'planner': return components.planner?.only === 'none' ? '#/organiser?show=unassigned' : '#/organiser';
      case 'reviews': {
        const st = components.reviewsState();
        const params = new URLSearchParams();
        if (st.status !== 'all') params.set('status', st.status);
        if (st.programme !== 'all') params.set('programme', st.programme);
        if (st.q) params.set('q', st.q);
        const query = params.toString();
        return query ? `#/reviews?${query}` : '#/reviews';
      }
      case 'insights': return insights.programme && insights.programme !== 'all' ? `#/insights?programme=${encodeURIComponent(insights.programme)}` : '#/insights';
      case 'checklists': return checklists.route();
      case 'guide': return guide.route();
      case 'admin-users': return '#/users';
      case 'recycle-bin': return '#/recycle-bin';
      case 'iris-import': return '#/import';
      case 'analytics': return analytics.range !== '7d' ? `#/analytics?range=${encodeURIComponent(analytics.range)}` : '#/analytics';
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
        case 'iris-import':
          this.navigate(api.isAdmin() ? 'iris-import' : 'dashboard');
          break;
        case 'analytics':
          if (!api.isAdmin()) { this.navigate('dashboard'); break; }
          if (analytics.RANGES[route.range]) analytics.range = route.range;
          this.navigate('analytics');
          break;
        case 'planner':
          components.plannerState().only = route.show === 'unassigned' ? 'none' : null;
          this.navigate('planner');
          break;
        case 'insights':
          insights.programme = route.programme;
          this.navigate('insights');
          break;
        case 'checklists':
          this.pendingChecklist = route.list;
          this.navigate('checklists');
          break;
        case 'guide':
          if (route.article && !guide.article(route.article)) {
            this.showNotFound('There’s no guide article at that address. It may have been renamed.');
            break;
          }
          guide.show(route);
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
      insights: 'Insights',
      checklists: 'Checklists',
      guide: guide.pageTitle(),
      'admin-users': 'Users',
      'recycle-bin': 'Recycle bin',
      'iris-import': 'Import from iRIS',
      analytics: 'Analytics',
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
