// Checklists: prompting questions for the technician and the educator on the
// day of a simulation session (#/checklists). A reference to talk through,
// not a form: nothing is ticked or recorded. One tab per checklist; each
// groups its questions under when they apply ("Before the first scenario"),
// numbered straight through. Print gives each checklist its own A4 page.
//
// Admins get Edit, which swaps the sheet for an editor of the same checklist:
// title and intro, then each section's heading and questions, every question
// with its sub-points (one per line). Changes are held in a draft until Save.

const checklists = {
  data: null,        // { lists, updatedAt, updatedBy, custom }
  active: null,      // id of the checklist shown
  draft: null,       // { lists } while editing, else null
  baseline: null,    // JSON of the draft when editing began, for "unsaved?"
  saving: false,
  STORE_KEY: 'simhub.checklistTab',

  async open(listId = null) {
    if (listId) this.active = listId;
    else if (!this.active) {
      try { this.active = localStorage.getItem(this.STORE_KEY); } catch { /* per-browser only */ }
    }
    this.bind();
    if (this.data) this.render();
    else this.renderLoading();
    try {
      this.data = await api.getChecklists();
    } catch (err) {
      app.showToast('Failed to load the checklists: ' + err.message, 'error');
      if (!this.data) this.renderError(err.message);
      return;
    }
    if (app.currentView === 'checklists' && !this.draft) this.render();
  },

  lists() { return (this.draft || this.data)?.lists || []; },

  current() {
    const lists = this.lists();
    return lists.find(l => l.id === this.active) || lists[0] || null;
  },

  // The first checklist has the plain address; others add ?list=. Before
  // the checklists arrive, keep whatever the address asked for.
  route() {
    const lists = this.lists();
    const id = lists.length ? this.current()?.id : this.active;
    return id && id !== lists[0]?.id ? `#/checklists?list=${encodeURIComponent(id)}` : '#/checklists';
  },

  select(id) {
    if (!this.lists().some(l => l.id === id)) return;
    this.active = id;
    try { localStorage.setItem(this.STORE_KEY, id); } catch { /* per-browser only */ }
    this.render();
    app.syncUrl('checklists', { replace: true });
  },

  // --- Reading ------------------------------------------------------------

  count(list) { return list.groups.reduce((n, g) => n + g.items.length, 0); },

  renderLoading() {
    const root = document.getElementById('checklists-root');
    if (root) root.innerHTML = '<div class="cl-loading" role="status">Loading checklists…</div>';
  },

  renderError(message) {
    const root = document.getElementById('checklists-root');
    if (!root) return;
    root.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <h3>The checklists couldn’t be loaded</h3>
        <p>${esc(message)}</p>
        <button type="button" class="btn btn-secondary" data-click="checklists.open"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Try again</button>
      </div>`;
  },

  render() {
    const root = document.getElementById('checklists-root');
    if (!root) return;
    this.renderActions();
    if (this.draft) { this.renderEditor(root); return; }
    const lists = this.lists();
    const current = this.current();
    if (!current) { root.innerHTML = ''; return; }
    this.active = current.id;

    const tabs = lists.map(l => `
      <button type="button" class="view-switch-btn ${l.id === current.id ? 'active' : ''}" role="tab" id="cl-tab-${esc(l.id)}"
        aria-selected="${l.id === current.id}" aria-controls="cl-sheet-${esc(l.id)}" tabindex="${l.id === current.id ? 0 : -1}"
        data-click="checklists.select" data-arg="${esc(l.id)}">
        ${esc(l.title)} <span class="tab-count">${this.count(l)}</span>
      </button>`).join('');

    const edited = this.data?.custom && this.data.updatedAt
      ? `<p class="cl-edited">Last edited by ${esc(this.data.updatedBy || 'an Admin')} on ${esc(this.formatDate(this.data.updatedAt))}.</p>`
      : '';

    root.innerHTML = `
      <div class="cl-bar">
        <div class="view-switch cl-tabs" role="tablist" aria-label="Checklist">${tabs}</div>
        <p class="cl-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Prompts to talk through together. Nothing is ticked or recorded.</p>
      </div>
      ${lists.map(l => this.sheetHtml(l, l.id === current.id)).join('')}
      ${edited}`;
  },

  // One checklist as a sheet. Every sheet is in the page so Print can show
  // them all; only the chosen one is visible on screen.
  sheetHtml(list, shown) {
    let n = 0;
    const groups = list.groups.filter(g => g.items.length).map(g => {
      const start = n + 1;
      n += g.items.length;
      return `
        <section class="cl-group" aria-labelledby="cl-g-${esc(g.id)}">
          <h3 class="cl-group-head" id="cl-g-${esc(g.id)}">${esc(g.heading)}</h3>
          <ol class="cl-items" start="${start}">
            ${g.items.map((item, i) => `
              <li class="cl-item">
                <span class="cl-num" aria-hidden="true">${start + i}</span>
                <div class="cl-body">
                  <p class="cl-question">${esc(item.text)}</p>
                  ${item.details.length ? `<ul class="cl-details ${this.stacked(item.details) ? 'is-stacked' : ''}">${item.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
                </div>
              </li>`).join('')}
          </ol>
        </section>`;
    }).join('');
    return `
      <article class="panel cl-sheet ${shown ? 'is-shown' : ''}" id="cl-sheet-${esc(list.id)}" role="tabpanel" aria-labelledby="cl-tab-${esc(list.id)}">
        <header class="cl-sheet-head">
          <p class="cl-kicker">Session checklist</p>
          <h2 class="cl-title">${esc(list.title)}</h2>
          ${list.intro ? `<p class="cl-intro">${esc(list.intro)}</p>` : ''}
        </header>
        ${groups}
      </article>`;
  },

  // Short lists of a few words sit on one line; longer ones stack.
  stacked(details) {
    return details.length > 4 || details.some(d => d.length > 28);
  },

  renderActions() {
    const box = document.getElementById('checklists-actions');
    if (!box) return;
    if (this.draft) { box.innerHTML = ''; return; }
    box.innerHTML = `
      <button type="button" class="btn btn-secondary" data-click="checklists.print"><i class="fa-solid fa-print" aria-hidden="true"></i> Print</button>
      ${api.isAdmin() ? '<button type="button" class="btn btn-primary" data-click="checklists.startEdit" id="btn-checklists-edit"><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit</button>' : ''}`;
  },

  formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  },

  // Every checklist, each on its own page.
  print() {
    document.body.classList.add('cl-printing');
    const done = () => { document.body.classList.remove('cl-printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  },

  // --- Editing (Admins) ------------------------------------------------------

  startEdit() {
    if (!api.isAdmin() || !this.data) return;
    this.draft = { lists: structuredClone(this.data.lists) };
    this.baseline = JSON.stringify(this.draft);
    this.render();
    document.getElementById('cl-edit-title')?.focus();
  },

  isDirty() {
    return !!this.draft && JSON.stringify(this.draft) !== this.baseline;
  },

  async cancelEdit() {
    if (this.isDirty()) {
      const ok = await app.confirm({ title: 'Discard your changes?', message: 'Your changes to the checklists haven’t been saved.', confirmText: 'Discard changes', cancelText: 'Keep editing', danger: true });
      if (!ok) return;
    }
    this.endEdit();
  },

  endEdit() {
    this.draft = null;
    this.baseline = null;
    if (!this.lists().some(l => l.id === this.active)) this.active = null;
    this.render();
  },

  // Called by app.navigate before leaving the page.
  async confirmLeave() {
    if (!this.isDirty()) { this.draft = null; return true; }
    const ok = await app.confirm({ title: 'Discard your changes?', message: 'Your changes to the checklists haven’t been saved.', confirmText: 'Discard changes', cancelText: 'Keep editing', danger: true });
    if (ok) { this.draft = null; this.baseline = null; }
    return ok;
  },

  async save() {
    if (!this.draft || this.saving) return;
    this.saving = true;
    const btn = document.getElementById('cl-save');
    if (btn) btn.disabled = true;
    try {
      this.data = await api.saveChecklists(this.draft.lists, this.data.updatedAt);
      this.draft = null;
      this.baseline = null;
      if (!this.lists().some(l => l.id === this.active)) this.active = null;
      this.render();
      app.showToast('Checklists saved', 'success');
    } catch (err) {
      app.showToast(err.message, 'error');
      if (btn) btn.disabled = false;
    } finally {
      this.saving = false;
    }
  },

  async resetToDefault() {
    const ok = await app.confirm({
      title: 'Restore the original checklists?',
      message: 'Every checklist goes back to the wording SimHub started with. Your edits, saved or not, are lost.',
      confirmText: 'Restore original',
      cancelText: 'Keep editing',
      danger: true
    });
    if (!ok) return;
    try {
      this.data = await api.resetChecklists();
      this.draft = null;
      this.baseline = null;
      this.active = null;
      this.render();
      app.showToast('Original checklists restored', 'success');
    } catch (err) {
      app.showToast(err.message, 'error');
    }
  },

  newId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    return `${prefix}-${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`;
  },

  renderEditor(root) {
    const lists = this.lists();
    const list = this.current();
    this.active = list.id;
    const tabs = lists.map(l => `
      <button type="button" class="view-switch-btn ${l.id === list.id ? 'active' : ''}" role="tab" aria-selected="${l.id === list.id}"
        data-click="checklists.select" data-arg="${esc(l.id)}">${esc(l.title || 'Untitled')}</button>`).join('');

    let n = 0;
    const groups = list.groups.map((g, gi) => {
      const items = g.items.map((item, ii) => {
        n += 1;
        const at = `${gi}.${ii}`;
        return `
          <li class="cl-edit-item">
            <span class="cl-num" aria-hidden="true">${n}</span>
            <div class="cl-edit-fields">
              <label class="sr-only" for="cl-q-${esc(item.id)}">Question ${n}</label>
              <input type="text" id="cl-q-${esc(item.id)}" class="cl-edit-question" maxlength="240" value="${esc(item.text)}"
                placeholder="Write the question, e.g. Are the tablets charged?" data-field="text" data-at="${at}">
              <label class="cl-edit-label" for="cl-d-${esc(item.id)}">Sub-points <span>one per line, optional</span></label>
              <textarea id="cl-d-${esc(item.id)}" class="cl-edit-details" rows="${Math.max(2, item.details.length + 1)}"
                data-field="details" data-at="${at}">${esc(item.details.join('\n'))}</textarea>
            </div>
            <div class="cl-edit-tools">
              ${this.toolBtn('moveItem', [gi, ii, -1], 'fa-arrow-up', `Move question ${n} up`, gi === 0 && ii === 0)}
              ${this.toolBtn('moveItem', [gi, ii, 1], 'fa-arrow-down', `Move question ${n} down`, gi === list.groups.length - 1 && ii === g.items.length - 1)}
              ${this.toolBtn('removeItem', [gi, ii], 'fa-trash-can', `Remove question ${n}`, false, true)}
            </div>
          </li>`;
      }).join('');
      return `
        <section class="cl-edit-group">
          <div class="cl-edit-group-head">
            <label class="cl-edit-label" for="cl-h-${esc(g.id)}">Section heading <span>when these questions apply</span></label>
            <div class="cl-edit-row">
              <input type="text" id="cl-h-${esc(g.id)}" maxlength="80" value="${esc(g.heading)}" placeholder="e.g. Before the first scenario" data-field="heading" data-at="${gi}">
              ${this.toolBtn('moveGroup', [gi, -1], 'fa-arrow-up', 'Move this section up', gi === 0)}
              ${this.toolBtn('moveGroup', [gi, 1], 'fa-arrow-down', 'Move this section down', gi === list.groups.length - 1)}
              ${this.toolBtn('removeGroup', [gi], 'fa-trash-can', 'Remove this section', false, true)}
            </div>
          </div>
          ${g.items.length ? `<ol class="cl-edit-items">${items}</ol>` : '<p class="cl-edit-empty">No questions in this section yet.</p>'}
          <button type="button" class="btn btn-ghost btn-sm cl-add" data-click="checklists.addItem" data-arg="${gi}"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add question</button>
        </section>`;
    }).join('');

    root.innerHTML = `
      <div class="cl-bar">
        <div class="view-switch cl-tabs" role="tablist" aria-label="Checklist to edit">${tabs}</div>
        ${lists.length < 6 ? '<button type="button" class="btn btn-ghost btn-sm" data-click="checklists.addList"><i class="fa-solid fa-plus" aria-hidden="true"></i> New checklist</button>' : ''}
      </div>
      <form class="panel cl-sheet cl-editor is-shown" data-prevent-submit aria-label="Edit ${esc(list.title || 'checklist')}">
        <div class="cl-edit-meta">
          <div class="form-group">
            <label for="cl-edit-title">Checklist name</label>
            <input type="text" id="cl-edit-title" maxlength="60" value="${esc(list.title)}" placeholder="e.g. Technician" data-field="title">
          </div>
          <div class="form-group">
            <label for="cl-edit-intro">Who it’s for <span class="cl-edit-hint">one line under the name</span></label>
            <input type="text" id="cl-edit-intro" maxlength="200" value="${esc(list.intro)}" placeholder="e.g. For the allocated technician, at the start and end of every session." data-field="intro">
          </div>
        </div>
        ${groups}
        <div class="cl-edit-foot-tools">
          <button type="button" class="btn btn-secondary btn-sm" data-click="checklists.addGroup"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add section</button>
          ${lists.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm cl-danger-link" data-click="checklists.removeList"><i class="fa-solid fa-trash-can" aria-hidden="true"></i> Remove the ${esc(list.title || 'untitled')} checklist</button>` : ''}
        </div>
      </form>
      <div class="cl-edit-bar">
        <button type="button" class="btn btn-ghost" data-click="checklists.resetToDefault">Restore original wording</button>
        <span class="cl-edit-bar-space"></span>
        <button type="button" class="btn btn-secondary" data-click="checklists.cancelEdit">Cancel</button>
        <button type="button" class="btn btn-primary" id="cl-save" data-click="checklists.save"><i class="fa-solid fa-check" aria-hidden="true"></i> Save changes</button>
      </div>`;
  },

  toolBtn(method, args, icon, label, disabled = false, danger = false) {
    return `<button type="button" class="icon-btn cl-tool ${danger ? 'danger' : ''}" data-click="checklists.${method}" data-args="${esc(JSON.stringify(args))}"
      aria-label="${esc(label)}" title="${esc(label)}" ${disabled ? 'disabled' : ''}><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;
  },

  // Typing updates the draft without redrawing, so focus and the caret stay.
  onInput(event) {
    const el = event.target;
    const field = el.dataset?.field;
    const list = this.draft && this.current();
    if (!field || !list) return;
    if (field === 'title' || field === 'intro') { list[field] = el.value; return; }
    const [gi, ii] = String(el.dataset.at).split('.').map(Number);
    const group = list.groups[gi];
    if (!group) return;
    if (field === 'heading') group.heading = el.value;
    else if (group.items[ii]) {
      if (field === 'text') group.items[ii].text = el.value;
      if (field === 'details') group.items[ii].details = el.value.split('\n').map(s => s.trim()).filter(Boolean);
    }
  },

  // Redraw after a structural change, then put focus somewhere sensible.
  redraw(focusSelector) {
    this.render();
    const el = focusSelector && document.querySelector(focusSelector);
    if (el) el.focus();
  },

  addItem(gi) {
    const group = this.current()?.groups[Number(gi)];
    if (!group) return;
    const item = { id: this.newId('q'), text: '', details: [] };
    group.items.push(item);
    this.redraw(`#cl-q-${item.id}`);
  },

  removeItem(gi, ii) {
    const group = this.current()?.groups[gi];
    if (!group) return;
    group.items.splice(ii, 1);
    this.redraw(`#cl-h-${group.id}`);
  },

  // Moving past the end of a section carries the question into the next one.
  moveItem(gi, ii, dir) {
    const groups = this.current()?.groups;
    const group = groups?.[gi];
    if (!group?.items[ii]) return;
    const [item] = group.items.splice(ii, 1);
    const to = ii + dir;
    if (to < 0 && groups[gi - 1]) groups[gi - 1].items.push(item);
    else if (to > group.items.length && groups[gi + 1]) groups[gi + 1].items.unshift(item);
    else group.items.splice(Math.max(0, Math.min(to, group.items.length)), 0, item);
    this.redraw(`#cl-q-${item.id}`);
  },

  addGroup() {
    const list = this.current();
    if (!list) return;
    const group = { id: this.newId('g'), heading: '', items: [{ id: this.newId('q'), text: '', details: [] }] };
    list.groups.push(group);
    this.redraw(`#cl-h-${group.id}`);
  },

  async removeGroup(gi) {
    const list = this.current();
    const group = list?.groups[gi];
    if (!group) return;
    if (group.items.some(i => i.text.trim())) {
      const ok = await app.confirm({ title: 'Remove this section?', message: `“${group.heading || 'Untitled section'}” and its ${group.items.length === 1 ? 'question' : `${group.items.length} questions`} will be removed when you save.`, confirmText: 'Remove section', danger: true });
      if (!ok) return;
    }
    list.groups.splice(gi, 1);
    this.redraw('#cl-edit-title');
  },

  moveGroup(gi, dir) {
    const groups = this.current()?.groups;
    const to = gi + dir;
    if (!groups || to < 0 || to >= groups.length) return;
    const [g] = groups.splice(gi, 1);
    groups.splice(to, 0, g);
    this.redraw(`#cl-h-${g.id}`);
  },

  addList() {
    if (!this.draft || this.draft.lists.length >= 6) return;
    const list = { id: this.newId('list'), title: 'New checklist', intro: '', groups: [{ id: this.newId('g'), heading: 'Before the first scenario', items: [{ id: this.newId('q'), text: '', details: [] }] }] };
    this.draft.lists.push(list);
    this.active = list.id;
    this.redraw('#cl-edit-title');
    document.getElementById('cl-edit-title')?.select();
  },

  async removeList() {
    const list = this.current();
    if (!list || this.draft.lists.length < 2) return;
    const ok = await app.confirm({ title: `Remove the ${list.title || 'untitled'} checklist?`, message: 'It will be removed for everyone when you save.', confirmText: 'Remove checklist', danger: true });
    if (!ok) return;
    this.draft.lists = this.draft.lists.filter(l => l.id !== list.id);
    this.active = null;
    this.redraw('#cl-edit-title');
  },

  // Arrow keys move between the checklist tabs, as in other tab bars.
  onKeydown(event) {
    const tab = event.target.closest?.('.cl-tabs [role="tab"]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
    let i = tabs.indexOf(tab);
    if (event.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length;
    if (event.key === 'ArrowRight') i = (i + 1) % tabs.length;
    if (event.key === 'Home') i = 0;
    if (event.key === 'End') i = tabs.length - 1;
    event.preventDefault();
    tabs[i].click();
    document.querySelectorAll('.cl-tabs [role="tab"]')[i]?.focus();
  },

  bind() {
    if (this.bound) return;
    const root = document.getElementById('checklists-root');
    if (!root) return;
    this.bound = true;
    root.addEventListener('input', (e) => this.onInput(e));
    root.addEventListener('keydown', (e) => this.onKeydown(e));
  }
};
