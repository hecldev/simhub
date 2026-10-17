const api = {
  token: localStorage.getItem('simhub_token') || null,
  // Corrupted storage must not throw at script load and brick the whole app.
  user: (() => {
    try { return JSON.parse(localStorage.getItem('simhub_user')) || null; }
    catch { return null; }
  })(),

  async request(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const response = await fetch(url, { ...options, headers });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errorMsg = errData.error || `HTTP error! status: ${response.status}`;
      const error = new Error(errorMsg);
      // Field-level details for forms: validation errors and, for "mark
      // ready", what's still missing.
      error.status = response.status;
      if (Array.isArray(errData.errors)) error.errors = errData.errors;
      if (Array.isArray(errData.missing)) error.missing = errData.missing;
      throw error;
    }
    
    // Every signed-in request renews the session on the server; remember
    // when, across tabs, so the app can warn before it runs out.
    if (this.token) {
      try { localStorage.setItem('simhub_activity', String(Date.now())); } catch { /* storage blocked */ }
    }

    // Express returns 204 or empty sometimes
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  },

  async login(email, password) {
    try {
      const data = await this.request('/api/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      
      this.token = data.token;
      this.user = data.user;
      
      localStorage.setItem('simhub_token', this.token);
      localStorage.setItem('simhub_user', JSON.stringify(this.user));
      
      return data.user;
    } catch (err) {
      console.error('Login error:', err);
      throw err;
    }
  },

  async logout() {
    try {
      if (this.token) {
        await this.request('/api/logout', { method: 'POST' }).catch(() => {});
      }
    } finally {
      this.token = null;
      this.user = null;
      localStorage.removeItem('simhub_token');
      localStorage.removeItem('simhub_user');
    }
  },

  async checkAuth() {
    if (!this.token) return null;
    try {
      const data = await this.request('/api/me');
      this.user = data.user;
      localStorage.setItem('simhub_user', JSON.stringify(this.user));
      return this.user;
    } catch (err) {
      console.warn('Token expired or invalid');
      await this.logout();
      return null;
    }
  },

  isAdmin() {
    return this.user && this.user.role === 'Admin';
  },

  isEditor() {
    return this.user && this.user.role === 'Editor';
  },

  // Programmes the current Editor may edit scenarios within.
  myProgrammeIds() {
    return (this.user && Array.isArray(this.user.programmeIds)) ? this.user.programmeIds : [];
  },

  // Admins can always create scenarios; Editors only if they hold ≥1 programme.
  canCreateScenarios() {
    return this.isAdmin() || (this.isEditor() && this.myProgrammeIds().length > 0);
  },

  // Self-service: change the signed-in user's own password.
  async changeOwnPassword(currentPassword, newPassword) {
    return this.request('/api/me/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword })
    });
  },

  // Record that the welcome tour has been seen, on the account, so it isn't
  // offered again on any device.
  async markTourSeen() {
    const data = await this.request('/api/me/tour', {
      method: 'PUT',
      body: JSON.stringify({ seen: true })
    });
    if (this.user) {
      this.user.tourCompletedAt = data.tourCompletedAt;
      localStorage.setItem('simhub_user', JSON.stringify(this.user));
    }
    return data;
  },

  // --- Scenarios API ---
  async getScenarios() {
    return this.request('/api/scenarios');
  },

  async getScenario(id) {
    return this.request(`/api/scenarios/${id}`);
  },

  async createScenario(scenario) {
    return this.request('/api/scenarios', {
      method: 'POST',
      body: JSON.stringify(scenario)
    });
  },

  async updateScenario(id, scenario) {
    return this.request(`/api/scenarios/${id}`, {
      method: 'PUT',
      body: JSON.stringify(scenario)
    });
  },

  async deleteScenario(id) {
    return this.request(`/api/scenarios/${id}`, {
      method: 'DELETE'
    });
  },

  // --- Programmes API ---
  async getProgrammes() {
    return this.request('/api/programmes');
  },

  async createProgramme(prog) {
    return this.request('/api/programmes', {
      method: 'POST',
      body: JSON.stringify(prog)
    });
  },

  async updateProgramme(id, prog) {
    return this.request(`/api/programmes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(prog)
    });
  },

  async deleteProgramme(id) {
    return this.request(`/api/programmes/${id}`, {
      method: 'DELETE'
    });
  },

  // --- User Administration API ---
  async getUsers() {
    return this.request('/api/users');
  },

  async createUser(user) {
    return this.request('/api/users', {
      method: 'POST',
      body: JSON.stringify(user)
    });
  },

  // Emails may contain characters with URL meaning (%, #, ?), so the path
  // segment must be encoded or the request targets the wrong resource.
  async updateUser(email, user) {
    return this.request(`/api/users/${encodeURIComponent(email)}`, {
      method: 'PUT',
      body: JSON.stringify(user)
    });
  },

  async deleteUser(email) {
    return this.request(`/api/users/${encodeURIComponent(email)}`, {
      method: 'DELETE'
    });
  },

  async bulkUserAction(action, emails, role = null) {
    return this.request('/api/users/bulk', {
      method: 'POST',
      body: JSON.stringify({ action, emails, role })
    });
  },

  async bulkCreateUsers(users) {
    return this.request('/api/users/bulk-create', {
      method: 'POST',
      body: JSON.stringify({ users })
    });
  },

  // --- Recycle Bin API ---
  async getRecycleBin() {
    return this.request('/api/recycle-bin');
  },

  async restoreScenario(id) {
    return this.request(`/api/recycle-bin/${id}/restore`, {
      method: 'POST'
    });
  },

  async permanentlyDeleteScenario(id) {
    return this.request(`/api/recycle-bin/${id}`, {
      method: 'DELETE'
    });
  },

  // --- Backup API ---
  async exportBackup() {
    const response = await fetch('/api/backup/export', {
      headers: {
        'Authorization': `Bearer ${this.token}`
      }
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errorMsg = errData.error || `HTTP error! status: ${response.status}`;
      throw new Error(errorMsg);
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `simhub_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  async importBackup(backupData) {
    return this.request('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(backupData)
    });
  },

  // --- Programme categories ---
  async getCategories() {
    return this.request('/api/categories');
  },

  async createCategory(name, color) {
    return this.request('/api/categories', { method: 'POST', body: JSON.stringify({ name, color }) });
  },

  async updateCategory(id, fields) {
    return this.request(`/api/categories/${id}`, { method: 'PUT', body: JSON.stringify(fields) });
  },

  async deleteCategory(id) {
    return this.request(`/api/categories/${id}`, { method: 'DELETE' });
  },

  async reorderCategories(ids) {
    return this.request('/api/categories/reorder', { method: 'POST', body: JSON.stringify({ ids }) });
  },

  // --- API keys (Admins) ---
  async getApiKeys() {
    return this.request('/api/api-keys');
  },

  // Returns the key once, in `key`; it can't be retrieved again.
  async createApiKey(email, name) {
    return this.request('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ email, name })
    });
  },

  async revokeApiKey(id) {
    return this.request(`/api/api-keys/${id}`, { method: 'DELETE' });
  },

  // --- Drafts ---
  async approveScenario(id) {
    return this.request(`/api/scenarios/${id}/approve`, { method: 'POST' });
  },

  // --- Programme organiser API ---
  // action: 'add' | 'copy' | 'remove' | 'move'. Returns { programmes: [...] }
  // with every programme the change touched.
  async changeMembership({ action, scenarioIds, from = null, to = null, index = null }) {
    const body = { action, scenarioIds, from, to };
    if (Number.isInteger(index)) body.index = index;
    return this.request('/api/programmes/membership', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },

  // options: { title, code, includeFiles, resetReview }
  async duplicateScenario(id, programmeId = null, options = {}) {
    return this.request(`/api/scenarios/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ programmeId, ...options })
    });
  },

  // --- Reviews API ---
  // review: { date, reviewer, outcome, notes, nextReviewDue }
  async recordReview(ids, review) {
    return this.request('/api/scenarios/reviews', {
      method: 'POST',
      body: JSON.stringify({ ids, ...review })
    });
  },

  async rescheduleReviews(ids, nextReviewDue, reason = '') {
    return this.request('/api/scenarios/reschedule', {
      method: 'POST',
      body: JSON.stringify({ ids, nextReviewDue, reason })
    });
  },

  // changes: [{ id, title?, code? }]
  async renameScenarios(changes) {
    return this.request('/api/scenarios/rename', {
      method: 'POST',
      body: JSON.stringify({ changes })
    });
  },

  // --- Scenario files API ---
  async getFiles(scenarioId) {
    return this.request(`/api/scenarios/${scenarioId}/files`);
  },

  // File bytes as a Blob. Fetched with the bearer token, then shown through a
  // blob URL, so files are never reachable by a bare link.
  async getFileBlob(scenarioId, fileId) {
    const response = await fetch(`/api/scenarios/${scenarioId}/files/${fileId}`, {
      headers: { 'Authorization': `Bearer ${this.token}` }
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP error! status: ${response.status}`);
    }
    return response.blob();
  },

  async uploadFile(scenarioId, file) {
    return this.request(`/api/scenarios/${scenarioId}/files`, {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name)
      },
      body: file
    });
  },

  async renameFile(scenarioId, fileId, name) {
    return this.request(`/api/scenarios/${scenarioId}/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name })
    });
  },

  async deleteFile(scenarioId, fileId) {
    return this.request(`/api/scenarios/${scenarioId}/files/${fileId}`, {
      method: 'DELETE'
    });
  },

  // mode: 'copy' or 'move'
  async transferFile(scenarioId, fileId, targetScenarioId, mode) {
    return this.request(`/api/scenarios/${scenarioId}/files/${fileId}/transfer`, {
      method: 'POST',
      body: JSON.stringify({ targetScenarioId, mode })
    });
  },

  // --- Versions and manikin export ---
  async getVersions(scenarioId) {
    return this.request(`/api/scenarios/${scenarioId}/versions`);
  },

  async getVersion(scenarioId, seq) {
    return this.request(`/api/scenarios/${scenarioId}/versions/${encodeURIComponent(seq)}`);
  },

  // Fetch a file the server sends as an attachment and save it under the
  // name the server gives. Errors carry the server's message and, for an
  // export that can't be built, its `problems`.
  async download(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { 'Authorization': `Bearer ${this.token}`, ...(options.headers || {}) }
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const error = new Error(errData.error || `HTTP error! status: ${response.status}`);
      error.status = response.status;
      if (Array.isArray(errData.problems)) error.problems = errData.problems;
      if (Array.isArray(errData.rows)) error.rows = errData.rows;
      throw error;
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    const plain = /filename="([^"]+)"/i.exec(disposition);
    let name = 'download';
    try { name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : name; } catch { /* keep default */ }
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    return { name, size: blob.size, headers: response.headers };
  },

  async exportLleap(scenarioId, seq = null) {
    return this.download(`/api/scenarios/${scenarioId}/export/lleap${seq ? `?version=${encodeURIComponent(seq)}` : ''}`);
  },

  async exportLleapBundle(scenarioIds) {
    return this.download('/api/export/lleap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioIds })
    });
  },

  async importLleap(file, programmeId = null) {
    return this.request('/api/import/lleap', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
        ...(programmeId ? { 'X-Programme-Id': programmeId } : {})
      },
      body: file
    });
  }
};
