// Unit tests for the Insights model (public/js/insights-model.js): the facts
// built per scenario and the summary the Insights page draws.
// No server needed: part of `npm run test:unit`.

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('./public/js/rules.js');
const model = require('./public/js/insights-model.js');

const TODAY = '2026-11-14'; // a Saturday

function scenario(overrides = {}) {
  return {
    id: 's1', code: 'A1', title: 'Sepsis', version: '1.0',
    lastReviewed: '2026-01-10', nextReviewDue: '2027-01-10',
    authors: 'Dr A Smith, B Jones and C Patel', clinicalReviewer: 'X', educationalReviewer: 'Y',
    createdAt: '2026-03-02T10:00:00Z',
    overview: { summary: 'S', targetLearners: 'FY1', modality: 'High-fidelity manikin', duration: 15, debriefDuration: 30, totalSessionTime: 55 },
    prebrief: { duration: 10 },
    progression: [{ phaseName: 'P1' }, { phaseName: 'P2' }],
    aspihMapping: [{ domain: rules.ASPIH_CRITERIA[0].domain, assessment: 'met' }, { domain: rules.ASPIH_CRITERIA[1].domain, status: false }],
    versionHistory: [{ version: '1.0', date: '2026-03-02' }, { version: '1.1', date: '12/10/2026' }],
    reviewLog: [
      { type: 'review', date: '2026-01-10', reviewer: 'Dr Q' },
      { type: 'rescheduled', date: '', recordedAt: '2026-11-11T09:00:00Z' },
      { type: 'review', date: 'not a date', reviewer: 'Dr Q' }
    ],
    ...overrides
  };
}

test('facts: compact record with readiness, ASPiH answers, sections and dated events', () => {
  const f = model.facts(scenario(), rules);
  assert.equal(f.state, 'ready');
  assert.deepEqual(f.missing, []);
  assert.equal(f.aspih.length, rules.ASPIH_CRITERIA.length);
  assert.equal(f.aspih[0], 'met');
  assert.equal(f.aspih[1], 'needs-work', 'older tick box read as needs work');
  assert.equal(f.aspih[2], 'not-reviewed');
  assert.equal(f.sections.length, rules.SECTIONS.length);
  assert.deepEqual(f.timing, { prebrief: 10, run: 15, debrief: 30, total: 55 });
  assert.equal(f.phases, 2);
  assert.deepEqual(f.authors, ['Dr A Smith', 'B Jones', 'C Patel']);
  const types = f.events.map(e => `${e.type}:${e.date}`).sort();
  // The review with an unreadable date falls back to when it was recorded (none here), so it's dropped.
  assert.deepEqual(types, ['rescheduled:2026-11-11', 'review:2026-01-10', 'version:2026-10-12', 'written:2026-03-02']);
  assert.ok(!('patientInfo' in f), 'no scenario content leaves the server');
});

test('facts: drafts and missing governance details are reported', () => {
  const f = model.facts(scenario({ review: { status: 'draft' }, authors: '', nextReviewDue: '' }), rules);
  assert.equal(f.state, 'draft');
  assert.ok(f.missing.length >= 2);
});

test('summary: counts, review horizon, timings and people', () => {
  const list = [
    model.facts(scenario(), rules),
    model.facts(scenario({ id: 's2', nextReviewDue: '2026-10-01', overview: { modality: 'high-fidelity MANIKIN', duration: 20, debriefDuration: 20, totalSessionTime: 130 } }), rules),
    model.facts(scenario({ id: 's3', nextReviewDue: '', authors: 'Dr A Smith', overview: { modality: '' } }), rules)
  ];
  const s = model.summarise(list, { today: TODAY, rules });
  assert.equal(s.total, 3);
  assert.equal(s.reviews.buckets.overdue, 1);
  assert.equal(s.reviews.buckets.undated, 1);
  assert.equal(s.reviews.onTrack, 1);
  assert.equal(s.reviews.horizon.length, 12);
  assert.equal(s.reviews.horizon[0].month, '2026-11');
  assert.equal(s.reviews.horizon.find(h => h.month === '2027-01').count, 1);
  assert.equal(s.modality[0].count, 2, 'modality is counted case-insensitively');
  assert.equal(s.modality.find(m => m.label === 'Not stated').count, 1);
  assert.deepEqual(s.timing.bands.map(b => b.count), [0, 1, 0, 0, 1]);
  assert.equal(s.timing.sessionMinutes, 185);
  assert.equal(s.people.authors[0].label, 'Dr A Smith');
  assert.equal(s.people.authors[0].count, 3);
  assert.equal(s.aspih[0].counts.met, 3);
  assert.equal(s.aspihOverall.possible, 3 * rules.ASPIH_CRITERIA.length);
});

test('summary: activity is 52 Monday weeks ending this week, older work left out', () => {
  const s = model.summarise([model.facts(scenario({ createdAt: '2025-01-01T00:00:00Z' }), rules)], { today: TODAY, rules });
  const w = s.activity.weeks;
  assert.equal(w.length, model.WEEKS);
  assert.equal(w[w.length - 1].start, '2026-11-09', 'this week starts on Monday');
  assert.equal(model.weekStart('2026-11-09'), '2026-11-09');
  assert.equal(s.activity.totals.written, 0, 'written before the window');
  assert.equal(s.activity.totals.version, 1);
  assert.equal(s.activity.totals.rescheduled, 1);
  assert.equal(w[w.length - 1].rescheduled, 1);
  assert.equal(s.activity.peak.total, 1);
});

test('summary: an empty library is all zeros, not errors', () => {
  const s = model.summarise([], { today: TODAY, rules });
  assert.equal(s.total, 0);
  assert.equal(s.readyPct, 0);
  assert.equal(s.timing.total, null);
  assert.equal(s.activity.peak, null);
});
