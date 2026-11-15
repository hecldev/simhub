// The guide: step-by-step help with SimHub's main features, inside the app.
//
//   #/guide                      home: search, a suggested path for your
//                                role, every topic, common questions
//   #/guide?q=…                  search results
//   #/guide/<article>            an article
//   #/guide/<article>?section=…  an article, scrolled to one section
//
// Articles come from guide-content.js. The "?" button in the top bar opens
// the article for the page you're on, and the guide offers a way back.
//
// Search runs in the browser over titles, summaries, keywords, section
// headings and text. Every query word must match (prefix match), so typing
// more narrows the results; titles and headings count most.

const guide = {
  articleId: null,     // null = the guide's home page
  section: null,       // section to scroll to once an article renders
  q: '',               // search query on the home page
  returnTo: null,      // { hash, label } of the page "?" was pressed on
  moveFocus: false,    // focus the heading after this render (in-guide moves)
  observer: null,
  _index: null,

  AUDIENCE: {
    edit: { label: 'Editors and Admins', badge: 'badge-editor', icon: 'fa-pen' },
    admin: { label: 'Admins', badge: 'badge-admin', icon: 'fa-user-shield' }
  },

  // Which article explains each page, for the "?" button.
  articleForView(view) {
    if (view === 'scenario-detail') {
      return { files: 'files', manikin: 'lleap-export' }[components.detailView] || 'read-scenario';
    }
    if (view === 'scenario-form' || view === 'scenario-form-new') {
      return document.getElementById('form-scenario-id')?.value ? 'editor-basics' : 'new-scenario';
    }
    for (const a of this.articles()) if ((a.view || []).includes(view)) return a.id;
    return null;
  },

  // --- Content --------------------------------------------------------------

  topics() { return typeof GUIDE_TOPICS === 'undefined' ? [] : GUIDE_TOPICS; },

  articles() {
    if (!this._articles) this._articles = this.topics().flatMap(t => t.articles.map(a => Object.assign(a, { topic: t })));
    return this._articles;
  },

  article(id) { return this.articles().find(a => a.id === id) || null; },

  role() { return api.user?.role || 'Read-Only'; },

  allowed(audience) {
    if (!audience || audience === 'all') return true;
    const role = this.role();
    if (audience === 'admin') return role === 'Admin';
    return role === 'Admin' || role === 'Editor';
  },

  audienceBadge(audience, extra = '') {
    const a = this.AUDIENCE[audience];
    if (!a) return '';
    return `<span class="badge ${a.badge} guide-audience${extra}" title="For ${a.label.toLowerCase()}"><span class="sr-only">For </span>${a.label}</span>`;
  },

  // Parse an article body once into a fragment, its sections and plain text.
  parsed(article) {
    if (article._parsed) return article._parsed;
    const tpl = document.createElement('template');
    tpl.innerHTML = article.body;
    // Blocks end in a space, so text from a term and its definition (or two
    // list items) never runs together.
    tpl.content.querySelectorAll('p, li, dt, dd, td, th, h2, h3').forEach(el => el.append(' '));
    const sections = [];
    let current = { id: null, title: '', text: '' };
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.ELEMENT_NODE && child.tagName === 'H2') {
          current = { id: child.id, title: child.textContent.trim(), text: '', audience: child.dataset.for || null };
          sections.push(current);
        } else if (child.nodeType === Node.ELEMENT_NODE && /^(DIV|SECTION)$/.test(child.tagName) && child.querySelector('h2')) {
          walk(child);
        } else {
          current.text += ' ' + child.textContent;
        }
      }
    };
    const intro = current;
    walk(tpl.content);
    const clean = (s) => s.replace(/\s+/g, ' ').trim();
    intro.text = clean(intro.text);
    sections.forEach(s => { s.text = clean(s.text); });
    const words = clean(tpl.content.textContent).split(' ').length;
    article._parsed = { intro: intro.text, sections, minutes: Math.max(1, Math.round(words / 200)) };
    return article._parsed;
  },

  // --- Search ---------------------------------------------------------------

  norm(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'");
  },

  index() {
    if (this._index) return this._index;
    this._index = this.articles().map(a => {
      const p = this.parsed(a);
      return {
        a,
        title: this.norm(a.title),
        summary: this.norm(a.summary),
        keywords: this.norm(a.keywords),
        topic: this.norm(a.topic.title),
        parts: [
          { id: null, title: '', head: '', text: this.norm(p.intro), raw: p.intro },
          ...p.sections.map(s => ({ id: s.id, title: s.title, head: this.norm(s.title), text: this.norm(s.text), raw: s.text }))
        ]
      };
    });
    return this._index;
  },

  terms(q) {
    return [...new Set(this.norm(q).split(/[^a-z0-9'₂]+/).filter(t => t.length > 1 || /\d/.test(t)))];
  },

  // A word matches where a word starts with it ("rev" finds "review").
  hits(hay, term) {
    if (!hay) return 0;
    const re = new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
    return (hay.match(re) || []).length;
  },

  search(q) {
    const terms = this.terms(q);
    if (!terms.length) return [];
    const results = [];
    for (const doc of this.index()) {
      let score = 0;
      let everyTerm = true;
      for (const t of terms) {
        const s = this.hits(doc.title, t) * 12 + this.hits(doc.keywords, t) * 6 + this.hits(doc.summary, t) * 5
          + this.hits(doc.topic, t) * 2
          + doc.parts.reduce((n, p) => n + this.hits(p.head, t) * 6 + Math.min(this.hits(p.text, t), 4), 0);
        if (!s) { everyTerm = false; break; }
        score += s;
      }
      if (!everyTerm) continue;
      // The section that matches best, to link straight to it.
      let best = null, bestScore = 0;
      for (const p of doc.parts) {
        const s = terms.reduce((n, t) => n + this.hits(p.head, t) * 4 + Math.min(this.hits(p.text, t), 3), 0);
        if (s > bestScore) { best = p; bestScore = s; }
      }
      if (this.allowed(doc.a.audience)) score += 1;
      results.push({ a: doc.a, score, part: best, terms });
    }
    return results.sort((x, y) => y.score - x.score || x.a.title.localeCompare(y.a.title));
  },

  // Escape, then mark every query word where a word starts with it.
  highlight(text, terms) {
    let html = esc(text);
    if (!terms.length) return html;
    const alt = terms.map(t => esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return html.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(${alt})`, 'giu'), '$1<mark>$2</mark>');
  },

  snippet(text, terms, size = 170) {
    const hay = this.norm(text);
    let at = -1;
    for (const t of terms) {
      const i = hay.search(new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      if (i !== -1 && (at === -1 || i < at)) at = i;
    }
    if (at === -1) return text.length > size ? text.slice(0, size).replace(/\s+\S*$/, '') + '…' : text;
    let start = Math.max(0, at - 50);
    if (start > 0) start = text.indexOf(' ', start) + 1;
    let out = text.slice(start, start + size);
    if (start + size < text.length) out = out.replace(/\s+\S*$/, '') + '…';
    return (start > 0 ? '…' : '') + out;
  },

  // --- Entry points ---------------------------------------------------------

  // The "?" button: the article for this page, with a way back to it.
  openHelp() {
    if (app.currentView === 'guide') {
      if (this.articleId) location.hash = '#/guide';
      else document.getElementById('guide-search')?.focus();
      return;
    }
    this.rememberReturn();
    const id = this.articleForView(app.currentView);
    location.hash = id ? `#/guide/${id}` : '#/guide';
  },

  // The user menu's "Guide": the home page.
  openHome() {
    app.closeUserMenu();
    if (app.currentView !== 'guide') this.rememberReturn();
    location.hash = '#/guide';
  },

  // From the version at the foot of the menu under the user's name.
  openAbout() {
    app.closeUserMenu();
    if (app.currentView !== 'guide') this.rememberReturn();
    location.hash = '#/guide/about';
  },

  // Fill an article's [data-build-info] placeholder with the running
  // version. Every value is set as text, never as HTML.
  async fillBuildInfo(el) {
    el.textContent = 'Checking the version…';
    const info = app.buildInfo || await app.loadBuildInfo();
    if (!el.isConnected) return;
    if (!info) { el.textContent = 'The version couldn’t be checked just now. Reload the page to try again.'; return; }
    const dl = document.createElement('dl');
    dl.className = 'g-glossary';
    const row = (term, value, href) => {
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      if (href) {
        const a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = value;
        dd.append(a);
      } else dd.textContent = value;
      dl.append(dt, dd);
    };
    row('Version', `v${info.display}`);
    row('Build', info.release ? 'Release' : 'Development build, made between releases');
    if (info.commit) row('Commit', info.commit.slice(0, 7), info.commitUrl);
    if (info.builtAt) row('Built', new Date(info.builtAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }));
    if (info.releaseUrl) row('Release notes', `SimHub v${info.version} on GitHub`, info.releaseUrl);
    if (info.changelogUrl) row('Every change', 'The change log', info.changelogUrl);
    el.replaceChildren(dl);
  },

  rememberReturn() {
    const label = document.title.replace(/\s*·\s*SimHub$/, '').trim();
    this.returnTo = label && !/^SimHub/.test(label) ? { hash: location.hash || '#/', label } : null;
  },

  // From the router. Moves within the guide focus the new heading.
  show({ article = null, section = null, q = '' } = {}) {
    const wasGuide = app.currentView === 'guide';
    this.moveFocus = wasGuide && (article !== this.articleId || !!section);
    this.articleId = article;
    this.section = section;
    this.q = article ? '' : q;
    app.navigate('guide');
  },

  route() {
    if (this.articleId) {
      return `#/guide/${encodeURIComponent(this.articleId)}${this.section ? `?section=${encodeURIComponent(this.section)}` : ''}`;
    }
    return this.q ? `#/guide?q=${encodeURIComponent(this.q)}` : '#/guide';
  },

  pageTitle() {
    const a = this.articleId && this.article(this.articleId);
    return a ? `${a.title} · Guide` : 'Guide';
  },

  // Called by app.navigate('guide').
  open() {
    const root = document.getElementById('guide-root');
    if (!root) return;
    this.bind(root);
    this.observer?.disconnect();
    if (this.articleId && this.article(this.articleId)) this.renderArticle(root);
    else this.renderHome(root);
  },

  // Called by app.navigate when moving to another page.
  leave() {
    this.observer?.disconnect();
    this.observer = null;
    this.returnTo = null;
  },

  // --- Shared pieces --------------------------------------------------------

  returnLink() {
    if (!this.returnTo) return '';
    return `<a class="btn btn-ghost guide-return" href="${esc(this.returnTo.hash)}" data-guide-return>
      <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back to ${esc(this.returnTo.label)}</a>`;
  },

  articleLink(a, { cls = '', inner = null } = {}) {
    return `<a class="${cls}" href="#/guide/${esc(a.id)}">${inner ?? esc(a.title)}</a>`;
  },

  // --- Home -----------------------------------------------------------------

  // Short reading paths, by what someone in each role does first.
  PATHS: {
    'Read-Only': ['find-your-way', 'search', 'read-scenario', 'pdf'],
    Editor: ['editor-basics', 'phases', 'governance', 'mark-ready', 'record-review'],
    Admin: ['users', 'programmes-manage', 'organiser', 'new-scenario', 'backup']
  },

  QUESTIONS: [
    ['troubleshooting', 'cant-edit', 'Why can’t I edit this scenario?'],
    ['mark-ready', 'mark-ready', 'How do I make a scenario visible to everyone?'],
    ['lleap-export', 'export-one', 'How do I get a scenario onto the manikin?'],
    ['record-review', 'record', 'How do I record that a scenario was reviewed?'],
    ['organiser', 'copy-vs-duplicate', 'What’s the difference between copy and duplicate?'],
    ['troubleshooting', 'deleted', 'I deleted something by mistake'],
    ['outcomes-patient', 'allergies', 'How do I record that a patient has no allergies?'],
    ['sign-in', 'two-step', 'How do I turn on two-step sign-in?']
  ],

  renderHome(root) {
    const role = this.role();
    const roleBadge = { Admin: 'badge-admin', Editor: 'badge-editor' }[role] || 'badge-readonly';
    const path = (this.PATHS[role] || this.PATHS['Read-Only']).map(id => this.article(id)).filter(Boolean);
    const count = this.articles().length;

    const topicCard = (t) => `
      <section class="panel guide-topic" aria-labelledby="guide-topic-${esc(t.id)}">
        <div class="guide-topic-head">
          <span class="guide-topic-icon" aria-hidden="true"><i class="fa-solid ${esc(t.icon)}"></i></span>
          <div>
            <h2 class="guide-topic-title" id="guide-topic-${esc(t.id)}">${esc(t.title)}</h2>
            <p class="guide-topic-desc">${esc(t.desc)}</p>
          </div>
        </div>
        <ul class="guide-topic-list">
          ${t.articles.map(a => `<li>${this.articleLink(a, {
            cls: 'guide-topic-link',
            inner: `<span class="guide-topic-link-title">${esc(a.title)}</span>${a.audience !== 'all' && a.audience !== t.audience ? this.audienceBadge(a.audience, ' badge-sm') : ''}<i class="fa-solid fa-chevron-right" aria-hidden="true"></i>`
          })}</li>`).join('')}
        </ul>
        ${t.audience ? `<p class="guide-topic-foot">${this.audienceBadge(t.audience)}</p>` : ''}
      </section>`;

    root.innerHTML = `
      <div class="guide-home">
        ${this.returnLink()}
        <header class="guide-hero">
          <h1 class="page-title" tabindex="-1">Guide</h1>
          <p class="page-desc">Step-by-step help with finding, writing, reviewing and exporting scenarios. ${count} articles.</p>
          <form class="guide-search-form" role="search" data-guide-search-form>
            <div class="search-box search-hero">
              <i class="fa-solid fa-magnifying-glass search-icon" aria-hidden="true"></i>
              <label for="guide-search" class="sr-only">Search the guide</label>
              <input type="search" id="guide-search" placeholder="Search the guide, e.g. “export to LLEAP”" autocomplete="off" value="${esc(this.q)}" aria-describedby="guide-search-status">
              <button type="button" class="search-clear" aria-label="Clear search" ${this.q ? '' : 'hidden'} data-guide-clear><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
            </div>
          </form>
          <p class="guide-search-status" id="guide-search-status" role="status" aria-live="polite"></p>
        </header>

        <div id="guide-results" class="guide-results" hidden></div>

        <div id="guide-browse" class="guide-browse">
          <section class="panel guide-path" aria-labelledby="guide-path-title">
            <div class="guide-path-head">
              <div>
                <h2 class="guide-section-title" id="guide-path-title">Start here</h2>
                <p class="guide-path-desc">You’re signed in as <span class="badge ${roleBadge}">${esc(role)}</span>. A good order to read in:</p>
              </div>
              <button type="button" class="btn btn-secondary" data-click="app.replayTour">
                <i class="fa-solid fa-compass" aria-hidden="true"></i> Take the one-minute tour
              </button>
            </div>
            <ol class="guide-path-list">
              ${path.map((a, i) => `<li>${this.articleLink(a, {
                cls: 'guide-path-step',
                inner: `<span class="guide-path-num" aria-hidden="true">${i + 1}</span>
                  <span class="guide-path-text"><span class="guide-path-title">${esc(a.title)}</span>
                  <span class="guide-path-meta">${esc(a.topic.title)} · ${this.parsed(a).minutes} min read</span></span>`
              })}</li>`).join('')}
            </ol>
          </section>

          <h2 class="guide-section-title guide-browse-title">Browse by topic</h2>
          <div class="guide-topics">${this.topics().map(topicCard).join('')}</div>

          <section class="panel guide-questions" aria-labelledby="guide-questions-title">
            <h2 class="guide-section-title" id="guide-questions-title">Common questions</h2>
            <ul class="guide-question-list">
              ${this.QUESTIONS.filter(([id]) => this.article(id)).map(([id, sec, text]) => `
                <li><a class="guide-question" href="#/guide/${esc(id)}?section=${esc(sec)}">
                  <i class="fa-regular fa-circle-question" aria-hidden="true"></i><span>${esc(text)}</span>
                  <i class="fa-solid fa-chevron-right guide-question-go" aria-hidden="true"></i></a></li>`).join('')}
            </ul>
          </section>
        </div>
      </div>`;

    this.renderResults();
    if (this.moveFocus) {
      root.querySelector('h1')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    this.moveFocus = false;
  },

  renderResults() {
    const box = document.getElementById('guide-results');
    const browse = document.getElementById('guide-browse');
    const status = document.getElementById('guide-search-status');
    if (!box || !browse) return;
    const q = this.q.trim();
    if (!q) {
      box.hidden = true;
      box.innerHTML = '';
      browse.hidden = false;
      if (status) status.textContent = '';
      return;
    }
    const results = this.search(q);
    browse.hidden = true;
    box.hidden = false;
    if (status) status.textContent = results.length ? `${results.length} ${results.length === 1 ? 'article' : 'articles'} found` : 'No articles found';

    if (!results.length) {
      box.innerHTML = `
        <div class="panel empty-state guide-empty">
          <span class="empty-icon" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></span>
          <h2>Nothing matches “${esc(q)}”</h2>
          <p>Try fewer or different words, such as “review”, “phase” or “export”.</p>
          <button type="button" class="btn btn-secondary" data-guide-clear>Show every topic</button>
        </div>`;
      return;
    }
    box.innerHTML = `
      <ol class="panel guide-result-list">
        ${results.map(({ a, part, terms }) => {
          const href = `#/guide/${esc(a.id)}${part?.id ? `?section=${esc(part.id)}` : ''}`;
          const text = part?.raw || a.summary;
          return `<li><a class="guide-result" href="${href}">
            <span class="guide-result-title">${this.highlight(a.title, terms)}</span>
            <span class="guide-result-path"><span>${esc(a.topic.title)}${part?.title ? ` › ${this.highlight(part.title, terms)}` : ''}</span>
              ${a.audience !== 'all' ? this.audienceBadge(a.audience, ' badge-sm') : ''}</span>
            <span class="guide-result-snippet">${this.highlight(this.snippet(text, terms), terms)}</span>
          </a></li>`;
        }).join('')}
      </ol>`;
  },

  setQuery(value) {
    this.q = value;
    const clear = document.querySelector('[data-guide-clear].search-clear');
    if (clear) clear.hidden = !value;
    this.renderResults();
    app.syncUrl('guide', { replace: true });
  },

  // --- Article --------------------------------------------------------------

  renderArticle(root) {
    const a = this.article(this.articleId);
    const list = this.articles();
    const i = list.indexOf(a);
    const prev = list[i - 1], next = list[i + 1];
    const p = this.parsed(a);
    const allowed = this.allowed(a.audience);
    const related = (a.related || []).map(id => this.article(id)).filter(Boolean);

    const tocLinks = p.sections.map(s => `
      <li><a href="#/guide/${esc(a.id)}?section=${esc(s.id)}" data-guide-section="${esc(s.id)}">${esc(s.title)}</a></li>`).join('');

    const nav = this.topics().map(t => `
      <li class="guide-nav-group">
        <span class="guide-nav-topic"><i class="fa-solid ${esc(t.icon)}" aria-hidden="true"></i> ${esc(t.title)}</span>
        <ul>
          ${t.articles.map(x => `<li><a class="guide-nav-link" href="#/guide/${esc(x.id)}" ${x.id === a.id ? 'aria-current="page"' : ''}>${esc(x.title)}</a></li>`).join('')}
        </ul>
      </li>`).join('');

    const pager = (x, dir) => x ? `
      <a class="guide-pager guide-pager-${dir}" href="#/guide/${esc(x.id)}">
        <span class="guide-pager-dir">${dir === 'prev' ? '<i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Previous' : 'Next <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'}</span>
        <span class="guide-pager-title">${esc(x.title)}</span>
      </a>` : '<span></span>';

    root.innerHTML = `
      <div class="guide-layout">
        <div class="guide-sidebar">
          <button type="button" class="btn btn-secondary guide-nav-toggle" aria-expanded="false" aria-controls="guide-nav" data-guide-nav-toggle>
            <i class="fa-solid fa-bars" aria-hidden="true"></i> All topics
          </button>
          <nav class="guide-nav" id="guide-nav" aria-label="Guide topics">
            <a class="guide-nav-home" href="#/guide"><i class="fa-solid fa-house" aria-hidden="true"></i> Guide home</a>
            <form class="guide-nav-search" role="search" data-guide-nav-search>
              <div class="search-box">
                <i class="fa-solid fa-magnifying-glass search-icon" aria-hidden="true"></i>
                <label for="guide-nav-q" class="sr-only">Search the guide</label>
                <input type="search" id="guide-nav-q" placeholder="Search the guide" autocomplete="off">
              </div>
            </form>
            <ul class="guide-nav-tree">${nav}</ul>
          </nav>
        </div>

        <article class="panel guide-article" aria-labelledby="guide-article-title">
          ${this.returnLink()}
          <nav class="guide-crumbs" aria-label="Breadcrumb">
            <ol><li><a href="#/guide">Guide</a></li><li aria-current="location">${esc(a.topic.title)}</li></ol>
          </nav>
          <h1 class="guide-article-title" id="guide-article-title" tabindex="-1">${esc(a.title)}</h1>
          <p class="guide-lede">${esc(a.summary)}</p>
          <p class="guide-meta">
            ${this.audienceBadge(a.audience)}
            <span><i class="fa-regular fa-clock" aria-hidden="true"></i> ${p.minutes} min read</span>
          </p>
          ${!allowed ? `
            <div class="g-callout note guide-role-note">
              <i class="fa-solid fa-lock" aria-hidden="true"></i>
              <p>This is something ${a.audience === 'admin' ? 'Admins' : 'Editors and Admins'} do. As ${/^[AEIOU]/.test(this.role()) ? 'an' : 'a'} ${esc(this.role())} user you can read how it works; ask an Admin if you need it done.</p>
            </div>` : ''}
          ${p.sections.length > 2 ? `
            <details class="guide-toc-inline">
              <summary>On this page <span class="muted">· ${p.sections.length} sections</span></summary>
              <ul>${tocLinks}</ul>
            </details>` : ''}
          <div class="guide-body" id="guide-body"></div>
          <footer class="guide-article-foot">
            ${related.length ? `
              <section class="guide-related" aria-labelledby="guide-related-title">
                <h2 class="guide-related-title" id="guide-related-title">Related</h2>
                <ul>${related.map(r => `<li>${this.articleLink(r, {
                  cls: 'guide-related-link',
                  inner: `<span>${esc(r.title)}</span><span class="guide-related-sum">${esc(r.summary)}</span>`
                })}</li>`).join('')}</ul>
              </section>` : ''}
            <nav class="guide-pagers" aria-label="Previous and next articles">${pager(prev, 'prev')}${pager(next, 'next')}</nav>
          </footer>
        </article>

        ${p.sections.length > 1 ? `
          <aside class="guide-toc">
            <nav aria-label="On this page">
              <span class="overline">On this page</span>
              <ul>${tocLinks}</ul>
            </nav>
          </aside>` : ''}
      </div>`;

    this.fillBody(document.getElementById('guide-body'), a);
    this.watchSections(root);

    // Land on the requested section, else the top. Focus follows moves made
    // inside the guide, so keyboard and screen reader users start reading.
    const target = this.section && document.getElementById(`g-${this.section}`);
    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ block: 'start' });
        if (this.moveFocus) target.focus({ preventScroll: true });
        this.moveFocus = false;
      });
    } else {
      window.scrollTo(0, 0);
      if (this.moveFocus) document.getElementById('guide-article-title')?.focus({ preventScroll: true });
      this.moveFocus = false;
    }
  },

  // Place the authored body and finish its conventions.
  fillBody(body, article) {
    const tpl = document.createElement('template');
    tpl.innerHTML = article.body;
    const frag = tpl.content;

    // Section headings: a prefixed id (never clashes with the app's own ids),
    // focusable for section links, a role tag, and a copy-link button.
    frag.querySelectorAll('h2[id]').forEach(h => {
      const id = h.id;
      h.id = `g-${id}`;
      h.tabIndex = -1;
      h.classList.add('guide-h2');
      const text = h.textContent;
      h.textContent = '';
      const span = document.createElement('span');
      span.textContent = text;
      h.append(span);
      if (h.dataset.for) h.insertAdjacentHTML('beforeend', this.audienceBadge(h.dataset.for, ' badge-sm'));
      h.insertAdjacentHTML('beforeend', `<button type="button" class="guide-anchor" data-guide-copy="${esc(id)}" aria-label="Copy link to “${esc(text)}”" title="Copy link to this section"><i class="fa-solid fa-link" aria-hidden="true"></i></button>`);
    });

    // "Take me there" links: a pill with an arrow, only for those who can use them.
    frag.querySelectorAll('a.g-goto').forEach(link => {
      if (link.dataset.for && !this.allowed(link.dataset.for)) { link.remove(); return; }
      link.classList.add('btn', 'btn-secondary');
      link.insertAdjacentHTML('beforeend', ' <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>');
    });

    const icons = { tip: 'fa-lightbulb', note: 'fa-circle-info', caution: 'fa-triangle-exclamation' };
    frag.querySelectorAll('.g-callout').forEach(box => {
      const kind = Object.keys(icons).find(k => box.classList.contains(k)) || 'note';
      const label = { tip: 'Tip', note: 'Note', caution: 'Caution' }[kind];
      box.insertAdjacentHTML('afterbegin', `<i class="fa-solid ${icons[kind]}" aria-hidden="true"></i><span class="sr-only">${label}: </span>`);
    });

    frag.querySelectorAll('.table-scroll').forEach(wrap => {
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', wrap.previousElementSibling?.textContent.trim() || 'Table');
    });

    body.replaceChildren(frag);
    body.querySelectorAll('[data-build-info]').forEach(el => this.fillBuildInfo(el));
  },

  // Highlight the section being read in both contents lists.
  watchSections(root) {
    const heads = [...root.querySelectorAll('.guide-body h2.guide-h2')];
    const links = [...root.querySelectorAll('[data-guide-section]')];
    if (!heads.length || !links.length || !('IntersectionObserver' in window)) return;
    const mark = (id) => links.forEach(l => {
      const on = l.dataset.guideSection === id;
      l.classList.toggle('active', on);
      if (on) l.setAttribute('aria-current', 'location');
      else l.removeAttribute('aria-current');
    });
    const visible = new Set();
    this.observer = new IntersectionObserver(entries => {
      entries.forEach(e => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
      const first = heads.find(h => visible.has(h));
      if (first) mark(first.id.slice(2));
      else {
        // Between headings: the last one above the reading line.
        const above = heads.filter(h => h.getBoundingClientRect().top < window.innerHeight * 0.3);
        mark(above.length ? above[above.length - 1].id.slice(2) : null);
      }
    }, { rootMargin: `-${64 + 16}px 0px -60% 0px` });
    heads.forEach(h => this.observer.observe(h));
  },

  goToSection(id) {
    const target = document.getElementById(`g-${id}`);
    if (!target) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    target.focus({ preventScroll: true });
    this.section = id;
    app.syncUrl('guide', { replace: true });
    const inline = document.querySelector('.guide-toc-inline');
    if (inline) inline.open = false;
  },

  async copyLink(id) {
    const url = `${location.origin}${location.pathname}#/guide/${encodeURIComponent(this.articleId)}?section=${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(url);
      app.showToast('Link to this section copied.', 'success');
    } catch {
      app.showToast('Couldn’t copy the link. Copy it from the address bar instead.', 'error', 5000);
      this.goToSection(id);
    }
  },

  // --- Events (bound once on the guide's root) ------------------------------

  bind(root) {
    if (root.dataset.bound) return;
    root.dataset.bound = '1';

    root.addEventListener('click', (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;

      const section = el.closest('[data-guide-section]');
      if (section && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        this.goToSection(section.dataset.guideSection);
        return;
      }
      const copy = el.closest('[data-guide-copy]');
      if (copy) { this.copyLink(copy.dataset.guideCopy); return; }

      if (el.closest('[data-guide-clear]')) {
        const input = document.getElementById('guide-search');
        if (input) { input.value = ''; input.focus(); }
        this.setQuery('');
        return;
      }
      const toggle = el.closest('[data-guide-nav-toggle]');
      if (toggle) {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open));
        document.getElementById('guide-nav')?.classList.toggle('open', open);
        return;
      }
      const back = el.closest('[data-guide-return]');
      if (back) this.returnTo = null;
    });

    root.addEventListener('input', (e) => {
      if (e.target.id === 'guide-search') this.setQuery(e.target.value);
    });

    root.addEventListener('submit', (e) => {
      e.preventDefault();
      if (e.target.matches('[data-guide-nav-search]')) {
        const q = document.getElementById('guide-nav-q')?.value.trim();
        location.hash = q ? `#/guide?q=${encodeURIComponent(q)}` : '#/guide';
      } else if (e.target.matches('[data-guide-search-form]')) {
        root.querySelector('.guide-result')?.click();
      }
    });

    // ↓ from the search moves into the results; ↑/↓ move between them.
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const results = [...root.querySelectorAll('.guide-result')];
      if (!results.length) return;
      if (e.target.id === 'guide-search' && e.key === 'ArrowDown') {
        e.preventDefault();
        results[0].focus();
        return;
      }
      const at = results.indexOf(e.target);
      if (at === -1) return;
      e.preventDefault();
      if (e.key === 'ArrowDown') results[Math.min(at + 1, results.length - 1)].focus();
      else if (at === 0) document.getElementById('guide-search')?.focus();
      else results[at - 1].focus();
    });
  }
};
