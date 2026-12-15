// Unit tests for the session checklists (lib/checklists.js): the built-in
// wording, and how an Admin's edit is checked and tidied before it's saved.
// No server needed: part of `npm run test:unit`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { LIMITS, defaultChecklists, normaliseChecklists } = require('./lib/checklists');

const questions = (list) => list.groups.flatMap(g => g.items);

test('the defaults are the technician and educator checklists, as questions', () => {
  const { lists } = defaultChecklists();
  assert.deepEqual(lists.map(l => l.title), ['Technician', 'Educator']);
  assert.equal(questions(lists[0]).length, 11);
  assert.equal(questions(lists[1]).length, 10);
  for (const list of lists) {
    for (const q of questions(list)) assert.match(q.text, /\?$/, `"${q.text}" is a question`);
  }
});

test('the defaults carry no site-specific items', () => {
  const text = JSON.stringify(defaultChecklists());
  assert.doesNotMatch(text, /\bGHH\b|\bBHH\b|store room|tech room – defib/i);
});

test('the defaults pass their own checks unchanged', () => {
  const defaults = defaultChecklists();
  const { value, error } = normaliseChecklists(defaults);
  assert.equal(error, undefined);
  assert.deepEqual(value, defaults);
});

test('defaultChecklists returns a fresh copy each time', () => {
  const a = defaultChecklists();
  a.lists[0].title = 'Changed';
  assert.equal(defaultChecklists().lists[0].title, 'Technician');
});

test('text is tidied: control characters, runs of space and length', () => {
  const { value } = normaliseChecklists({ lists: [{ title: '  Tech\u0007  room ', groups: [{ heading: 'Start', items: [
    { text: 'Is it\n on?', details: ['  Cameras ', '', '   '] },
    { text: 'x'.repeat(LIMITS.text + 50), details: [] }
  ] }] }] });
  const list = value.lists[0];
  assert.equal(list.title, 'Tech room');
  assert.equal(list.groups[0].items[0].text, 'Is it on?');
  assert.deepEqual(list.groups[0].items[0].details, ['Cameras']);
  assert.equal(list.groups[0].items[1].text.length, LIMITS.text);
});

test('empty questions and empty sections are dropped, not refused', () => {
  const { value } = normaliseChecklists({ lists: [{ title: 'Tech', groups: [
    { heading: 'Start', items: [{ text: 'Ready?', details: [] }, { text: '  ', details: ['orphan'] }] },
    { heading: '', items: [{ text: '', details: [] }] }
  ] }] });
  assert.equal(value.lists[0].groups.length, 1);
  assert.equal(value.lists[0].groups[0].items.length, 1);
});

test('ids are kept when well formed and unique, made otherwise', () => {
  const { value } = normaliseChecklists({ lists: [{ id: 'technician', title: 'Tech', groups: [{ id: 'g-1', heading: 'Start', items: [
    { id: 'q-1', text: 'One?' },
    { id: 'q-1', text: 'Two?' },
    { id: '../evil', text: 'Three?' }
  ] }] }] });
  const ids = value.lists[0].groups[0].items.map(i => i.id);
  assert.equal(value.lists[0].id, 'technician');
  assert.equal(ids[0], 'q-1');
  assert.notEqual(ids[1], 'q-1');
  assert.match(ids[2], /^q-[0-9a-f]{8}$/);
  assert.equal(new Set(ids).size, 3);
});

test('what can’t be saved is refused with a reason', () => {
  const one = (list) => normaliseChecklists({ lists: [list] }).error;
  assert.match(normaliseChecklists(null).error, /must be a list/);
  assert.match(normaliseChecklists({ lists: [] }).error, /at least one checklist/);
  assert.match(one({ title: ' ', groups: [{ heading: 'A', items: [{ text: 'Q?' }] }] }), /needs a title/);
  assert.match(one({ title: 'T', groups: [{ heading: '', items: [{ text: 'Q?' }] }] }), /needs a heading/);
  assert.match(one({ title: 'T', groups: [{ heading: 'A', items: [] }] }), /at least one question/);
  const many = Array.from({ length: LIMITS.lists + 1 }, (_, i) => ({ title: `L${i}`, groups: [{ heading: 'A', items: [{ text: 'Q?' }] }] }));
  assert.match(normaliseChecklists({ lists: many }).error, /at most/);
  assert.match(one({ title: 'T', groups: [{ heading: 'A', items: [{ text: 'Q?', details: Array(LIMITS.details + 1).fill('d') }] }] }), /sub-points/);
});
