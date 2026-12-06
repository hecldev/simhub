// Analytics (Admins): how SimHub itself is used, from Umami.
//
// Two jobs:
//   1. Page views. When the server has Umami set up it adds the tracker tag
//      (automatic tracking off). Each page shown is sent here as a route
//      template, "/scenarios/:id" rather than the address, with a generic
//      title, so no scenario id, search text or scenario title leaves SimHub.
//      Without the tag (the default) nothing is sent anywhere.
//   2. The Analytics page: figures from GET /api/analytics, which reads
//      Umami server-side; the server refuses anyone but an Admin.
//
// Charts reuse the Insights pieces (stat strip, panels, bar rows).

/* global api, app, components, esc, insights */

const analytics = {
  range: '7d',
  data: null,
  error: null,
  loading: false,
  lastSent: null,
  pending: null,

  RANGES: { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' },

  // --- Page views ------------------------------------------------------------

  // "#/scenarios/abc/edit?x=1" -> "/scenarios/:id/edit". Record ids are the
  // only variable part of SimHub's addresses besides queries, which go.
  templatePath(hash) {
    const parts = String(hash || '').replace(/^#/, '').split('?')[0].split('/').filter(Boolean);
    if (['programmes', 'scenarios'].includes(parts[0]) && parts[1] && !['new', 'all'].includes(parts[1])) parts[1] = ':id';
    return `/${parts.join('/')}`;
  },

  PAGE_NAMES: {
    '/': 'Home',
    '/sign-in': 'Sign in',
    '/programmes/all': 'Library',
    '/programmes/:id': 'Programme',
    '/scenarios/:id': 'Scenario',
    '/scenarios/:id/edit': 'Edit scenario',
    '/scenarios/new': 'New scenario',
    '/organiser': 'Organiser',
    '/reviews': 'Reviews',
    '/insights': 'Insights',
    '/checklists': 'Checklists',
    '/guide': 'Guide',
    '/users': 'Users',
    '/recycle-bin': 'Recycle bin',
    '/import': 'Import from iRIS',
    '/analytics': 'Analytics',
    '/not-found': 'Not found'
  },

  pageName(path) {
    if (this.PAGE_NAMES[path]) return this.PAGE_NAMES[path];
    if (path.startsWith('/guide/')) return 'Guide article';
    return null;
  },

  // Called by app.navigate after a page is shown.
  trackView(viewId) {
    const hash = viewId === 'sign-in' ? '#/sign-in' : viewId === 'not-found' ? '#/not-found' : app.routeFor(viewId);
    if (!hash) return;
    this.send(this.templatePath(hash));
  },

  send(url) {
    // Re-rendering the same page (a refresh, a filter) is not a new view.
    if (this.lastSent === url) return;
    const tag = document.querySelector('script[data-website-id][data-auto-track="false"]');
    if (!tag) return; // analytics not configured: send nothing
    if (!window.umami?.track) {
      // The tracker loads deferred; send the latest page once it's ready.
      if (!this.pending) tag.addEventListener('load', () => { const p = this.pending; this.pending = null; if (p) this.send(p); }, { once: true });
      this.pending = url;
      return;
    }
    this.lastSent = url;
    const title = this.pageName(url) || 'SimHub';
    try {
      window.umami.track(props => ({ ...props, url, title, referrer: '' }));
    } catch { /* analytics must never break the app */ }
  },

  // --- Page ------------------------------------------------------------------

  async open() {
    const select = document.getElementById('analytics-range');
    if (select) select.value = this.range;
    this.render();
    await this.load();
  },

  setRange(value) {
    this.range = this.RANGES[value] ? value : '7d';
    app.syncUrl('analytics', { replace: true });
    this.load();
  },

  async load() {
    this.loading = true;
    this.error = null;
    if (this.data && this.data.range !== this.range) this.data = null;
    this.render();
    const range = this.range;
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const data = await api.getAnalytics({ range, tz });
      if (range !== this.range) return; // a newer choice is loading
      this.data = data;
    } catch (err) {
      if (range !== this.range) return;
      this.error = err.message;
    } finally {
      if (range === this.range) this.loading = false;
    }
    if (app.currentView === 'analytics') this.render();
  },

  // --- Formatting --------------------------------------------------------------

  n(v) { return Number(v || 0).toLocaleString('en-GB'); },

  duration(seconds) {
    const s = Math.round(seconds || 0);
    if (s < 60) return { value: String(s), unit: 's' };
    const m = Math.floor(s / 60);
    if (m < 60) return { value: `${m}:${String(s % 60).padStart(2, '0')}`, unit: 'min' };
    return { value: (s / 3600).toFixed(1), unit: 'h' };
  },

  // Change against the period before, as words a screen reader can say.
  delta(now, prev, { lowerIsBetter = false } = {}) {
    if (!prev) return '';
    const pct = Math.round(((now - prev) / prev) * 100);
    if (!pct) return '<span class="an-delta">no change</span>';
    const better = lowerIsBetter ? pct < 0 : pct > 0;
    return `<span class="an-delta ${better ? 'is-up' : 'is-down'}"><i class="fa-solid fa-arrow-${pct > 0 ? 'up' : 'down'}" aria-hidden="true"></i>${Math.abs(pct)}%<span class="sr-only"> ${pct > 0 ? 'up' : 'down'} on the period before</span></span>`;
  },

  bucketLabel(key, unit) {
    const [y, m, d] = key.slice(0, 10).split('-').map(Number);
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
    if (unit === 'hour') return `${key.slice(11, 13)}:00`;
    return `${d} ${month}${y !== new Date().getFullYear() ? ` ${y}` : ''}`;
  },

  // --- Rendering ---------------------------------------------------------------

  root() { return document.getElementById('analytics-root'); },

  render() {
    const root = this.root();
    if (!root) return;
    const d = this.data;
    if (this.error && !d) return this.renderMessage('fa-triangle-exclamation', 'Analytics couldn’t load', esc(this.error), true);
    if (!d) {
      root.innerHTML = `<div class="ins-loading" role="status"><span class="sr-only">Loading analytics…</span>${'<div class="ins-skeleton"></div>'.repeat(2)}</div>`;
      return;
    }
    if (!d.tracking) {
      return this.renderMessage('fa-chart-line', 'Analytics is off',
        'SimHub isn’t sending page views anywhere. To count visits with <a href="https://umami.is" target="_blank" rel="noopener noreferrer">Umami</a>, the person who runs the server sets <code>SIMHUB_UMAMI_URL</code> and <code>SIMHUB_UMAMI_WEBSITE_ID</code>, plus API credentials so the figures can show here. See <code>.env.example</code>.');
    }
    if (!d.configured) {
      return this.renderMessage('fa-key', 'Page views are being counted',
        'SimHub is sending page views to Umami, but has no API credentials to read them back. Set <code>SIMHUB_UMAMI_API_KEY</code> (Umami Cloud) or <code>SIMHUB_UMAMI_USERNAME</code> and <code>SIMHUB_UMAMI_PASSWORD</code> (self-hosted) to see the figures here.');
    }

    const t = d.totals;
    const visit = this.duration(t.avgVisitSeconds);
    const desc = document.getElementById('analytics-desc');
    if (desc) desc.textContent = `${this.RANGES[d.range]}. Updated ${new Date(d.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;

    root.classList.toggle('is-loading', this.loading);
    root.innerHTML = `
      ${this.error ? `<p class="an-stale" role="status"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Couldn’t refresh: ${esc(this.error)} Showing the last figures.</p>` : ''}
      <div class="stats-strip an-figures" role="group" aria-label="Key figures">
        ${this.tile('Visitors', this.n(t.visitors), '', this.delta(t.visitors, t.prev.visitors))}
        ${this.tile('Visits', this.n(t.visits), '', this.delta(t.visits, t.prev.visits))}
        ${this.tile('Page views', this.n(t.pageviews), '', this.delta(t.pageviews, t.prev.pageviews))}
        ${this.tile('Left after one page', t.bounceRate, '%', this.delta(t.bounceRate, t.prev.bounceRate, { lowerIsBetter: true }))}
        ${this.tile('Average visit', visit.value, visit.unit, this.delta(t.avgVisitSeconds, t.prev.avgVisitSeconds))}
        ${this.tile('Here now', d.active == null ? '–' : this.n(d.active), '', '')}
      </div>
      <div class="ins-grid">
        ${this.chartHtml(d)}
        ${this.pagesHtml(d.pages)}
        ${this.listHtml('devices', 'Devices', 'What people use SimHub on.', d.devices, { device: true })}
        ${this.listHtml('browsers', 'Browsers', '', d.browsers)}
      </div>
      <p class="an-foot">
        Visitors are counted without cookies or accounts; nobody is identified, and browsers asking not to be tracked are skipped.
        Addresses are recorded as page types (“Scenario”, not which scenario).
        ${d.dashboardUrl ? `<a class="stat-link" href="${esc(d.dashboardUrl)}" target="_blank" rel="noopener noreferrer">Open in Umami <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : ''}
      </p>`;
  },

  renderMessage(icon, title, body, retry = false) {
    const root = this.root();
    root.classList.remove('is-loading');
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
        <h3>${title}</h3>
        <p>${body}</p>
        ${retry ? '<button type="button" class="btn btn-secondary" data-click="analytics.load">Try again</button>' : ''}
      </div>`;
  },

  tile(label, value, unit, delta) {
    return `
      <div class="stat-tile">
        <span class="stat-label">${label}${delta ? ` ${delta}` : ''}</span>
        <span class="stat-value">${value}${unit ? `<span class="stat-unit">${unit}</span>` : ''}</span>
      </div>`;
  },

  chartHtml(d) {
    const max = Math.max(1, ...d.series.map(p => p.views));
    const total = d.series.reduce((s, p) => s + p.views, 0);
    // About 8 labels, counted back from the latest so it is always named;
    // phones keep every other one.
    const last = d.series.length - 1;
    const every = Math.ceil(d.series.length / 8);
    const bars = d.series.map((p, i) => {
      const label = this.bucketLabel(p.key, d.unit);
      const words = `${label}: ${this.n(p.views)} page views, ${this.n(p.visitors)} visitors`;
      const step = (last - i) / every;
      const show = Number.isInteger(step);
      return `
        <li class="an-bar" title="${esc(words)}">
          <span class="an-bar-track"><span class="an-bar-fill" style="--v:${p.views ? Math.max(p.views / max, 0.03).toFixed(4) : 0}"></span></span>
          <span class="an-bar-label ${show && step % 2 ? 'is-minor' : ''}" aria-hidden="true">${show ? esc(label) : ''}</span>
          <span class="sr-only">${esc(words)}</span>
        </li>`;
    }).join('');
    return `
      <section class="panel ins-panel span-12" aria-labelledby="an-h-chart">
        <header class="ins-panel-head">
          <h2 class="ins-panel-title" id="an-h-chart"><i class="fa-solid fa-chart-column" aria-hidden="true"></i> Page views ${d.unit === 'hour' ? 'by hour' : 'by day'}</h2>
          <p class="ins-panel-sub">${this.n(total)} in total. Times are in ${esc(d.timeZone)}.</p>
        </header>
        <ol class="an-chart ${d.series.length > 40 ? 'is-dense' : ''}" aria-label="Page views ${d.unit === 'hour' ? 'by hour' : 'by day'}">${bars}</ol>
      </section>`;
  },

  pagesHtml(pages) {
    const max = Math.max(1, ...pages.map(p => p.count));
    const body = pages.length
      ? `<ol class="ins-rows">${pages.map((p, i) => insights.barRow(
        `${esc(this.pageName(p.name) || p.name)} <code class="an-path">${esc(p.name)}</code>`, p.count, max,
        { i, title: p.name })).join('')}</ol>`
      : '<p class="ins-empty-line">No page views in this period.</p>';
    return `
      <section class="panel ins-panel span-6" aria-labelledby="an-h-pages">
        <header class="ins-panel-head">
          <h2 class="ins-panel-title" id="an-h-pages">Most-used pages</h2>
          <p class="ins-panel-sub">Page views, by kind of page.</p>
        </header>
        ${body}
      </section>`;
  },

  // Umami's browser and device ids ("edge-chromium", "ios") as people say them.
  DISPLAY_NAMES: {
    chrome: 'Chrome', 'edge-chromium': 'Edge', edge: 'Edge (legacy)', firefox: 'Firefox', safari: 'Safari', ios: 'Safari on iPhone/iPad',
    'crios': 'Chrome on iPhone/iPad', fxios: 'Firefox on iPhone/iPad', 'chromium-webview': 'Android app', 'ios-webview': 'iPhone/iPad app',
    samsung: 'Samsung Internet', opera: 'Opera', ie: 'Internet Explorer'
  },

  displayName(name) {
    return this.DISPLAY_NAMES[name] || (name.charAt(0).toUpperCase() + name.slice(1));
  },

  listHtml(id, title, sub, rows, { device = false } = {}) {
    const icons = { desktop: 'fa-desktop', laptop: 'fa-laptop', tablet: 'fa-tablet-screen-button', mobile: 'fa-mobile-screen' };
    const max = Math.max(1, ...rows.map(r => r.count));
    const body = rows.length
      ? `<ol class="ins-rows">${rows.map((r, i) => insights.barRow(esc(this.displayName(r.name)), r.count, max, {
        i, tone: 'ink-soft', before: device ? `<i class="fa-solid ${icons[r.name] || 'fa-display'} an-row-icon" aria-hidden="true"></i>` : ''
      })).join('')}</ol>`
      : '<p class="ins-empty-line">Nothing recorded in this period.</p>';
    return `
      <section class="panel ins-panel span-3 an-list" aria-labelledby="an-h-${id}">
        <header class="ins-panel-head">
          <h2 class="ins-panel-title" id="an-h-${id}">${title}</h2>
          ${sub ? `<p class="ins-panel-sub">${sub}</p>` : ''}
        </header>
        ${body}
      </section>`;
  }
};
