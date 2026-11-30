// Reviews: the review schedule for the whole library. For each scenario it
// shows when it was written, when it was last reviewed and by whom, and when
// the next review is due, with overdue and due-soon scenarios highlighted.
// People who can edit a scenario can record a review, move its due date,
// rename it and copy it, one at a time or in bulk. Everyone else sees the
// schedule and each scenario's review history.
//
// The methods are added to `components`, so they share its cached library
// (allScenarios, allProgrammes) and helpers (modals, menus, toasts).

Object.assign(components, {

  reviewsState() {
    if (!this.reviews) {
      this.reviews = { status: 'all', q: '', programme: 'all', reviewer: 'all', sort: 'due', dir: 'asc', selected: new Set() };
    }
    return this.reviews;
  },

  // Open the Reviews page, optionally filtered to one review status.
  openReviews(status = null) {
    const st = this.reviewsState();
    if (status) st.status = status;
    app.navigate('reviews');
  },

  // Draw from the cache at once, then refresh from the server.
  async loadReviews() {
    this.renderReviews();
    try {
      [this.allProgrammes, this.allScenarios] = await Promise.all([api.getProgrammes(), api.getScenarios()]);
    } catch (err) {
      app.showToast('Failed to load scenarios: ' + err.message, 'error');
      return;
    }
    if (app.currentView === 'reviews') this.renderReviews();
  },

  // --- Rows, filters and sorting ---

  reviewRows() {
    const today = simRules.todayIso();
    return this.allScenarios.map(s => ({
      s,
      bucket: simRules.reviewBucket(s.nextReviewDue, today),
      progs: this.allProgrammes.filter(p => (p.scenarioIds || []).includes(s.id)),
      written: s.written || null,
      last: simRules.readDate(s.lastReviewed),
      due: simRules.readDate(s.nextReviewDue),
      reviewer: String(s.lastReviewedBy || '').trim(),
      canEdit: this.canEditScenario(s.id)
    }));
  },

  filterReviewRows(rows) {
    const st = this.reviewsState();
    return rows.filter(r =>
      (st.status === 'all' || r.bucket === st.status)
      && (st.programme === 'all' || (st.programme === 'none' ? r.progs.length === 0 : r.progs.some(p => p.id === st.programme)))
      && (st.reviewer === 'all' || (st.reviewer === '__none' ? !r.reviewer : r.reviewer === st.reviewer))
      && (!st.q || simRules.matchesAll([r.s.code, r.s.title, r.reviewer, ...r.progs.map(p => p.name)], st.q)));
  },

  // Dates sort blanks first going up (a missing date needs attention most),
  // then ties fall back to the title.
  sortReviewRows(rows) {
    const st = this.reviewsState();
    const dir = st.dir === 'desc' ? -1 : 1;
    const key = {
      code: r => String(r.s.code || '').toLowerCase(),
      title: r => String(r.s.title || '').toLowerCase(),
      written: r => r.written?.iso || '',
      last: r => (r.last.state === 'ok' ? r.last.iso : ''),
      reviewer: r => r.reviewer.toLowerCase(),
      due: r => (r.due.state === 'ok' ? r.due.iso : '')
    }[st.sort] || (() => '');
    return [...rows].sort((a, b) => {
      const ka = key(a), kb = key(b);
      if (ka === kb) return String(a.s.title).localeCompare(String(b.s.title));
      return (ka < kb ? -1 : 1) * dir;
    });
  },

  // --- Rendering ---

  renderReviews() {
    const root = document.getElementById('reviews-root');
    if (!root) return;
    const st = this.reviewsState();
    const all = this.reviewRows();
    // Redrawing replaces the controls; keep keyboard focus on the same one.
    const view = document.getElementById('view-reviews');
    const active = document.activeElement;
    const focusKey = view?.contains(active) && active !== document.getElementById('review-search') ? this.focusKey(active) : null;

    // Keep only selections that are still on the list and editable.
    const editable = new Set(all.filter(r => r.canEdit).map(r => r.s.id));
    [...st.selected].forEach(id => { if (!editable.has(id)) st.selected.delete(id); });
    if (st.programme !== 'all' && st.programme !== 'none' && !this.allProgrammes.some(p => p.id === st.programme)) st.programme = 'all';

    const rows = this.sortReviewRows(this.filterReviewRows(all));
    this.renderReviewTiles(all);
    this.renderReviewFilters(all);
    this.renderReviewBulk(rows);

    const today = simRules.todayIso();
    const yearAgo = simRules.addMonths(today, -12);
    const recent = all.filter(r => r.last.state === 'ok' && r.last.iso >= yearAgo).length;
    const desc = document.getElementById('reviews-desc');
    if (desc) {
      desc.textContent = all.length
        ? `When each scenario was written, last reviewed and is next due. ${recent} of ${all.length} reviewed in the last 12 months; each scenario is due on its own cycle.`
        : 'When each scenario was written, last reviewed and is next due.';
    }
    const count = document.getElementById('reviews-results-count');
    if (count) count.textContent = rows.length === all.length ? `${all.length} scenario${all.length === 1 ? '' : 's'}` : `${rows.length} of ${all.length} scenarios`;
    // Export takes the list as shown; the button says so.
    const exportBtn = document.getElementById('btn-reviews-export');
    if (exportBtn) {
      const label = exportBtn.querySelector('.btn-label');
      if (label) label.textContent = rows.length === all.length ? 'Export CSV' : `Export ${rows.length} shown`;
      exportBtn.title = rows.length === all.length ? `Download all ${all.length} scenarios as a CSV file` : `Download the ${rows.length} scenarios that match the filters as a CSV file`;
      exportBtn.disabled = rows.length === 0;
    }

    const canSelect = all.some(r => r.canEdit);
    const visibleEditable = rows.filter(r => r.canEdit);
    const allChecked = visibleEditable.length > 0 && visibleEditable.every(r => st.selected.has(r.s.id));
    const someChecked = visibleEditable.some(r => st.selected.has(r.s.id));
    const th = (key, label, cls = '') => {
      const on = st.sort === key;
      const ariaSort = on ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      const icon = on ? (st.dir === 'asc' ? 'fa-arrow-up' : 'fa-arrow-down') : 'fa-sort';
      return `<th scope="col" class="${cls}" aria-sort="${ariaSort}"><button type="button" class="th-sort ${on ? 'is-on' : ''}" data-sort="${key}">${label} <i class="fa-solid ${icon}" aria-hidden="true"></i></button></th>`;
    };

    const body = rows.map(r => this.reviewRowHtml(r, today, canSelect)).join('');
    const emptyCols = canSelect ? 8 : 7;
    const filtered = st.status !== 'all' || st.programme !== 'all' || st.reviewer !== 'all' || st.q;
    const empty = all.length === 0
      ? `<tr><td colspan="${emptyCols}"><div class="table-empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-calendar-check"></i></div>
          <p class="table-empty-title">No scenarios yet</p>
          <p>Scenarios appear here with their review dates once they’re written.</p>
        </div></td></tr>`
      : `<tr><td colspan="${emptyCols}"><div class="table-empty-state">
          <div class="empty-icon" aria-hidden="true"><i class="fa-solid fa-filter-circle-xmark"></i></div>
          <p class="table-empty-title">No scenarios match</p>
          <p>${st.status === 'overdue' && !st.q && st.programme === 'all' && st.reviewer === 'all' ? 'Nothing is overdue for review.' : 'Try a different search or filter.'}</p>
          ${filtered ? '<button type="button" class="btn btn-secondary" data-reviews-reset>Show all scenarios</button>' : ''}
        </div></td></tr>`;

    root.innerHTML = `
      <table class="data-table reviews-table">
        <caption class="sr-only">Scenario review schedule. Overdue and due-soon scenarios are marked in the last column.</caption>
        <thead>
          <tr>
            ${canSelect ? `<th class="col-check"><input type="checkbox" id="reviews-select-all" aria-label="Select all scenarios you can change in this list" ${allChecked ? 'checked' : ''} ${visibleEditable.length ? '' : 'disabled'}></th>` : ''}
            ${th('title', 'Scenario', 'rv-col-scenario')}
            <th scope="col" class="rv-wide">Programmes</th>
            ${th('written', 'Written', 'rv-wide')}
            ${th('last', 'Last reviewed')}
            ${th('reviewer', 'Reviewed by', 'rv-wide')}
            ${th('due', 'Next review due')}
            <th class="col-actions" scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>${body || empty}</tbody>
      </table>`;
    const selectAll = document.getElementById('reviews-select-all');
    if (selectAll) selectAll.indeterminate = someChecked && !allChecked;
    this.bindReviews();
    if (focusKey && !view.contains(document.activeElement)) {
      (view.querySelector(focusKey) || document.getElementById('reviews-select-all') || view.querySelector('.page-title'))?.focus({ preventScroll: true });
    }
    if (app.currentView === 'reviews') app.syncUrl('reviews');
  },

  reviewRowHtml(r, today, canSelect) {
    const st = this.reviewsState();
    const s = r.s;
    const selected = st.selected.has(s.id);
    const highlight = r.bucket === 'overdue' ? 'is-overdue' : (r.bucket === 'due30' || r.bucket === 'due90') ? 'is-due' : '';
    const progs = r.progs.length
      ? `<span class="rv-progs" title="${esc(r.progs.map(p => p.name).join(', '))}">${esc(r.progs.slice(0, 2).map(p => p.name).join(', '))}${r.progs.length > 2 ? ` <span class="muted">+${r.progs.length - 2}</span>` : ''}</span>`
      : '<span class="muted">Not in a programme</span>';
    const written = r.written
      ? `${esc(simRules.formatDate(r.written.iso))}${r.written.source !== 'created' ? `<span class="rv-sub">${r.written.source === 'history' ? 'From version history' : 'Draft started'}</span>` : ''}`
      : '<span class="muted" title="No creation date or dated version is recorded">—</span>';
    const last = r.last.state === 'ok'
      ? `${esc(simRules.formatDate(r.last.iso))}<span class="rv-sub">${esc(simRules.relativeDate(r.last.iso, today))}</span>`
      : r.last.state === 'invalid' ? `<span class="badge badge-warning">Not a valid date</span><span class="rv-sub">${esc(r.last.raw)}</span>`
      : '<span class="muted">Not recorded</span>';
    const outcome = s.lastReview && s.lastReview.date === (r.last.state === 'ok' ? r.last.iso : null) ? simRules.reviewOutcomeLabel(s.lastReview.outcome) : '';
    const reviewer = r.reviewer
      ? `${esc(r.reviewer)}${outcome ? `<span class="rv-sub">${esc(outcome)}</span>` : ''}`
      : '<span class="muted">Not recorded</span>';
    const due = `${r.due.state === 'ok' ? `<span class="rv-due-date">${esc(simRules.formatDate(r.due.iso))}</span>` : ''}${this.reviewDueChip(s.nextReviewDue, today)}`;
    const draft = s.status === 'draft' ? ' <span class="badge badge-draft">Draft</span>' : '';
    return `
      <tr class="${highlight} ${selected ? 'row-selected' : ''}" data-sid="${esc(s.id)}">
        ${canSelect ? `<td class="col-check">${r.canEdit ? `<input type="checkbox" data-review-select="${esc(s.id)}" ${selected ? 'checked' : ''} aria-label="Select ${esc(s.title)}">` : ''}</td>` : ''}
        <td class="rv-scenario">
          <span class="rv-code">${esc(s.code)}</span>${draft}
          <button type="button" class="rv-open" data-review-open="${esc(s.id)}">${st.q ? this.highlight(s.title, st.q) : esc(s.title)}</button>
          <span class="rv-compact rv-sub">${r.progs.length ? esc(r.progs.map(p => p.name).join(', ')) : 'Not in a programme'}${r.written ? ` · Written ${esc(simRules.formatDate(r.written.iso))}` : ''}</span>
        </td>
        <td class="rv-wide" data-label="Programmes"><div class="rv-cell">${progs}</div></td>
        <td class="nowrap rv-wide" data-label="Written"><div class="rv-cell">${written}</div></td>
        <td class="nowrap" data-label="Last reviewed"><div class="rv-cell">${last}<span class="rv-compact rv-sub">${r.reviewer ? `by ${esc(r.reviewer)}${outcome ? ` · ${esc(outcome)}` : ''}` : 'Reviewer not recorded'}</span></div></td>
        <td class="rv-wide" data-label="Reviewed by"><div class="rv-cell">${reviewer}</div></td>
        <td class="rv-due" data-label="Next review due"><div class="rv-cell">${due}</div></td>
        <td class="col-actions">
          <button type="button" class="icon-btn" data-review-menu="${esc(s.id)}" aria-label="Actions for ${esc(s.title)}" aria-haspopup="menu" aria-expanded="false">
            <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
          </button>
        </td>
      </tr>`;
  },

  // Status pill for a due date: a dot and the words ("Overdue by 18 days").
  reviewDueChip(nextReviewDue, today = simRules.todayIso()) {
    const bucket = simRules.reviewBucket(nextReviewDue, today);
    const invalid = simRules.readDate(nextReviewDue).state === 'invalid';
    const cls = {
      overdue: 'badge-danger', due30: 'badge-warning', due90: 'badge-warning', current: 'badge-success',
      undated: invalid ? 'badge-warning' : 'badge-neutral'
    }[bucket];
    return `<span class="badge ${cls}">${esc(simRules.dueText(nextReviewDue, today))}</span>`;
  },

  // Status tiles double as the status filter.
  renderReviewTiles(all) {
    const box = document.getElementById('reviews-tiles');
    if (!box) return;
    const st = this.reviewsState();
    const count = (b) => all.filter(r => r.bucket === b).length;
    const tiles = [
      { value: 'all', label: 'All scenarios', n: all.length, tone: '' },
      { value: 'overdue', label: 'Overdue', n: count('overdue'), tone: 'danger' },
      { value: 'due30', label: 'Due within 30 days', n: count('due30'), tone: 'warning' },
      { value: 'due90', label: `Due in 31–${simRules.REVIEW_SOON_DAYS} days`, n: count('due90'), tone: 'warning' },
      { value: 'undated', label: 'No valid date', n: count('undated'), tone: 'warning', hint: 'No review due date, or one that isn’t a real date. Each row says which.' },
      { value: 'current', label: 'Current', n: count('current'), tone: 'success' }
    ];
    // A mono figure over its label; status labels are dot pills, in their
    // status colour only when the figure isn't zero.
    box.innerHTML = tiles.map(t => `
      <button type="button" class="rv-tile ${t.n && t.tone ? `tone-${t.tone}` : ''} ${st.status === t.value ? 'is-on' : ''}" data-review-status="${t.value}" aria-pressed="${st.status === t.value}"${t.hint ? ` title="${esc(t.hint)}"` : ''}>
        <span class="rv-tile-value">${t.n}</span>
        ${t.tone ? `<span class="badge ${t.n ? `badge-${t.tone}` : 'badge-neutral badge-dot'}">${esc(t.label)}</span>` : `<span class="rv-tile-label">${esc(t.label)}</span>`}
      </button>`).join('');
  },

  renderReviewFilters(all) {
    const st = this.reviewsState();
    const search = document.getElementById('review-search');
    if (search && search.value !== st.q && document.activeElement !== search) search.value = st.q;
    this.syncSearchClear('review-search');

    const progSelect = document.getElementById('review-programme-filter');
    if (progSelect) {
      progSelect.innerHTML = `<option value="all">All programmes</option><option value="none">Not in a programme</option>`
        + this.plannerProgrammes().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
      progSelect.value = st.programme;
    }
    const sortSelect = document.getElementById('review-sort');
    if (sortSelect) {
      const value = `${st.sort}:${st.dir}`;
      if (![...sortSelect.options].some(o => o.value === value)) sortSelect.add(new Option(`${{ reviewer: 'Reviewer', title: 'Title' }[st.sort] || 'Custom'}, ${st.dir === 'asc' ? 'A to Z' : 'Z to A'}`, value));
      sortSelect.value = value;
    }
    const reviewerSelect = document.getElementById('review-reviewer-filter');
    if (reviewerSelect) {
      const names = [...new Set(all.map(r => r.reviewer).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      if (st.reviewer !== 'all' && st.reviewer !== '__none' && !names.includes(st.reviewer)) st.reviewer = 'all';
      reviewerSelect.innerHTML = `<option value="all">Any reviewer</option><option value="__none">Reviewer not recorded</option>`
        + names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      reviewerSelect.value = st.reviewer;
    }
  },

  // The bulk bar. A selection survives filtering, so the bar says how many
  // selected scenarios the current filters hide, and "View selected" lists
  // them all. Actions always act on the whole selection, shown or not.
  renderReviewBulk(rows = null) {
    const bar = document.getElementById('reviews-bulk-bar');
    if (!bar) return;
    const st = this.reviewsState();
    const n = st.selected.size;
    bar.hidden = n === 0;
    if (!n) { bar.innerHTML = ''; return; }
    const visible = new Set((rows || this.filterReviewRows(this.reviewRows())).map(r => r.s.id));
    const hidden = [...st.selected].filter(id => !visible.has(id)).length;
    bar.innerHTML = `
      <span class="bulk-bar-count" id="reviews-selected-count">${n} selected${hidden ? `<span class="rv-hidden-note"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> ${hidden} hidden by filters</span>` : ''}</span>
      <div class="bulk-bar-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-review-bulk="view">View selected</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="review"><i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> Record review</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="reschedule"><i class="fa-regular fa-calendar" aria-hidden="true"></i> Change due date</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="rename"><i class="fa-solid fa-i-cursor" aria-hidden="true"></i> Rename</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="copy"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="export"><i class="fa-solid fa-download" aria-hidden="true"></i> Export CSV</button>
        <button type="button" class="btn btn-secondary btn-sm" data-review-bulk="lleap"><i class="fa-solid fa-file-export" aria-hidden="true"></i> Export for LLEAP</button>
        <button type="button" class="btn btn-ghost btn-sm" data-review-bulk="clear">Clear selection</button>
      </div>`;
  },

  // Ids of selected scenarios the current filters hide.
  hiddenSelectedIds(ids) {
    const visible = new Set(this.filterReviewRows(this.reviewRows()).map(r => r.s.id));
    return ids.filter(id => !visible.has(id));
  },

  // Every selected scenario, shown or hidden, with Remove and Clear.
  openSelectionModal() {
    const card = document.getElementById('modal-card');
    const st = this.reviewsState();
    if (!card) return;
    const draw = () => {
      const scenarios = this.scenariosById([...st.selected]);
      if (!scenarios.length) { this.closeModal(); return; }
      const hidden = new Set(this.hiddenSelectedIds(scenarios.map(s => s.id)));
      card.classList.remove('is-wide');
      card.innerHTML = `
        ${this.modalHeader(`${scenarios.length} selected`)}
        <p class="modal-intro">Bulk actions apply to all of these${hidden.size ? `, including ${hidden.size} the current filters hide` : ''}.</p>
        <ul class="rv-selected-list">
          ${scenarios.map(s => `
            <li>
              <span class="rv-selected-name"><span class="scenario-code">${esc(s.code)}</span> ${esc(s.title)}${hidden.has(s.id) ? ' <span class="badge badge-neutral"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> Hidden by filters</span>' : ''}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-unselect="${esc(s.id)}" aria-label="Remove ${esc(s.title)} from the selection">Remove</button>
            </li>`).join('')}
        </ul>
        <div class="modal-actions">
          ${hidden.size ? '<button type="button" class="btn btn-secondary" id="rv-sel-drop-hidden">Remove hidden ones</button>' : ''}
          <button type="button" class="btn btn-secondary" id="rv-sel-clear">Clear selection</button>
          <button type="button" class="btn btn-primary" id="rv-sel-done">Done</button>
        </div>`;
      card.querySelectorAll('[data-unselect]').forEach(b => b.addEventListener('click', () => {
        const items = [...card.querySelectorAll('[data-unselect]')];
        const i = items.indexOf(b);
        st.selected.delete(b.dataset.unselect);
        this.renderReviews();
        draw();
        const next = [...card.querySelectorAll('[data-unselect]')];
        (next[Math.min(i, next.length - 1)] || document.getElementById('rv-sel-done'))?.focus();
      }));
      document.getElementById('rv-sel-drop-hidden')?.addEventListener('click', () => {
        hidden.forEach(id => st.selected.delete(id));
        this.renderReviews();
        draw();
        document.getElementById('rv-sel-done')?.focus();
      });
      document.getElementById('rv-sel-clear').addEventListener('click', () => {
        st.selected.clear();
        this.closeModal();
        this.renderReviews();
      });
      document.getElementById('rv-sel-done').addEventListener('click', () => this.closeModal());
    };
    draw();
    this.showModal('rv-sel-done');
  },

  // Event delegation, bound once.
  bindReviews() {
    const view = document.getElementById('view-reviews');
    if (!view || view.dataset.bound) return;
    view.dataset.bound = '1';
    const st = this.reviewsState();

    view.addEventListener('click', (e) => {
      const t = e.target.closest('[data-review-status], [data-sort], [data-review-open], [data-review-menu], [data-review-bulk], [data-reviews-reset]');
      if (!t) return;
      if (t.dataset.reviewStatus) {
        st.status = t.dataset.reviewStatus === st.status && t.dataset.reviewStatus !== 'all' ? 'all' : t.dataset.reviewStatus;
        this.renderReviews();
        document.querySelector(`[data-review-status="${st.status}"]`)?.focus();
      } else if (t.dataset.sort) {
        if (st.sort === t.dataset.sort) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
        else { st.sort = t.dataset.sort; st.dir = 'asc'; }
        this.renderReviews();
        document.querySelector(`[data-sort="${st.sort}"]`)?.focus();
      } else if (t.dataset.reviewOpen) {
        this.viewScenarioDetail(t.dataset.reviewOpen);
      } else if (t.dataset.reviewMenu) {
        this.openReviewRowMenu(t, t.dataset.reviewMenu);
      } else if (t.dataset.reviewBulk) {
        const ids = [...st.selected];
        switch (t.dataset.reviewBulk) {
          case 'review': this.openRecordReviewModal(ids); break;
          case 'reschedule': this.openRescheduleModal(ids); break;
          case 'rename': this.openRenameModal(ids); break;
          case 'copy': this.openCopyModal(ids); break;
          case 'export': this.exportReviewsCsv(ids); break;
          case 'lleap': this.openBulkLleapExport(ids); break;
          case 'view': this.openSelectionModal(); break;
          case 'clear': st.selected.clear(); this.renderReviews(); document.getElementById('review-search')?.focus(); break;
        }
      } else if (t.hasAttribute('data-reviews-reset')) {
        Object.assign(st, { status: 'all', q: '', programme: 'all', reviewer: 'all' });
        this.renderReviews();
      }
    });

    view.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'reviews-select-all') {
        const visible = this.filterReviewRows(this.reviewRows()).filter(r => r.canEdit);
        visible.forEach(r => (t.checked ? st.selected.add(r.s.id) : st.selected.delete(r.s.id)));
        this.renderReviews();
        document.getElementById('reviews-select-all')?.focus();
      } else if (t.dataset.reviewSelect) {
        if (t.checked) st.selected.add(t.dataset.reviewSelect);
        else st.selected.delete(t.dataset.reviewSelect);
        this.renderReviews();
        document.querySelector(`[data-review-select="${CSS.escape(t.dataset.reviewSelect)}"]`)?.focus();
      } else if (t.id === 'review-programme-filter') {
        st.programme = t.value;
        this.renderReviews();
      } else if (t.id === 'review-reviewer-filter') {
        st.reviewer = t.value;
        this.renderReviews();
      } else if (t.id === 'review-sort') {
        [st.sort, st.dir] = t.value.split(':');
        this.renderReviews();
      }
    });

    document.getElementById('review-search')?.addEventListener('input', (e) => {
      st.q = e.target.value.trim();
      this.renderReviews();
    });
  },

  // Row actions. Everyone can see a scenario's history; changes need edit
  // rights (copying needs Admin, or an Editor's own programme to copy into).
  openReviewRowMenu(anchor, sid) {
    const canEdit = this.canEditScenario(sid);
    const items = [
      { label: 'Open scenario', icon: 'fa-arrow-up-right-from-square', onClick: () => this.viewScenarioDetail(sid) },
      { label: 'Review history', icon: 'fa-clock-rotate-left', onClick: () => this.openReviewHistory(sid) }
    ];
    if (canEdit) {
      items.push('sep',
        { label: 'Record review…', icon: 'fa-clipboard-check', onClick: () => this.openRecordReviewModal([sid]) },
        { label: 'Change due date…', icon: 'fa-calendar', onClick: () => this.openRescheduleModal([sid]) },
        { label: 'Rename…', icon: 'fa-i-cursor', onClick: () => this.openRenameModal([sid]) });
    }
    if (this.canCopyScenarios()) items.push(...(canEdit ? [] : ['sep']), { label: 'Copy…', icon: 'fa-copy', onClick: () => this.openCopyModal([sid]) });
    this.openMenu(anchor, items);
  },

  // The scenario page's ⋯ menu: the same actions as a Reviews row.
  async openDetailMenu(anchor, sid) {
    if (!this.allScenarios.some(s => s.id === sid)) await this.refreshDashboard();
    const canEdit = this.canEditScenario(sid);
    const items = [{ label: 'Review history', icon: 'fa-clock-rotate-left', onClick: () => this.openReviewHistory(sid) }];
    if (canEdit) {
      items.push(
        { label: 'Record review…', icon: 'fa-clipboard-check', onClick: () => this.openRecordReviewModal([sid]) },
        { label: 'Change due date…', icon: 'fa-calendar', onClick: () => this.openRescheduleModal([sid]) },
        { label: 'Rename…', icon: 'fa-i-cursor', onClick: () => this.openRenameModal([sid]) });
    }
    if (this.canCopyScenarios()) items.push({ label: 'Copy…', icon: 'fa-copy', onClick: () => this.openCopyModal([sid]) });
    items.push('sep', { label: 'All reviews', icon: 'fa-calendar-check', onClick: () => this.openReviews() });
    // Last, apart: moving it to the recycle bin (it can be restored there).
    if (canEdit) items.push('sep', { label: 'Move to recycle bin', icon: 'fa-trash-can', danger: true, onClick: () => this.deleteScenario(sid) });
    this.openMenu(anchor, items);
  },

  // "6 months", "1 year", "3 years".
  cycleText(months) {
    return months % 12 === 0 ? `${months / 12} year${months === 12 ? '' : 's'}` : `${months} month${months === 1 ? '' : 's'}`;
  },

  canCopyScenarios() {
    return api.isAdmin() || (api.isEditor() && api.myProgrammeIds().length > 0);
  },

  // The scenarios a dialog acts on, always by code and title. Any the
  // current filters hide are marked, so a bulk action is never a surprise.
  reviewTargetsHtml(scenarios) {
    if (scenarios.length === 1) {
      const s = scenarios[0];
      const hidden = app.currentView === 'reviews' && this.hiddenSelectedIds([s.id]).length > 0;
      return `<p class="rv-target"><span class="scenario-code">${esc(s.code)}</span> ${esc(s.title)}${hidden ? ' <span class="badge badge-neutral">Hidden by filters</span>' : ''}</p>`;
    }
    const hidden = new Set(app.currentView === 'reviews' ? this.hiddenSelectedIds(scenarios.map(s => s.id)) : []);
    return `
      <div class="rv-targets">
        <p class="rv-targets-head" id="rv-targets-head">Applies to these ${scenarios.length} scenarios${hidden.size ? ` <span class="rv-hidden-note"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> ${hidden.size} hidden by the current filters</span>` : ''}</p>
        <ul aria-labelledby="rv-targets-head">${scenarios.map(s => `<li><span class="scenario-code">${esc(s.code)}</span> ${esc(s.title)}${hidden.has(s.id) ? ' <span class="badge badge-neutral">Hidden</span>' : ''}</li>`).join('')}</ul>
      </div>`;
  },

  scenariosById(ids) {
    return ids.map(id => this.allScenarios.find(s => s.id === id)).filter(Boolean);
  },

  // Show { path, message } problems on a dialog's fields; `fields` maps a
  // path to its input id. Returns true when there were problems. While the
  // person is still typing (focus: false) focus stays where it is.
  showModalProblems(problems, fields, { focus = true } = {}) {
    document.querySelectorAll('#modal-card [aria-invalid="true"]').forEach(el => this.clearFieldError(el));
    let first = null;
    problems.forEach(p => {
      const input = fields[p.path] && document.getElementById(fields[p.path]);
      if (!input || document.getElementById(`${input.id}-error`)) return;
      this.setFieldError(input, p.message);
      first = first || input;
    });
    if (focus) {
      first?.focus();
      if (problems.length && !first) app.showToast(problems[0].message, 'error');
    }
    return problems.length > 0;
  },

  // After any change: re-fetch, redraw, and keep the selection only when asked.
  async afterReviewChange({ keepSelection = false } = {}) {
    if (!keepSelection) this.reviewsState().selected.clear();
    await this.refreshDashboard();
    if (app.currentView === 'reviews') this.renderReviews();
    if (app.currentView === 'scenario-detail' && this.currentScenarioId) {
      await this.viewScenarioDetail(this.currentScenarioId, { view: this.detailView });
    }
  },

  // --- Record a review ---

  openRecordReviewModal(ids) {
    const scenarios = this.scenariosById(ids);
    const card = document.getElementById('modal-card');
    if (!scenarios.length || !card) return;
    const today = simRules.todayIso();
    const single = scenarios.length === 1 ? scenarios[0] : null;
    const cycle = single ? simRules.reviewCycleMonths(single.lastReviewed, single.nextReviewDue) : null;
    const preset = cycle ? (simRules.REVIEW_CYCLES.includes(cycle) ? String(cycle) : 'custom') : String(simRules.DEFAULT_REVIEW_CYCLE);
    const reviewers = [...new Set(this.allScenarios.map(s => String(s.lastReviewedBy || '').trim()).filter(Boolean))].sort();

    card.classList.remove('is-wide');
    card.innerHTML = `
      ${this.modalHeader(single ? 'Record a review' : `Record a review for ${scenarios.length} scenarios`)}
      ${this.reviewTargetsHtml(scenarios)}
      <form id="rv-review-form" novalidate>
        <div class="form-row-2">
          <div class="form-group">
            <label for="rv-date">Review date</label>
            <input type="date" id="rv-date" value="${today}" max="${today}" min="1900-01-01" required>
          </div>
          <div class="form-group">
            <label for="rv-reviewer">Reviewed by</label>
            <input type="text" id="rv-reviewer" value="${esc(api.user?.name || '')}" maxlength="${simRules.MAX_REVIEWER}" list="rv-reviewer-list" autocomplete="off" required aria-describedby="rv-reviewer-help">
            <datalist id="rv-reviewer-list">${reviewers.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
            <p class="form-help" id="rv-reviewer-help">Name and role, e.g. “Dr A Patel, ED consultant”.</p>
          </div>
        </div>
        <fieldset class="form-group rv-fieldset">
          <legend class="field-label">Outcome</legend>
          <div class="rv-choices">
            ${simRules.REVIEW_OUTCOMES.map((o, i) => `
              <label class="rv-choice"><input type="radio" name="rv-outcome" value="${o.value}" ${i === 0 ? 'checked' : ''}><span>${esc(o.label)}</span></label>`).join('')}
          </div>
        </fieldset>
        <fieldset class="form-group rv-fieldset" aria-describedby="rv-next-summary">
          <legend class="field-label">Next review due <span class="label-hint">(counted from the review date)</span></legend>
          <div class="rv-choices">
            ${simRules.REVIEW_CYCLES.map(m => `
              <label class="rv-choice"><input type="radio" name="rv-cycle" value="${m}" ${preset === String(m) ? 'checked' : ''}><span>${this.cycleText(m)} later</span></label>`).join('')}
            <label class="rv-choice"><input type="radio" name="rv-cycle" value="custom" ${preset === 'custom' ? 'checked' : ''}><span>Choose a date</span></label>
          </div>
          <div class="form-group w-date rv-custom-date" id="rv-next-wrap" ${preset === 'custom' ? '' : 'hidden'}>
            <label for="rv-next">Next review due date</label>
            <input type="date" id="rv-next" min="${simRules.addDays(today, 1)}" max="2200-12-31" value="${simRules.addMonths(today, cycle || simRules.DEFAULT_REVIEW_CYCLE)}">
          </div>
          <p class="form-help" id="rv-next-summary" aria-live="polite"></p>
        </fieldset>
        <div class="form-group">
          <label for="rv-notes">Notes <span class="label-hint">(optional)</span></label>
          <textarea id="rv-notes" rows="3" maxlength="${simRules.MAX_REVIEW_NOTES}" placeholder="What was checked or changed, e.g. “Updated to the 2026 sepsis guideline”"></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="rv-review-submit">${single ? 'Record review' : `Record review for ${scenarios.length}`}</button>
        </div>
      </form>`;

    const form = document.getElementById('rv-review-form');
    const dateInput = document.getElementById('rv-date');
    const nextInput = document.getElementById('rv-next');
    const summary = document.getElementById('rv-next-summary');
    const isCustom = () => form.querySelector('input[name="rv-cycle"]:checked')?.value === 'custom';
    // A cycle is counted from the review date, so there's no due date to
    // work out (or show) until the review date is a real one.
    const nextDate = () => {
      if (isCustom()) return nextInput.value;
      const base = simRules.readDate(dateInput.value);
      return base.state === 'ok' ? simRules.addMonths(base.iso, Number(form.querySelector('input[name="rv-cycle"]:checked').value)) : '';
    };
    const collect = () => ({
      date: dateInput.value,
      reviewer: document.getElementById('rv-reviewer').value.trim(),
      outcome: form.querySelector('input[name="rv-outcome"]:checked')?.value || '',
      notes: document.getElementById('rv-notes').value.trim(),
      nextReviewDue: nextDate()
    });
    const fields = () => ({ date: 'rv-date', reviewer: 'rv-reviewer', notes: 'rv-notes', nextReviewDue: isCustom() ? 'rv-next' : null });
    // Problems to show. A missing calculated due date only follows from a
    // bad review date, which is reported on its own field.
    const problems = (review) => simRules.reviewRecordProblems(review, today, scenarios)
      .filter(p => p.path !== 'nextReviewDue' || isCustom());
    const touched = new Set();
    const update = () => {
      const custom = isCustom();
      document.getElementById('rv-next-wrap').hidden = !custom;
      const base = simRules.readDate(dateInput.value);
      if (base.state === 'ok') nextInput.min = simRules.addDays(base.iso, 1);
      const review = collect();
      const found = problems(review);
      this.showModalProblems(found.filter(p => touched.has(p.path)), fields(), { focus: false });
      const next = simRules.readDate(review.nextReviewDue);
      summary.classList.remove('is-warning');
      if (base.state !== 'ok' || found.some(p => p.path === 'date')) {
        summary.textContent = custom ? 'Enter a valid review date, today or earlier, to check the due date against it.' : 'Enter a valid review date, today or earlier, to work out the next due date.';
      } else if (next.state !== 'ok' || next.iso <= base.iso) {
        summary.textContent = custom ? 'Choose a date after the review date.' : '';
      } else if (next.iso < today) {
        summary.classList.add('is-warning');
        summary.textContent = `Next review due ${simRules.formatDate(next.iso)}. That date has already passed, so the scenario will show as overdue.`;
      } else {
        summary.textContent = `Next review due ${simRules.formatDate(next.iso)}${custom ? '' : `, ${this.cycleText(Number(form.querySelector('input[name="rv-cycle"]:checked').value))} after the review date`} (${simRules.relativeDate(next.iso)}).`;
      }
    };
    const touch = (e) => {
      const path = { 'rv-date': 'date', 'rv-reviewer': 'reviewer', 'rv-next': 'nextReviewDue', 'rv-notes': 'notes' }[e.target.id];
      if (path) touched.add(path);
      update();
    };
    form.addEventListener('change', touch);
    form.addEventListener('input', touch);
    form.addEventListener('focusout', touch);
    update();

    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      ['date', 'reviewer', 'nextReviewDue', 'notes'].forEach(p => touched.add(p));
      const review = collect();
      if (this.showModalProblems(problems(review), fields())) { update(); return; }
      const submit = document.getElementById('rv-review-submit');
      busy = true;
      submit.disabled = true;
      try {
        await api.recordReview(scenarios.map(s => s.id), review);
        this.closeModal();
        app.showToast(single ? `Review recorded for “${single.title}”. Next due ${simRules.formatDate(review.nextReviewDue)}.` : `Review recorded for ${scenarios.length} scenarios.`, 'success', 5000);
        await this.afterReviewChange();
      } catch (err) {
        busy = false;
        submit.disabled = false;
        if (err.errors) this.showModalProblems(err.errors, { ...fields(), nextReviewDue: isCustom() ? 'rv-next' : 'rv-date' });
        else app.showToast(`Couldn’t record the review: ${err.message}`, 'error');
      }
    });
    this.showModal('rv-date');
  },

  // --- Change the due date ---

  openRescheduleModal(ids) {
    const scenarios = this.scenariosById(ids);
    const card = document.getElementById('modal-card');
    if (!scenarios.length || !card) return;
    const today = simRules.todayIso();
    const single = scenarios.length === 1 ? scenarios[0] : null;
    const current = single && simRules.readDate(single.nextReviewDue).state === 'ok' ? simRules.readDate(single.nextReviewDue).iso : '';
    const initial = current && current >= today ? current : simRules.addMonths(today, 3);
    const quick = [[1, '1 month'], [3, '3 months'], [6, '6 months'], [12, '1 year']];

    card.classList.remove('is-wide');
    card.innerHTML = `
      ${this.modalHeader(single ? 'Change the review due date' : `Change the due date for ${scenarios.length} scenarios`)}
      ${this.reviewTargetsHtml(scenarios)}
      <p class="modal-intro">This moves the due date without recording a review. The change and its reason go into the review history.</p>
      <form id="rv-reschedule-form" novalidate>
        ${single ? `<p class="rv-current">Currently: ${esc(simRules.formatDate(single.nextReviewDue, 'no review date'))} ${this.reviewDueChip(single.nextReviewDue, today)}</p>` : ''}
        <div class="form-group w-date">
          <label for="rv-new-due">New review due date</label>
          <input type="date" id="rv-new-due" value="${initial}" min="${today}" max="2200-12-31" required>
        </div>
        <div class="rv-quick" role="group" aria-label="Quick dates from today">
          ${quick.map(([m, label]) => `<button type="button" class="btn btn-ghost btn-sm" data-quick-months="${m}">In ${label}</button>`).join('')}
        </div>
        <div class="form-group">
          <label for="rv-reason">Reason <span class="label-hint">(optional)</span></label>
          <textarea id="rv-reason" rows="2" maxlength="${simRules.MAX_REVIEW_NOTES}" placeholder="e.g. Waiting for the new national guideline"></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="rv-reschedule-submit">Change due date</button>
        </div>
      </form>`;

    const form = document.getElementById('rv-reschedule-form');
    const input = document.getElementById('rv-new-due');
    const fields = { nextReviewDue: 'rv-new-due', reason: 'rv-reason' };
    const collect = () => ({ nextReviewDue: input.value, reason: document.getElementById('rv-reason').value.trim() });
    const check = (focus) => this.showModalProblems(simRules.rescheduleProblems(collect(), today, scenarios), fields, { focus });
    form.querySelectorAll('[data-quick-months]').forEach(b => b.addEventListener('click', () => {
      input.value = simRules.addMonths(today, Number(b.dataset.quickMonths));
      check(false);
    }));
    input.addEventListener('input', () => check(false));
    input.addEventListener('change', () => check(false));
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const body = collect();
      if (check(true)) return;
      const submit = document.getElementById('rv-reschedule-submit');
      busy = true;
      submit.disabled = true;
      try {
        await api.rescheduleReviews(scenarios.map(s => s.id), body.nextReviewDue, body.reason);
        this.closeModal();
        app.showToast(`Review due ${simRules.formatDate(body.nextReviewDue)} for ${single ? `“${single.title}”` : `${scenarios.length} scenarios`}.`, 'success', 5000);
        await this.afterReviewChange();
      } catch (err) {
        busy = false;
        submit.disabled = false;
        if (err.errors) this.showModalProblems(err.errors, fields);
        else app.showToast(`Couldn’t change the due date: ${err.message}`, 'error');
      }
    });
    this.showModal('rv-new-due');
  },

  // --- Bulk rename ---

  openRenameModal(ids) {
    const scenarios = this.scenariosById(ids);
    const card = document.getElementById('modal-card');
    if (!scenarios.length || !card) return;
    const single = scenarios.length === 1;
    const state = { field: 'title', mode: single ? 'each' : 'replace' };
    const others = this.allScenarios.filter(s => !ids.includes(s.id));

    card.classList.add('is-wide');
    card.innerHTML = `
      ${this.modalHeader(single ? 'Rename scenario' : `Rename ${scenarios.length} scenarios`)}
      <form id="rv-rename-form" novalidate>
        <div class="rv-rename-controls">
          <fieldset class="form-group rv-fieldset">
            <legend class="field-label">How</legend>
            <div class="rv-choices">
              <label class="rv-choice"><input type="radio" name="rv-rename-mode" value="replace" ${state.mode === 'replace' ? 'checked' : ''}><span>Find and replace</span></label>
              <label class="rv-choice"><input type="radio" name="rv-rename-mode" value="affix" ${state.mode === 'affix' ? 'checked' : ''}><span>Add a prefix or suffix</span></label>
              <label class="rv-choice"><input type="radio" name="rv-rename-mode" value="each" ${state.mode === 'each' ? 'checked' : ''}><span>Edit each one</span></label>
            </div>
          </fieldset>
          <fieldset class="form-group rv-fieldset" id="rv-rename-field-set">
            <legend class="field-label">Change</legend>
            <div class="rv-choices">
              <label class="rv-choice"><input type="radio" name="rv-rename-field" value="title" checked><span>Titles</span></label>
              <label class="rv-choice"><input type="radio" name="rv-rename-field" value="code"><span>Codes</span></label>
            </div>
          </fieldset>
        </div>

        <div data-rename-panel="replace" class="form-row-2">
          <div class="form-group">
            <label for="rv-find">Find</label>
            <input type="text" id="rv-find" autocomplete="off" placeholder="e.g. Paediatric">
          </div>
          <div class="form-group">
            <label for="rv-replace">Replace with</label>
            <input type="text" id="rv-replace" autocomplete="off" placeholder="Leave empty to remove it">
          </div>
          <label class="check-row span-all"><input type="checkbox" id="rv-match-case"> Match case</label>
        </div>
        <div data-rename-panel="affix" class="form-row-2">
          <div class="form-group">
            <label for="rv-prefix">Add to the start</label>
            <input type="text" id="rv-prefix" autocomplete="off" placeholder="e.g. UHB-">
          </div>
          <div class="form-group">
            <label for="rv-suffix">Add to the end</label>
            <input type="text" id="rv-suffix" autocomplete="off" placeholder="e.g. (2026)">
          </div>
          <p class="form-help span-all">Scenarios that already start or end with it are left as they are.</p>
        </div>
        <div data-rename-panel="each" class="rv-each">
          ${scenarios.map(s => `
            <div class="rv-each-row" data-each="${esc(s.id)}">
              <div class="form-group w-sm">
                <label for="rv-each-code-${esc(s.id)}">Code</label>
                <input type="text" class="mono-input" id="rv-each-code-${esc(s.id)}" data-each-code="${esc(s.id)}" value="${esc(s.code)}" maxlength="500">
              </div>
              <div class="form-group grow">
                <label for="rv-each-title-${esc(s.id)}">Title</label>
                <input type="text" id="rv-each-title-${esc(s.id)}" data-each-title="${esc(s.id)}" value="${esc(s.title)}" maxlength="500">
              </div>
            </div>`).join('')}
        </div>

        <section class="rv-preview" aria-labelledby="rv-preview-title">
          <div class="rv-preview-head">
            <h3 class="rv-preview-title" id="rv-preview-title">Preview</h3>
            <span class="results-count" id="rv-preview-count" aria-live="polite"></span>
          </div>
          <div class="rv-preview-list" id="rv-preview-list"></div>
        </section>

        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="rv-rename-submit">Rename</button>
        </div>
      </form>`;

    const form = document.getElementById('rv-rename-form');
    const val = (id) => document.getElementById(id)?.value ?? '';
    const compute = () => {
      if (state.mode === 'each') {
        const codes = {}, titles = {};
        form.querySelectorAll('[data-each-code]').forEach(i => { codes[i.dataset.eachCode] = i.value; });
        form.querySelectorAll('[data-each-title]').forEach(i => { titles[i.dataset.eachTitle] = i.value; });
        return [...simRules.renamePreview(scenarios, { field: 'code', mode: 'each', values: codes }),
          ...simRules.renamePreview(scenarios, { field: 'title', mode: 'each', values: titles })];
      }
      return simRules.renamePreview(scenarios, {
        field: state.field, mode: state.mode,
        find: val('rv-find'), replace: val('rv-replace'), matchCase: document.getElementById('rv-match-case')?.checked,
        prefix: val('rv-prefix'), suffix: val('rv-suffix')
      });
    };
    const render = () => {
      form.querySelectorAll('[data-rename-panel]').forEach(p => { p.hidden = p.dataset.renamePanel !== state.mode; });
      document.getElementById('rv-rename-field-set').hidden = state.mode === 'each';
      const rows = compute();
      const { errors, warnings } = simRules.renameProblems(rows, others);
      const changed = rows.filter(r => r.changed);
      const changedIds = new Set(changed.map(r => r.id));
      const byId = new Map(scenarios.map(s => [s.id, s]));
      const note = (list, id) => list.filter(x => x.id === id).map(x => x.message);
      document.getElementById('rv-preview-count').textContent = changedIds.size
        ? `${changedIds.size} of ${scenarios.length} will change` : 'Nothing will change yet';
      document.getElementById('rv-preview-list').innerHTML = changed.length ? `
        <table class="data-table rv-preview-table">
          <thead><tr><th scope="col">Scenario</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
          <tbody>
            ${changed.map(r => {
              const errs = note(errors, r.id).filter(m => m.startsWith(r.field === 'code' ? 'Code' : 'Title'));
              const warns = r.field === 'code' ? note(warnings, r.id) : [];
              return `
              <tr class="${errs.length ? 'has-error' : ''}">
                <td><span class="scenario-code">${esc(byId.get(r.id)?.code)}</span><span class="rv-sub">${r.field === 'code' ? 'Code' : 'Title'}</span></td>
                <td class="rv-before">${esc(r.before)}</td>
                <td class="rv-after">${esc(r.after) || '<span class="muted">(blank)</span>'}
                  ${errs.map(m => `<p class="field-error"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> ${esc(m)}</p>`).join('')}
                  ${warns.map(m => `<p class="form-help is-warning"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${esc(m)}</p>`).join('')}
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>` : `<p class="empty-note">${state.mode === 'replace' && !val('rv-find') ? 'Type what to find to see the changes.' : 'No scenario names change with these settings.'}</p>`;
      const submit = document.getElementById('rv-rename-submit');
      submit.disabled = !changedIds.size || errors.length > 0;
      submit.textContent = changedIds.size > 1 ? `Rename ${changedIds.size} scenarios` : 'Rename';
      return { changed, errors };
    };

    form.addEventListener('input', render);
    form.addEventListener('change', (e) => {
      if (e.target.name === 'rv-rename-mode') state.mode = e.target.value;
      if (e.target.name === 'rv-rename-field') state.field = e.target.value;
      render();
    });
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const { changed, errors } = render();
      if (!changed.length || errors.length) return;
      busy = true;
      const changes = new Map();
      const undo = new Map();
      changed.forEach(r => {
        changes.set(r.id, { ...(changes.get(r.id) || { id: r.id }), [r.field]: r.after });
        undo.set(r.id, { ...(undo.get(r.id) || { id: r.id }), [r.field]: r.before });
      });
      const submit = document.getElementById('rv-rename-submit');
      submit.disabled = true;
      try {
        await api.renameScenarios([...changes.values()]);
        this.closeModal();
        const n = changes.size;
        app.showToast(n === 1 ? 'Scenario renamed.' : `${n} scenarios renamed.`, 'success', 8000, {
          label: 'Undo',
          onClick: async () => {
            try {
              await api.renameScenarios([...undo.values()]);
              await this.afterReviewChange({ keepSelection: true });
              app.showToast(n === 1 ? 'Rename undone.' : `${n} renames undone.`, 'success');
            } catch (err) { app.showToast('Couldn’t undo the rename: ' + err.message, 'error'); }
          }
        });
        await this.afterReviewChange({ keepSelection: true });
      } catch (err) {
        busy = false;
        submit.disabled = false;
        app.showToast(`Couldn’t rename: ${err.message}`, 'error');
      }
    });
    render();
    this.showModal(single ? `rv-each-title-${scenarios[0].id}` : 'rv-find');
  },

  // --- Copy ---

  openCopyModal(ids) {
    const scenarios = this.scenariosById(ids);
    const card = document.getElementById('modal-card');
    if (!scenarios.length || !card || !this.canCopyScenarios()) return;
    const single = scenarios.length === 1 ? scenarios[0] : null;
    const isAdmin = api.isAdmin();
    const programmes = isAdmin ? this.plannerProgrammes() : this.myEditableProgrammes();
    const home = single ? this.allProgrammes.find(p => (p.scenarioIds || []).includes(single.id) && programmes.some(x => x.id === p.id)) : null;
    const defaultProg = home?.id || (isAdmin ? '' : programmes[0]?.id || '');

    card.classList.remove('is-wide');
    card.innerHTML = `
      ${this.modalHeader(single ? 'Copy scenario' : `Copy ${scenarios.length} scenarios`)}
      ${this.reviewTargetsHtml(scenarios)}
      <form id="rv-copy-form" novalidate>
        ${single ? `
        <div class="form-group">
          <label for="rv-copy-title">Title of the copy</label>
          <input type="text" id="rv-copy-title" value="${esc(`${single.title} (copy)`)}" maxlength="500" required>
        </div>
        <div class="form-group w-md">
          <label for="rv-copy-code">Code of the copy</label>
          <input type="text" id="rv-copy-code" class="mono-input" value="${esc(`${single.code}-COPY`)}" maxlength="500" required>
        </div>` : `
        <div class="form-row-2">
          <div class="form-group">
            <label for="rv-copy-title-suffix">Add to each title</label>
            <input type="text" id="rv-copy-title-suffix" value=" (copy)">
          </div>
          <div class="form-group">
            <label for="rv-copy-code-suffix">Add to each code</label>
            <input type="text" id="rv-copy-code-suffix" class="mono-input" value="-COPY">
          </div>
        </div>`}
        <div class="form-group">
          <label for="rv-copy-programme">Put ${single ? 'the copy' : 'the copies'} in</label>
          <select id="rv-copy-programme">
            ${isAdmin ? `<option value="" ${defaultProg ? '' : 'selected'}>Not in a programme</option>` : ''}
            ${programmes.map(p => `<option value="${esc(p.id)}" ${p.id === defaultProg ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          ${isAdmin ? '' : '<p class="form-help">As an Editor you can copy scenarios into your own programmes.</p>'}
        </div>
        <div class="option-card">
          <label class="check-row"><input type="checkbox" id="rv-copy-files" checked> Copy attached files</label>
        </div>
        <div class="option-card">
          <label class="check-row"><input type="checkbox" id="rv-copy-reset"> Review the copy in its own right</label>
          <p class="form-help">Clears the review dates, reviewer and clinical and educational sign-off, so the copy shows as needing review until someone checks it.</p>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-click="components.closeModal">Cancel</button>
          <button type="submit" class="btn btn-primary" id="rv-copy-submit">${single ? 'Create copy' : `Create ${scenarios.length} copies`}</button>
        </div>
      </form>`;

    const form = document.getElementById('rv-copy-form');
    form.addEventListener('input', (e) => this.clearFieldError(e.target));
    let busy = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      const programmeId = document.getElementById('rv-copy-programme').value || null;
      const options = { includeFiles: document.getElementById('rv-copy-files').checked, resetReview: document.getElementById('rv-copy-reset').checked };
      const names = scenarios.map(s => single
        ? { title: document.getElementById('rv-copy-title').value.trim(), code: document.getElementById('rv-copy-code').value.trim() }
        : { title: `${s.title}${document.getElementById('rv-copy-title-suffix').value}`.trim(), code: `${s.code}${document.getElementById('rv-copy-code-suffix').value}`.trim() });
      if (single) {
        const problems = [];
        if (!names[0].title) problems.push({ path: 'title', message: 'Give the copy a title.' });
        if (!names[0].code) problems.push({ path: 'code', message: 'Give the copy a code.' });
        if (this.showModalProblems(problems, { title: 'rv-copy-title', code: 'rv-copy-code' })) return;
      }
      if (!isAdmin && !programmeId) { app.showToast('Choose one of your programmes for the copy.', 'error'); return; }

      const submit = document.getElementById('rv-copy-submit');
      busy = true;
      submit.disabled = true;
      const made = [];
      for (let i = 0; i < scenarios.length; i++) {
        try {
          made.push(await api.duplicateScenario(scenarios[i].id, programmeId, { ...options, ...names[i] }));
        } catch (err) {
          app.showToast(`Couldn’t copy “${scenarios[i].title}”: ${err.message}`, 'error');
        }
      }
      busy = false;
      submit.disabled = false;
      if (!made.length) return;
      this.closeModal();
      const dest = programmeId ? this.allProgrammes.find(p => p.id === programmeId)?.name : null;
      const message = made.length === 1 ? `Created “${made[0].title}”${dest ? ` in ${dest}` : ''}.` : `Created ${made.length} copies${dest ? ` in ${dest}` : ''}.`;
      app.showToast(message, 'success', 8000, made.length === 1
        ? { label: 'Open', onClick: () => this.viewScenarioDetail(made[0].id) }
        : {
          label: 'Undo',
          onClick: async () => {
            for (const copy of made) { try { await api.deleteScenario(copy.id); } catch { /* reported below */ } }
            await this.afterReviewChange({ keepSelection: true });
            app.showToast('Copies moved to the recycle bin.', 'success');
          }
        });
      await this.afterReviewChange({ keepSelection: true });
    });
    this.showModal(single ? 'rv-copy-title' : 'rv-copy-title-suffix');
  },

  // --- Review history ---

  async openReviewHistory(id) {
    const card = document.getElementById('modal-card');
    if (!card) return;
    let s;
    try {
      s = await api.getScenario(id);
    } catch (err) {
      app.showToast(err.message, 'error');
      return;
    }
    const today = simRules.todayIso();
    const written = simRules.writtenDate(s);
    const reviewer = simRules.lastReviewer(s);
    const cycle = simRules.reviewCycleMonths(s.lastReviewed, s.nextReviewDue);
    const log = (Array.isArray(s.reviewLog) ? s.reviewLog : []).slice().reverse();
    const fmt = (v, fallback = '—') => esc(simRules.formatDate(v, fallback));
    const stamp = (e) => {
      const when = e.recordedAt ? this.formatFileDate(e.recordedAt) : '';
      const how = e.via === 'editor' ? ' · saved in the editor' : '';
      return `Recorded by ${esc(e.recordedBy || 'unknown')}${when ? `, ${esc(when)}` : ''}${how}`;
    };
    const entryHtml = (e) => e.type === 'rescheduled' ? `
        <li class="rv-entry">
          <span class="rv-entry-icon" aria-hidden="true"><i class="fa-regular fa-calendar"></i></span>
          <div class="rv-entry-body">
            <p class="rv-entry-title">Due date moved to ${fmt(e.nextReviewDue)}</p>
            <p class="rv-entry-meta">${fmt(e.date)}${e.previousDue ? ` · was ${fmt(e.previousDue)}` : ''}</p>
            ${e.reason ? `<p class="rv-entry-notes">${esc(e.reason)}</p>` : ''}
            <p class="rv-entry-stamp">${stamp(e)}</p>
          </div>
        </li>` : `
        <li class="rv-entry">
          <span class="rv-entry-icon is-review" aria-hidden="true"><i class="fa-solid fa-clipboard-check"></i></span>
          <div class="rv-entry-body">
            <p class="rv-entry-title">Reviewed${e.reviewer ? ` by ${esc(e.reviewer)}` : ''} on ${fmt(e.date)}</p>
            <p class="rv-entry-meta">${e.outcome ? `${esc(simRules.reviewOutcomeLabel(e.outcome))} · ` : ''}Next review due ${fmt(e.nextReviewDue, 'not set')}${e.previousDue && e.previousDue !== e.nextReviewDue ? ` (was ${fmt(e.previousDue)})` : ''}</p>
            ${e.notes ? `<p class="rv-entry-notes">${esc(e.notes)}</p>` : ''}
            <p class="rv-entry-stamp">${stamp(e)}</p>
          </div>
        </li>`;
    const canEdit = this.canEditScenario(id);

    card.classList.add('is-wide');
    card.innerHTML = `
      ${this.modalHeader('Review history')}
      <p class="rv-target"><span class="scenario-code">${esc(s.code)}</span> ${esc(s.title)}</p>
      <dl class="fact-grid rv-facts">
        <div class="fact"><dt>Written</dt><dd>${written ? fmt(written.iso) : '—'}${written && written.source !== 'created' ? `<span class="rv-sub">${written.source === 'history' ? 'From version history' : 'Draft started'}</span>` : ''}${s.authors ? `<span class="rv-sub">${esc(s.authors)}</span>` : ''}</dd></div>
        <div class="fact"><dt>Last reviewed</dt><dd>${fmt(s.lastReviewed, 'Not recorded')}<span class="rv-sub">${reviewer ? `by ${esc(reviewer)}` : 'Reviewer not recorded'}</span></dd></div>
        <div class="fact"><dt>Next review due</dt><dd>${fmt(s.nextReviewDue, 'Not set')}<span class="rv-sub">${this.reviewDueChip(s.nextReviewDue, today)}</span></dd></div>
        <div class="fact"><dt>Review cycle</dt><dd>${cycle ? this.cycleText(cycle) : '—'}</dd></div>
      </dl>
      <h3 class="rv-history-title">History</h3>
      ${log.length ? `<ol class="rv-timeline">${log.map(entryHtml).join('')}</ol>` : `
        <p class="empty-note">No reviews recorded in SimHub yet.${simRules.readDate(s.lastReviewed).state === 'ok' ? ` The last review (${fmt(s.lastReviewed)}) was entered before review history was kept.` : ''} Reviews recorded here, and new last-reviewed dates saved in the editor, are listed as they happen.</p>`}
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-click="components.closeModal">Close</button>
        ${canEdit ? '<button type="button" class="btn btn-primary" id="rv-history-record"><i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> Record review</button>' : ''}
      </div>`;
    document.getElementById('rv-history-record')?.addEventListener('click', () => {
      // Make sure the cached summary exists for the record dialog.
      if (!this.allScenarios.some(x => x.id === id)) return;
      this.openRecordReviewModal([id]);
    });
    this.showModal();
  },

  // --- Export ---

  // The review schedule as CSV: the selected scenarios (shown or hidden), or
  // exactly the rows the current filters show, in their current order.
  exportReviewsCsv(ids = null) {
    const today = simRules.todayIso();
    const all = this.reviewRows();
    const selection = Array.isArray(ids) && ids.length > 0;
    const rows = this.sortReviewRows(selection ? all.filter(r => ids.includes(r.s.id)) : this.filterReviewRows(all));
    if (!rows.length) {
      app.showToast('There are no scenarios in the list to export.', 'error');
      return;
    }
    try {
      const csv = this.reviewsCsv(rows, today);
      const scope = selection ? 'selected' : rows.length === all.length ? 'all' : 'filtered';
      this.downloadFile(csv, `simhub_reviews_${scope}_${today}.csv`, 'text/csv;charset=utf-8');
      const what = `${rows.length} scenario${rows.length === 1 ? '' : 's'}`;
      app.showToast(scope === 'all' ? `Review schedule downloaded: all ${what}.`
        : scope === 'selected' ? `Review schedule downloaded: the ${what} selected.`
        : `Review schedule downloaded: the ${what} matching your filters.`, 'success', 5000);
    } catch (err) {
      app.showToast('Couldn’t create the CSV file: ' + err.message, 'error');
    }
  },

  // CSV text (RFC 4180: every cell quoted, quotes doubled, line breaks kept
  // inside quotes), with a byte-order mark so Excel reads it as UTF-8. Cells
  // a spreadsheet would run as a formula (= + - @, tab, carriage return,
  // including after leading spaces) are prefixed with an apostrophe.
  reviewsCsv(rows, today = simRules.todayIso()) {
    const cell = (v) => {
      const text = String(v ?? '');
      return this.csvQuote(/^\s*[=+\-@\t\r]/.test(text) ? `'${text}` : text);
    };
    const bucketLabel = Object.fromEntries(simRules.REVIEW_BUCKETS.map(b => [b.value, b.label]));
    const header = ['code', 'title', 'status', 'programmes', 'written', 'last_reviewed', 'last_reviewed_by', 'last_outcome', 'next_review_due', 'review_status', 'due'];
    const lines = rows.map(r => [
      r.s.code, r.s.title, r.s.status === 'draft' ? 'Draft' : r.s.state === 'incomplete' ? 'Incomplete' : 'Ready',
      r.progs.map(p => p.name).join('; '),
      r.written?.iso || '',
      r.last.state === 'ok' ? r.last.iso : (r.s.lastReviewed || ''),
      r.reviewer,
      r.s.lastReview ? simRules.reviewOutcomeLabel(r.s.lastReview.outcome) : '',
      r.due.state === 'ok' ? r.due.iso : (r.s.nextReviewDue || ''),
      bucketLabel[r.bucket] || '',
      simRules.dueText(r.s.nextReviewDue, today)
    ].map(cell).join(','));
    return '\uFEFF' + [header.join(','), ...lines].join('\r\n') + '\r\n';
  }
});
