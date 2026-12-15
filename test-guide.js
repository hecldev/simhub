// Unit tests for the guide's content (public/js/guide-content.js): ids are
// unique and stable, every link inside an article goes somewhere real (another
// article, one of its sections, or an app page the router knows), and the
// guide's own lists (reading paths, common questions, page help) point at
// articles that exist. No server needed: part of `npm run test:unit`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { GUIDE_TOPICS } = require('./public/js/guide-content.js');

const articles = GUIDE_TOPICS.flatMap(t => t.articles.map(a => ({ ...a, topicId: t.id })));
const byId = new Map(articles.map(a => [a.id, a]));
const sectionIds = (a) => [...a.body.matchAll(/<h2\b[^>]*\bid="([^"]+)"/g)].map(m => m[1]);

// The app's router and the guide object, loaded without a browser.
function load(file, name) {
  const ctx = vm.createContext({ window: {}, document: {}, console, URLSearchParams, GUIDE_TOPICS });
  vm.runInContext(`${fs.readFileSync(file, 'utf8')}\n;this.${name} = ${name};`, ctx);
  return ctx[name];
}
const app = load('./public/js/app.js', 'app');
const guide = load('./public/js/guide.js', 'guide');

test('topic and article ids are unique and address-safe', () => {
  const topicIds = GUIDE_TOPICS.map(t => t.id);
  assert.equal(new Set(topicIds).size, topicIds.length);
  assert.equal(byId.size, articles.length, 'duplicate article id');
  for (const a of articles) assert.match(a.id, /^[a-z0-9-]+$/, a.id);
});

test('every article is complete', () => {
  for (const a of articles) {
    assert.ok(a.title && a.summary && a.body, `${a.id} needs a title, summary and body`);
    assert.ok(['all', 'edit', 'admin'].includes(a.audience), `${a.id} audience`);
    assert.ok(!/\.$/.test(a.title), `${a.id}: titles don't end with a full stop`);
    assert.equal(a.title[0], a.title[0].toUpperCase(), `${a.id}: sentence case`);
    const ids = sectionIds(a);
    assert.ok(ids.length >= 1, `${a.id} has at least one section`);
    assert.equal(new Set(ids).size, ids.length, `${a.id} has duplicate section ids`);
    for (const id of ids) assert.match(id, /^[a-z0-9-]+$/, `${a.id}#${id}`);
  }
});

test('related articles exist and are not the article itself', () => {
  for (const a of articles) {
    for (const r of a.related || []) {
      assert.ok(byId.has(r), `${a.id} relates to missing "${r}"`);
      assert.notEqual(r, a.id);
    }
  }
});

test('links inside articles go somewhere real', () => {
  for (const a of articles) {
    for (const [, href] of a.body.matchAll(/href="([^"]+)"/g)) {
      assert.ok(href.startsWith('#/'), `${a.id}: link "${href}" should be an app address`);
      const route = app.parseRoute(href);
      assert.notEqual(route.name, 'unknown', `${a.id}: no page at ${href}`);
      if (route.name === 'guide' && route.article) {
        const target = byId.get(route.article);
        assert.ok(target, `${a.id}: links to missing article ${route.article}`);
        if (route.section) assert.ok(sectionIds(target).includes(route.section), `${a.id}: ${href} names a missing section`);
      }
    }
  }
});

test('the router reads guide addresses', () => {
  assert.deepEqual({ ...app.parseRoute('#/guide') }, { name: 'guide', article: null, section: null, q: '' });
  assert.deepEqual({ ...app.parseRoute('#/guide?q=export%20lleap') }, { name: 'guide', article: null, section: null, q: 'export lleap' });
  assert.deepEqual({ ...app.parseRoute('#/guide/phases?section=add') }, { name: 'guide', article: 'phases', section: 'add', q: '' });
});

test('reading paths and common questions point at real articles and sections', () => {
  for (const [role, ids] of Object.entries(guide.PATHS)) {
    for (const id of ids) assert.ok(byId.has(id), `${role} path: missing ${id}`);
  }
  for (const [id, section] of guide.QUESTIONS) {
    assert.ok(byId.has(id), `question: missing ${id}`);
    assert.ok(sectionIds(byId.get(id)).includes(section), `question: ${id} has no section ${section}`);
  }
});

test('every main page has help, and each page has only one article', () => {
  const views = articles.flatMap(a => a.view || []);
  assert.equal(new Set(views).size, views.length, 'a page is claimed by two articles');
  for (const v of ['dashboard', 'programme', 'planner', 'reviews', 'insights', 'admin-users', 'recycle-bin', 'iris-import']) {
    assert.ok(views.includes(v), `no article explains the ${v} page`);
  }
});

test('data-for only names real audiences', () => {
  for (const a of articles) {
    for (const [, who] of a.body.matchAll(/data-for="([^"]+)"/g)) assert.ok(['edit', 'admin'].includes(who), `${a.id}: data-for="${who}"`);
  }
});
