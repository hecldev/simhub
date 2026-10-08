const app = {
  currentView: 'dashboard',

  init() {
    // 1. Check Authentication on Load
    this.checkSession();

    // 2. Setup Login Form Handler
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', (e) => this.handleLogin(e));
    }

    // 3. "/" focuses the search on the programme dashboard or a programme's list
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      const searchId = { dashboard: 'programme-search', programme: 'scenario-search', planner: 'planner-search' }[this.currentView];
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
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeUserMenu();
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

    try {
      const user = await api.login(email, password);
      // Silent success: the dashboard greets the user by name.
      this.onLoginSuccess(user);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  onLoginSuccess(user) {
    // Hide login screen
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-shell').style.display = 'grid';

    // Populate user details in Header
    document.getElementById('user-display-name').innerText = user.name;
    document.getElementById('user-dropdown-name').innerText = user.name;
    document.getElementById('user-dropdown-email').innerText = user.email || '';
    document.getElementById('user-avatar').innerText = (user.name || '?').trim().charAt(0).toUpperCase();
    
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

  // Load the library, open the dashboard, and offer the welcome tour to
  // anyone who hasn't seen it once the dashboard has its data.
  async boot() {
    const loaded = components.init();
    this.navigate('dashboard');
    await loaded;
    tour.offer();
  },

  showLoginScreen() {
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-shell').style.display = 'none';
  },

  async logout() {
    this.closeUserMenu();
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
  
  navigate(viewId) {
    // The separate Programmes view was merged into the dashboard.
    if (viewId === 'programmes') viewId = 'dashboard';

    this.currentView = viewId;

    // Highlight the matching header tab
    const activeNavId = (viewId === 'dashboard' || viewId === 'programme') ? 'nav-btn-home'
      // The editor counts as "New scenario" only for a new one; editing an
      // existing scenario stays under Programmes, where it was opened.
      : viewId.startsWith('scenario-form')
        ? (document.getElementById('form-scenario-id')?.value ? 'nav-btn-home' : 'nav-btn-new-scenario')
      : viewId === 'admin-users' ? 'nav-btn-admin-users'
      : viewId === 'planner' ? 'nav-btn-planner' : null;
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
    } else if (viewId === 'admin-users') {
      components.renderAdminUsersView();
    } else if (viewId === 'recycle-bin') {
      components.renderRecycleBinView();
    }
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

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      toast.classList.add('toast-leaving');
      toast.addEventListener('animationend', () => toast.remove(), { once: true });
      setTimeout(() => toast.remove(), 300); // fallback (reduced motion)
    };
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => { close(); action.onClick(); });
      toast.appendChild(btn);
    }
    container.appendChild(toast);

    // Keep the stack tidy if messages arrive in bursts.
    while (container.children.length > 4) container.firstElementChild.remove();

    setTimeout(close, duration);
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

      const close = (result) => {
        modal.style.display = 'none';
        modal.onclick = null;
        document.removeEventListener('keydown', onKey);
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
      document.getElementById('confirm-accept-btn').focus();
    });
  }
};

// Start application
window.onload = () => app.init();
