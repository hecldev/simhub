// Insights: the library at a glance. Figures, the library pulse (a year of
// work drawn as a heart trace), readiness and what holds it back, when
// reviews fall due, ASPiH coverage, the shape of a session, how complete
// each editor section is, modality, programmes and the people doing the work.
//
// The numbers come from insights-model.js over compact facts from
// GET /api/insights. Charts are HTML bars and one hand-built SVG, coloured
// from the tokens; every value is also shown in words.

const insights = {
  data: null,          // { today, scenarios }
  programme: 'all',    // 'all' | 'none' | a programme id
  activeWeek: null,    // keyboard / pointer position on the pulse
  resizeTimer: null,

  // Draw from the cache at once (if any), then refresh from the server.
  // The pulse draws itself once per visit to the page.
  async open() {
    this.entering = true;
    this.render();
    try {
      const [data, programmes, categories] = await Promise.all([api.getInsights(), api.getProgrammes(), api.getCategories()]);
      this.data = data;
      components.allProgrammes = programmes;
      components.allCategories = categories;
    } catch (err) {
      app.showToast('Failed to load insights: ' + err.message, 'error');
      if (!this.data) this.renderError();
      return;
    }
    if (app.currentView === 'insights') this.render();
  },

  setProgramme(value) {
    this.programme = value || 'all';
    this.entering = true;
    this.render();
    app.syncUrl('insights', { replace: true });
  },

  // --- Scope ----------------------------------------------------------------

  programmes() { return components.allProgrammes || []; },

  scoped() {
    const all = this.data?.scenarios || [];
    if (this.programme === 'all') return all;
    if (this.programme === 'none') {
      const inSome = new Set(this.programmes().flatMap(p => p.scenarioIds || []));
      return all.filter(f => !inSome.has(f.id));
    }
    const prog = this.programmes().find(p => p.id === this.programme);
    const ids = new Set(prog?.scenarioIds || []);
    return all.filter(f => ids.has(f.id));
  },

  scopeName() {
    if (this.programme === 'all') return null;
    if (this.programme === 'none') return 'Not in a programme';
    return this.programmes().find(p => p.id === this.programme)?.name || null;
  },

  renderFilter() {
    const select = document.getElementById('insights-programme');
    if (!select) return;
    const progs = [...this.programmes()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (this.programme !== 'all' && this.programme !== 'none' && !progs.some(p => p.id === this.programme)) this.programme = 'all';
    select.innerHTML = `
      <option value="all">All programmes</option>
      ${progs.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
      <option value="none">Not in a programme</option>`;
    select.value = this.programme;
  },

  // --- Formatting -----------------------------------------------------------

  plural(n, word, many = `${word}s`) { return `${n} ${n === 1 ? word : many}`; },

  hours(minutes) {
    if (!minutes) return { value: '0', unit: 'h' };
    if (minutes < 60) return { value: String(minutes), unit: 'min' };
    const h = minutes / 60;
    return { value: h < 10 ? String(Math.round(h * 10) / 10) : String(Math.round(h)), unit: 'h' };
  },

  shortDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
  },

  // --- Rendering ------------------------------------------------------------

  renderError() {
    const root = document.getElementById('insights-root');
    if (!root) return;
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true"><i class="fa-solid fa-chart-simple"></i></span>
        <h3>Insights couldn’t load</h3>
        <p>Check your connection, then try again.</p>
        <button type="button" class="btn btn-secondary" data-click="insights.open">Try again</button>
      </div>`;
  },

  render() {
    const root = document.getElementById('insights-root');
    if (!root) return;
    this.renderFilter();
    if (!this.data) {
      root.innerHTML = `<div class="ins-loading" role="status"><span class="sr-only">Loading insights…</span>${'<div class="ins-skeleton"></div>'.repeat(3)}</div>`;
      return;
    }

    const list = this.scoped();
    const today = this.data.today || simRules.todayIso();
    const sum = insightsModel.summarise(list, { today, rules: simRules });
    const scope = this.scopeName();

    const desc = document.getElementById('insights-desc');
    if (desc) {
      desc.textContent = list.length
        ? `${this.plural(list.length, 'scenario')}${scope ? ` in ${scope}` : ' in the library'}: how ready they are, when they’re due for review and how the work is going.`
        : 'How ready your scenarios are, when they’re due for review and how the work is going.';
    }

    if (!list.length) {
      root.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon" aria-hidden="true"><i class="fa-solid fa-chart-simple"></i></span>
          <h3>${scope ? `No scenarios in ${esc(scope)}` : 'No scenarios yet'}</h3>
          <p>${scope ? 'Choose another programme to see its insights.' : 'Insights appear here once the library has scenarios.'}</p>
          ${scope ? '<button type="button" class="btn btn-secondary" data-click="insights.setProgramme" data-arg="all">Show all programmes</button>' : ''}
        </div>`;
      return;
    }

    const animate = this.entering && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.summary = sum;
    root.classList.toggle('is-entering', animate);
    root.innerHTML = `
      ${this.figuresHtml(sum, list)}
      <div class="ins-grid">
        ${this.pulseHtml(sum)}
        ${this.readinessHtml(sum)}
        ${this.horizonHtml(sum)}
        ${this.aspihHtml(sum)}
        ${this.sessionHtml(sum)}
        ${this.sectionsHtml(sum)}
        ${this.modalityHtml(sum)}
        ${this.programme === 'all' ? this.programmesHtml(list) : ''}
        ${this.peopleHtml(sum, this.programme === 'all')}
      </div>`;
    this.drawPulse({ animate });
    this.entering = false;
    // Let the next redraw (a resize, a refresh) arrive without replaying.
    if (animate) setTimeout(() => root.classList.remove('is-entering'), 3200);
  },

  // --- Figures --------------------------------------------------------------

  figuresHtml(sum, list) {
    const progCount = new Set(this.programmes().filter(p => (p.scenarioIds || []).some(id => list.some(f => f.id === id))).map(p => p.id)).size;
    const session = this.hours(sum.timing.sessionMinutes);
    const r = sum.reviews;
    const reviewTone = r.buckets.overdue ? 'warn' : r.buckets.undated ? 'attention' : 'ok';
    return `
      <div class="stats-strip ins-figures" role="group" aria-label="Key figures">
        <div class="stat-tile">
          <span class="stat-label">Scenarios${this.programme === 'all' ? ` · in ${this.plural(progCount, 'programme')}` : ''}</span>
          <span class="stat-value">${sum.total}</span>
        </div>
        <div class="stat-tile">
          <span class="stat-label">Ready for use · ${sum.states.ready} of ${sum.total}</span>
          <span class="stat-value">${sum.readyPct}<span class="stat-unit">%</span></span>
        </div>
        <div class="stat-tile ins-tile-${reviewTone}">
          <span class="stat-label">${r.buckets.overdue ? `Reviews in date · ${r.buckets.overdue} overdue` : r.buckets.undated ? `Reviews in date · ${r.buckets.undated} without a date` : 'Reviews in date'}</span>
          <span class="stat-value">${r.onTrackPct}<span class="stat-unit">%</span></span>
        </div>
        <div class="stat-tile" title="Every scenario’s whole session, prebrief to debrief, added up. Each scenario counted once.">
          <span class="stat-label">Of teaching, prebrief to debrief</span>
          <span class="stat-value">${session.value}<span class="stat-unit">${session.unit}</span></span>
        </div>
        <div class="stat-tile">
          <span class="stat-label">Changes in the last 12 months</span>
          <span class="stat-value">${sum.activity.totals.total - sum.activity.totals.rescheduled}</span>
        </div>
      </div>`;
  },

  // --- Shared pieces ----------------------------------------------------------

  panel({ id, title, sub = '', span = 6, body, foot = '', cls = '' }) {
    return `
      <section class="panel ins-panel span-${span} ${cls}" aria-labelledby="ins-h-${id}">
        <header class="ins-panel-head">
          <h2 class="ins-panel-title" id="ins-h-${id}">${title}</h2>
          ${sub ? `<p class="ins-panel-sub">${sub}</p>` : ''}
        </header>
        ${body}
        ${foot ? `<div class="ins-panel-foot">${foot}</div>` : ''}
      </section>`;
  },

  headline(value, unit, label) {
    return `<p class="ins-headline"><span class="ins-headline-value">${value}${unit ? `<span class="ins-headline-unit">${unit}</span>` : ''}</span> <span class="ins-headline-label">${label}</span></p>`;
  },

  legend(items) {
    return `<ul class="ins-legend">${items.map(([tone, label, n]) => `<li><span class="ins-key tone-${tone}" aria-hidden="true"></span>${label}${n == null ? '' : ` <strong>${n}</strong>`}</li>`).join('')}</ul>`;
  },

  // A full-width bar split by count. `parts`: [[tone, count, label]].
  stack(parts, i = 0) {
    const total = parts.reduce((n, [, c]) => n + c, 0) || 1;
    return `<span class="ins-stack" style="--i:${i}">${parts.filter(([, c]) => c > 0).map(([tone, c, label]) => `<span class="ins-seg tone-${tone}" style="flex-grow:${c / total}" title="${esc(label)}: ${c}"></span>`).join('')}</span>`;
  },

  // A labelled row with a single bar out of `max`.
  barRow(label, value, max, { i = 0, tone = 'ink', note = '', before = '', title = '' } = {}) {
    const v = max ? Math.max(value / max, value ? 0.02 : 0) : 0;
    return `
      <li class="ins-row">
        <span class="ins-row-label" ${title ? `title="${esc(title)}"` : ''}>${before}<span class="ins-row-text">${label}</span></span>
        <span class="ins-track"><span class="ins-fill tone-${tone}" style="--v:${v.toFixed(4)};--i:${i}"></span></span>
        <span class="ins-row-value">${value}${note ? ` <span class="ins-row-note">${note}</span>` : ''}</span>
      </li>`;
  },

  // Vertical columns: [{ label, sub, value, tone }]
  columns(cols, { ariaLabel, gapAfter = -1 } = {}) {
    const max = Math.max(1, ...cols.map(c => c.value));
    return `
      <ol class="ins-cols" aria-label="${esc(ariaLabel)}">
        ${cols.map((c, i) => `
          <li class="ins-col ${i === gapAfter ? 'gap-after' : ''}">
            <span class="ins-col-value">${c.value}</span>
            <span class="ins-col-bar-wrap"><span class="ins-col-bar tone-${c.value ? c.tone : 'empty'}" style="--v:${c.value ? Math.max(c.value / max, 0.04).toFixed(4) : 0};--i:${i}"></span></span>
            <span class="ins-col-label">${c.label}${c.sub ? `<span class="ins-col-sub">${c.sub}</span>` : ''}</span>
            <span class="sr-only">: ${this.plural(c.value, 'scenario')}</span>
          </li>`).join('')}
      </ol>`;
  },

  // --- Library pulse --------------------------------------------------------

  pulseHtml(sum) {
    const a = sum.activity;
    const t = a.totals;
    const changes = t.total - t.rescheduled;
    const busiest = [...a.months].sort((x, y) => y.total - x.total)[0];
    const months = a.months.filter(m => m.total);
    return `
      <section class="panel ins-panel ins-pulse span-12" aria-labelledby="ins-h-pulse">
        <div class="ins-pulse-head">
          <div>
            <h2 class="ins-panel-title" id="ins-h-pulse"><i class="fa-solid fa-heart-pulse" aria-hidden="true"></i> Library pulse</h2>
            <p class="ins-panel-sub">Every scenario written, review recorded and new version released, week by week for the last 12 months.</p>
          </div>
          <dl class="ins-pulse-figures">
            <div><dt>Written</dt><dd>${t.written}</dd></div>
            <div><dt>Reviews</dt><dd>${t.review}</dd></div>
            <div><dt>New versions</dt><dd>${t.version}</dd></div>
            <div class="is-total"><dt>${changes === 1 ? 'Change' : 'Changes'}</dt><dd>${changes}</dd></div>
          </dl>
        </div>
        <div class="ins-pulse-strip" id="ins-pulse-strip" tabindex="0" role="group"
             aria-roledescription="chart"
             aria-label="Library pulse: ${changes} changes in the last 12 months${busiest?.total ? `, busiest in ${esc(busiest.label)}` : ''}. Use the left and right arrow keys to read each week."
             aria-describedby="ins-pulse-live">
          <svg aria-hidden="true" focusable="false"></svg>
          <div class="ins-pulse-tip" id="ins-pulse-tip" hidden></div>
        </div>
        <p class="sr-only" id="ins-pulse-live" aria-live="polite"></p>
        <details class="ins-pulse-table">
          <summary>Activity by month</summary>
          ${months.length ? `
          <div class="table-wrap">
            <table class="data-table ins-table">
              <thead><tr><th scope="col">Month</th><th scope="col">Written</th><th scope="col">Reviews</th><th scope="col">New versions</th><th scope="col">Due dates moved</th></tr></thead>
              <tbody>${months.map(m => `<tr><th scope="row">${esc(m.label)}</th><td>${m.written}</td><td>${m.review}</td><td>${m.version}</td><td>${m.rescheduled}</td></tr>`).join('')}</tbody>
            </table>
          </div>` : '<p class="ins-empty-line">Nothing has been written, reviewed or versioned in the last 12 months.</p>'}
        </details>
      </section>`;
  },

  // The trace: a flat baseline with one heartbeat per active week, the
  // R wave as tall as that week's work. Quiet weeks stay flat.
  drawPulse({ animate = false } = {}) {
    const strip = document.getElementById('ins-pulse-strip');
    const svg = strip?.querySelector('svg');
    if (!strip || !svg || !this.summary) return;
    const W = Math.max(280, Math.round(strip.clientWidth));
    const H = Math.round(strip.clientHeight) || 200;
    const all = this.summary.activity.weeks;
    const weeks = W < 560 ? all.slice(-26) : all;
    this.pulseWeeks = weeks;
    const padX = 14, padTop = 34, padBottom = 30;
    const step = (W - padX * 2) / weeks.length;
    const base = H - padBottom - 22;
    const ampMax = base - padTop;
    const peak = Math.max(1, ...weeks.map(w => w.total));
    const amp = (n) => Math.max(14, (n / peak) * ampMax);

    let d = `M${padX},${base}`;
    const r = (n) => Math.round(n * 10) / 10;
    weeks.forEach((w, i) => {
      const x = padX + i * step;
      const at = (f) => r(x + f * step);
      if (!w.total) { d += ` L${at(1)},${base}`; return; }
      const a = amp(w.total);
      d += ` L${at(0.2)},${base}`
        + ` Q${at(0.28)},${r(base - Math.min(8, a * 0.12))} ${at(0.36)},${base}`   // P
        + ` L${at(0.44)},${r(base + 4)}`                                           // Q
        + ` L${at(0.52)},${r(base - a)}`                                           // R
        + ` L${at(0.6)},${r(base + Math.min(14, 5 + a * 0.12))}`                   // S
        + ` L${at(0.67)},${base}`
        + ` Q${at(0.79)},${r(base - Math.min(12, 4 + a * 0.14))} ${at(0.9)},${base}` // T
        + ` L${at(1)},${base}`;
    });
    const endX = r(padX + weeks.length * step);

    // Month ticks where a new month begins, kept apart so they never collide.
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const ticks = [];
    let lastX = -Infinity;
    weeks.forEach((w, i) => {
      const prev = weeks[i - 1];
      if (prev && prev.start.slice(0, 7) === w.start.slice(0, 7)) return;
      const x = padX + i * step;
      const m = Number(w.start.slice(5, 7)) - 1;
      const withYear = m === 0 || !ticks.length;
      if (x - lastX < (ticks[ticks.length - 1]?.withYear ? 58 : 36)) return;
      ticks.push({ x, withYear, label: withYear ? `${MONTHS[m]} ’${w.start.slice(2, 4)}` : MONTHS[m] });
      lastX = x;
    });

    // Direct labels: the busiest week, and this week.
    const peakIdx = weeks.reduce((best, w, i) => (w.total && (best < 0 || w.total >= weeks[best].total) ? i : best), -1);
    const label = (i, text, cls) => {
      const x = padX + (i + 0.52) * step;
      const y = base - amp(weeks[i].total) - 10;
      const anchor = x < 60 ? 'start' : x > W - 60 ? 'end' : 'middle';
      return `<text class="${cls}" x="${r(x)}" y="${r(y)}" text-anchor="${anchor}">${text}</text>`;
    };
    const peakLabel = peakIdx >= 0 ? label(peakIdx, `${weeks[peakIdx].total} · busiest week`, `ins-pulse-label${animate ? ' is-drawing' : ''}`) : '';

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    svg.innerHTML = `
      <line class="ins-pulse-base" x1="${padX}" x2="${endX}" y1="${base}" y2="${base}"></line>
      ${ticks.map(t => `<line class="ins-pulse-tick" x1="${r(t.x)}" x2="${r(t.x)}" y1="${base + 10}" y2="${base + 16}"></line><text class="ins-pulse-month" x="${r(t.x)}" y="${H - 10}" text-anchor="${t.x < 30 ? 'start' : 'middle'}">${t.label}</text>`).join('')}
      <line class="ins-pulse-cursor" id="ins-pulse-cursor" x1="0" x2="0" y1="${padTop - 18}" y2="${base + 16}" visibility="hidden"></line>
      <path class="ins-pulse-trace ${animate ? 'is-drawing' : ''}" d="${d}" pathLength="1"></path>
      ${peakLabel}
      <circle class="ins-pulse-dot ${animate ? 'is-drawing' : ''}" cx="${endX}" cy="${base}" r="4.5"></circle>
      <text class="ins-pulse-now" x="${endX}" y="${base + 27}" text-anchor="end">This week</text>`;
    this.pulseGeom = { padX, step, base, amp, W };
    this.bindPulse(strip);
    if (this.activeWeek != null) this.showWeek(Math.min(this.activeWeek, weeks.length - 1), { announce: false });
  },

  bindPulse(strip) {
    if (strip.dataset.bound) return;
    strip.dataset.bound = '1';
    const indexAt = (clientX) => {
      const { padX, step } = this.pulseGeom;
      const x = clientX - strip.getBoundingClientRect().left;
      return Math.max(0, Math.min(this.pulseWeeks.length - 1, Math.floor((x - padX) / step)));
    };
    strip.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' || e.isPrimary) this.showWeek(indexAt(e.clientX), { announce: false }); });
    strip.addEventListener('pointerdown', (e) => this.showWeek(indexAt(e.clientX), { announce: false }));
    strip.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== strip) this.hideWeek(); });
    strip.addEventListener('blur', () => this.hideWeek());
    strip.addEventListener('keydown', (e) => {
      const last = this.pulseWeeks.length - 1;
      const cur = this.activeWeek ?? last + 1;
      const next = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: last }[e.key];
      if (e.key === 'Escape') { this.hideWeek(); return; }
      if (next === undefined) return;
      e.preventDefault();
      this.showWeek(Math.max(0, Math.min(last, next)));
    });
  },

  weekText(w) {
    const parts = [
      w.written && `${w.written} written`,
      w.review && this.plural(w.review, 'review'),
      w.version && this.plural(w.version, 'new version'),
      w.rescheduled && this.plural(w.rescheduled, 'due date moved', 'due dates moved')
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'No activity';
  },

  showWeek(i, { announce = true } = {}) {
    const w = this.pulseWeeks?.[i];
    const tip = document.getElementById('ins-pulse-tip');
    const cursor = document.getElementById('ins-pulse-cursor');
    if (!w || !tip || !cursor) return;
    this.activeWeek = i;
    const { padX, step, W } = this.pulseGeom;
    const x = padX + (i + 0.52) * step;
    cursor.setAttribute('x1', x);
    cursor.setAttribute('x2', x);
    cursor.setAttribute('visibility', 'visible');
    tip.innerHTML = `<span class="ins-tip-date">Week of ${esc(this.shortDate(w.start))}</span><span class="ins-tip-body">${esc(this.weekText(w))}</span>`;
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(8, Math.min(W - tip.offsetWidth - 8, x - half))}px`;
    if (announce) {
      const live = document.getElementById('ins-pulse-live');
      if (live) live.textContent = `Week of ${this.shortDate(w.start)}: ${this.weekText(w)}.`;
    }
  },

  hideWeek() {
    this.activeWeek = null;
    const tip = document.getElementById('ins-pulse-tip');
    if (tip) tip.hidden = true;
    document.getElementById('ins-pulse-cursor')?.setAttribute('visibility', 'hidden');
  },

  onResize() {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => { if (app.currentView === 'insights') this.drawPulse(); }, 120);
  },

  // --- Readiness --------------------------------------------------------------

  readinessHtml(sum) {
    const s = sum.states;
    const top = sum.missing.slice(0, 5);
    const notReady = s.incomplete + s.draft;
    const body = `
      ${this.headline(sum.readyPct, '%', `ready for use · ${s.ready} of ${sum.total}`)}
      ${this.stack([['success', s.ready, 'Ready for use'], ['muted', s.incomplete, 'Incomplete'], ['warning', s.draft, 'Draft']])}
      ${this.legend([['success', 'Ready for use', s.ready], ['muted', 'Incomplete', s.incomplete], ['warning', 'Draft', s.draft]])}
      <h3 class="ins-subhead">${top.length ? 'Most often missing' : 'Nothing missing'}</h3>
      ${top.length
        ? `<ul class="ins-rows">${top.map((m, i) => this.barRow(esc(m.label), m.count, notReady || sum.total, { i, tone: 'ink', note: m.count === 1 ? 'scenario' : 'scenarios' })).join('')}</ul>`
        : `<p class="ins-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Every scenario has the details it needs for use.</p>`}`;
    return this.panel({
      id: 'readiness', title: 'Readiness', span: 6,
      sub: 'Ready for use means the governance details and timings are in. These are the details most often holding scenarios back.',
      body
    });
  },

  // --- Review horizon ---------------------------------------------------------

  horizonHtml(sum) {
    const r = sum.reviews;
    const cols = [
      { label: 'Overdue', value: r.buckets.overdue, tone: 'danger' },
      { label: 'No date', value: r.buckets.undated, tone: 'warning' },
      ...r.horizon.map((h, i) => ({ label: h.label, sub: i === 0 || h.label === 'Jan' ? String(h.year) : '', value: h.count, tone: h.soon ? 'soon' : 'ink-soft' }))
    ];
    const links = [];
    if (r.buckets.overdue) links.push(['overdue', 'See overdue reviews']);
    else if (r.buckets.due30) links.push(['due30', 'See reviews due this month']);
    links.push(['all', 'Review schedule']);
    const body = `
      ${this.headline(r.onTrackPct, '%', `in date · ${r.onTrack} of ${sum.total}`)}
      ${this.columns(cols, { ariaLabel: 'Reviews due: overdue, no valid date, then each of the next 12 months', gapAfter: 1 })}
      ${this.legend([['danger', 'Overdue'], ['warning', 'No valid date'], ['soon', `Due within ${simRules.REVIEW_SOON_DAYS || 90} days`], ['ink-soft', 'Due later']])}
      ${r.later ? `<p class="ins-note">${this.plural(r.later, 'scenario')} due more than 12 months from now.</p>` : ''}`;
    return this.panel({
      id: 'horizon', title: 'Review horizon', span: 6,
      sub: 'When each scenario’s next review falls due, month by month.',
      body,
      foot: links.map(([status, label]) => `<button type="button" class="stat-link" data-click="insights.openReviews" data-arg="${status}">${label} <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>`).join('')
    });
  },

  openReviews(status) {
    const st = components.reviewsState();
    st.status = status || 'all';
    st.programme = this.programme;
    st.q = '';
    const input = document.getElementById('review-search');
    if (input) input.value = '';
    app.navigate('reviews');
  },

  // --- ASPiH ------------------------------------------------------------------

  aspihHtml(sum) {
    const o = sum.aspihOverall;
    const rows = sum.aspih.map((a, i) => {
      const c = a.counts;
      return `
        <li class="ins-row ins-row-stack">
          <span class="ins-row-label" title="${esc(a.domain)}"><span class="ins-row-text">${esc(a.short)}</span></span>
          ${this.stack([['success', c.met, 'Met'], ['warning', c['needs-work'], 'Needs work'], ['muted', c['not-applicable'], 'Not applicable'], ['empty', c['not-reviewed'], 'Not reviewed']], i)}
          <span class="ins-row-value">${c.met}<span class="ins-row-note"> met</span></span>
          <span class="sr-only">${esc(a.domain)}: ${c.met} met, ${c['needs-work']} needs work, ${c['not-applicable']} not applicable, ${c['not-reviewed']} not reviewed.</span>
        </li>`;
    }).join('');
    const body = `
      ${this.headline(o.metPct, '%', `of applicable standards met · ${o.answered} of ${o.possible} answers given`)}
      ${this.legend([['success', 'Met'], ['warning', 'Needs work'], ['muted', 'Not applicable'], ['empty', 'Not reviewed']])}
      <ul class="ins-rows">${rows}</ul>`;
    return this.panel({
      id: 'aspih', title: 'ASPiH standards', span: 7,
      sub: 'How each scenario has been assessed against the ASPiH standards framework.',
      body
    });
  },

  // --- Session shape ----------------------------------------------------------

  sessionHtml(sum) {
    const t = sum.timing;
    const parts = [['Prebrief', t.prebrief, 'muted'], ['Scenario', t.run, 'ink'], ['Debrief', t.debrief, 'ink-soft']].filter(([, m]) => m);
    const partsTotal = parts.reduce((n, [, m]) => n + m, 0) || 1;
    const ratio = t.ratio;
    const ratioText = ratio == null ? ''
      : ratio >= 1.05 ? `Debrief usually runs <strong>${Math.round(ratio * 10) / 10}×</strong> as long as the scenario.`
      : ratio <= 0.95 ? `Debrief is usually <strong>${Math.round(ratio * 100)}%</strong> of the scenario’s length.`
      : 'Debrief usually runs as long as the scenario.';
    const body = `
      ${t.total == null ? '<p class="ins-empty-line">No session timings have been entered yet.</p>' : `
      ${this.headline(t.total, 'min', 'typical session (median)')}
      <div class="ins-timeline" role="img" aria-label="Typical session: ${parts.map(([l, m]) => `${l} ${m} minutes`).join(', ')}">
        ${parts.map(([label, m, tone], i) => `
          <span class="ins-tl-part" style="flex-grow:${m / partsTotal}">
            <span class="ins-tl-bar tone-${tone}" style="--i:${i}"></span>
            <span class="ins-tl-label">${label}<strong>${m} min</strong></span>
          </span>`).join('')}
      </div>
      ${ratioText ? `<p class="ins-note">${ratioText}${sum.phases ? ` Scenarios usually have <strong>${this.plural(sum.phases, 'phase')}</strong>.` : ''}</p>` : ''}
      <h3 class="ins-subhead">Whole session length, minutes</h3>
      ${this.columns(t.bands.map(b => ({ label: b.label, value: b.count, tone: 'ink-soft' })), { ariaLabel: 'Scenarios by whole session length in minutes' })}`}`;
    return this.panel({
      id: 'session', title: 'Session shape', span: 5,
      sub: 'The middle value across scenarios for each part of the session.',
      body
    });
  },

  // --- Sections -----------------------------------------------------------------

  sectionsHtml(sum) {
    const rows = sum.sections.map((s, i) => {
      const c = s.counts;
      const pct = sum.total ? Math.round(c.complete / sum.total * 100) : 0;
      return `
        <li class="ins-row ins-row-stack">
          <span class="ins-row-label"><span class="ins-sec-dot sec-${esc(s.key)}" aria-hidden="true"></span><span class="ins-row-text">${esc(s.label)}</span>${s.required ? '<span class="ins-req">Required</span>' : ''}</span>
          ${this.stack([['success', c.complete, 'Complete'], ['soon', c.partial, 'In progress'], ['empty', c.empty, 'Not started']], i)}
          <span class="ins-row-value">${pct}<span class="ins-row-note">%</span></span>
          <span class="sr-only">${esc(s.label)}: ${c.complete} complete, ${c.partial} in progress, ${c.empty} not started.</span>
        </li>`;
    }).join('');
    return this.panel({
      id: 'sections', title: 'Section completeness', span: 6,
      sub: 'How far scenarios get through each step of the editor. The figure is the share complete.',
      body: `${this.legend([['success', 'Complete'], ['soon', 'In progress'], ['empty', 'Not started']])}<ul class="ins-rows">${rows}</ul>`
    });
  },

  // --- Modality -------------------------------------------------------------------

  modalityHtml(sum) {
    const top = sum.modality.slice(0, 6);
    const rest = sum.modality.slice(6).reduce((n, m) => n + m.count, 0);
    const max = Math.max(...top.map(m => m.count), rest);
    const rows = top.map((m, i) => this.barRow(esc(m.label), m.count, max, { i, tone: m.label === 'Not stated' ? 'muted' : 'ink', note: `${Math.round(m.count / sum.total * 100)}%` }));
    if (rest) rows.push(this.barRow('Other', rest, max, { i: top.length, tone: 'muted', note: `${Math.round(rest / sum.total * 100)}%` }));
    return this.panel({
      id: 'modality', title: 'Modality', span: 6,
      sub: 'How the scenarios are delivered.',
      body: `<ul class="ins-rows">${rows.join('')}</ul>`
    });
  },

  // --- Programmes -------------------------------------------------------------------

  programmesHtml(list) {
    const byId = new Map(list.map(f => [f.id, f]));
    const rows = this.programmes().map(p => {
      const items = (p.scenarioIds || []).map(id => byId.get(id)).filter(Boolean);
      return { p, count: items.length, minutes: items.reduce((n, f) => n + (f.timing.total || 0), 0), cat: components.programmeCategory(p) };
    }).sort((a, b) => b.count - a.count || String(a.p.name).localeCompare(String(b.p.name)));
    const shown = rows.slice(0, 8);
    const max = Math.max(1, ...shown.map(r => r.count));
    const body = rows.length ? `
      <ul class="ins-rows">
        ${shown.map((r, i) => {
          const h = this.hours(r.minutes);
          return this.barRow(
            `<button type="button" class="ins-link" data-click="components.openProgramme" data-arg="${esc(r.p.id)}">${esc(r.p.name)}</button>`,
            r.count, max,
            { i, tone: 'ink', note: r.minutes ? `· ${h.value} ${h.unit}` : '', before: `<span class="ins-cat-dot ${r.cat ? `cat-${esc(r.cat.color)}` : 'is-none'}" aria-hidden="true"></span>`, title: r.cat ? `${r.cat.name}` : 'No category' });
        }).join('')}
      </ul>
      ${rows.length > shown.length ? `<p class="ins-note">and ${this.plural(rows.length - shown.length, 'more programme')}.</p>` : ''}`
      : '<p class="ins-empty-line">No programmes yet.</p>';
    return this.panel({
      id: 'programmes', title: 'Programmes', span: 7,
      sub: 'Scenarios in each programme, and the session time they add up to.',
      body
    });
  },

  // --- People -----------------------------------------------------------------------

  peopleHtml(sum, beside) {
    const person = (p, i, unit) => `
      <li class="ins-person" style="--i:${i}">
        <span class="user-avatar ${components.avatarClass(p.label)}" aria-hidden="true">${esc(components.initials(p.label))}</span>
        <span class="ins-person-name">${esc(p.label)}</span>
        <span class="ins-person-count">${this.plural(p.count, unit)}</span>
      </li>`;
    const authors = sum.people.authors.slice(0, 5);
    const reviewers = sum.people.reviewers.slice(0, 5);
    const body = `
      <div class="ins-people">
        <div>
          <h3 class="ins-subhead">Authors</h3>
          ${authors.length ? `<ol class="ins-people-list">${authors.map((p, i) => person(p, i, 'scenario')).join('')}</ol>` : '<p class="ins-empty-line">No authors recorded yet.</p>'}
        </div>
        <div>
          <h3 class="ins-subhead">Reviewers, last 12 months</h3>
          ${reviewers.length ? `<ol class="ins-people-list">${reviewers.map((p, i) => person(p, i, 'review')).join('')}</ol>` : '<p class="ins-empty-line">No reviews recorded in the last 12 months.</p>'}
        </div>
      </div>`;
    return this.panel({
      id: 'people', title: 'People', span: beside ? 5 : 12,
      sub: 'Who writes and reviews the scenarios, by the names recorded on them.',
      body, cls: beside ? '' : 'is-wide'
    });
  }
};

window.addEventListener('resize', () => insights.onResize());
