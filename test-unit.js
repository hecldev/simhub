// Unit tests for the shared scenario rules (public/js/rules.js): dates and
// review status, timings, allergy wording, readiness and library search.
// No server needed: `npm run test:unit`.

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('./public/js/rules.js');
const { validateScenario } = require('./scenario-schema.js');

const TODAY = '2026-10-10';

test('dates: ISO and day-first read to the same date-only value', () => {
  for (const input of ['2026-10-09', '09/10/2026', '9/10/2026', '09-10-2026', '09.10.2026', ' 2026-10-09 ']) {
    const r = rules.readDate(input);
    assert.equal(r.state, 'ok', input);
    assert.equal(r.iso, '2026-10-09', input);
  }
});

test('dates: impossible or malformed values are invalid, blank is blank', () => {
  for (const input of ['31/02/2026', '2026-13-01', '00/10/2026', 'next spring', '10/2026', '2026/10/09']) {
    assert.equal(rules.readDate(input).state, 'invalid', input);
  }
  for (const input of ['', '   ', null, undefined]) assert.equal(rules.readDate(input).state, 'blank');
});

test('dates: normalising stores ISO and never drops an unreadable value', () => {
  assert.equal(rules.normaliseDate('27/05/2026'), '2026-05-27');
  assert.equal(rules.normaliseDate('soon'), 'soon');
  assert.equal(rules.normaliseDate(''), '');
  const s = rules.normaliseScenarioDates({ lastReviewed: '01/01/2026', nextReviewDue: '2027-01-01' });
  assert.deepEqual([s.lastReviewed, s.nextReviewDue], ['2026-01-01', '2027-01-01']);
});

test('dates: display is "27 May 2026" with no time-zone shift', () => {
  const tz = process.env.TZ;
  for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
    process.env.TZ = zone;
    assert.equal(rules.formatDate('2026-05-27'), '27 May 2026', zone);
    assert.equal(rules.formatDate('01/01/2026'), '1 Jan 2026', zone);
  }
  process.env.TZ = tz;
  assert.equal(rules.formatDate('', 'Not entered'), 'Not entered');
  assert.equal(rules.formatDate('soon'), 'soon');
});

test('review status: overdue, due soon, current, missing and invalid are distinct', () => {
  assert.equal(rules.reviewStatus('2026-10-09', TODAY).state, 'overdue');
  assert.equal(rules.reviewStatus('2026-10-10', TODAY).state, 'soon');
  assert.equal(rules.reviewStatus('2027-01-08', TODAY).state, 'soon'); // 90 days
  assert.equal(rules.reviewStatus('2027-01-09', TODAY).state, 'current'); // 91 days
  assert.equal(rules.reviewStatus('', TODAY).state, 'missing');
  assert.equal(rules.reviewStatus('not a date', TODAY).state, 'invalid');
});

test('review status: equivalent formats give identical results', () => {
  for (const [a, b] of [['2026-10-09', '09/10/2026'], ['2026-12-01', '01/12/2026'], ['2029-05-27', '27/05/2029']]) {
    assert.deepEqual(rules.reviewStatus(a, TODAY), rules.reviewStatus(b, TODAY));
  }
});

test('review dates: reversed order and unreadable dates are reported per field', () => {
  const reversed = rules.reviewDateProblems({ lastReviewed: '2026-10-10', nextReviewDue: '2026-10-09' });
  assert.equal(reversed.length, 1);
  assert.equal(reversed[0].path, 'nextReviewDue');
  assert.match(reversed[0].message, /on or after/);
  const same = rules.reviewDateProblems({ lastReviewed: '2026-10-10', nextReviewDue: '10/10/2026' });
  assert.equal(same.length, 0, 'the same day is allowed');
  const bad = rules.reviewDateProblems({ lastReviewed: '31/02/2026' });
  assert.equal(bad[0].path, 'lastReviewed');
});

test('timings: negative, fractional and out-of-range minutes are refused', () => {
  const paths = (s) => rules.durationProblems(s).map(p => p.path);
  assert.deepEqual(paths({ overview: { duration: -5 } }), ['overview.duration']);
  assert.deepEqual(paths({ overview: { debriefDuration: -1 } }), ['overview.debriefDuration']);
  assert.deepEqual(paths({ prebrief: { duration: 2.5 } }), ['prebrief.duration']);
  assert.deepEqual(paths({ overview: { duration: 0 } }), ['overview.duration']);
  assert.deepEqual(paths({ overview: { totalSessionTime: 2000 } }), ['overview.totalSessionTime']);
  assert.deepEqual(paths({}), [], 'timings are optional');
});

test('timings: the session must cover scenario, debrief and prebrief', () => {
  const s = (total, pre) => ({ overview: { duration: 15, debriefDuration: 30, totalSessionTime: total }, prebrief: pre === undefined ? undefined : { duration: pre } });
  const short = rules.durationProblems(s(5, 10));
  assert.equal(short.length, 1);
  assert.equal(short[0].path, 'overview.totalSessionTime');
  assert.match(short[0].message, /at least 55 minutes/);
  assert.equal(rules.durationProblems(s(55, 10)).length, 0);
  assert.equal(rules.durationProblems(s(45)).length, 0, 'no prebrief recorded: scenario + debrief');
  assert.equal(rules.durationProblems(s(44)).length, 1);
  assert.equal(rules.sessionMinimum(s(0, 10)), 55);
});

test('errors: plain language, one per field, no API instructions', () => {
  const errors = rules.friendlyErrors(
    [{ path: 'overview.duration', message: 'must be at least 0' }, { path: 'overview.debriefDuration', message: 'must be at least 0' }],
    [{ path: 'overview.duration', message: 'Scenario run time must be at least 1 minute.' }]
  );
  assert.equal(errors.length, 2);
  assert.equal(errors[0].message, 'Scenario run time must be at least 1 minute.');
  assert.equal(errors[1].message, "Debrief time can't be negative.");
  for (const e of errors) assert.doesNotMatch(e.message, /schema|GET \//i);
});

test('allergies: blank is "missing", never a confirmed negative', () => {
  for (const blank of ['', '   ', null, undefined]) assert.equal(rules.allergyState(blank), 'missing');
  for (const none of ['No known allergies', 'NKDA', 'nkda', 'None', 'None known', 'Nil']) assert.equal(rules.allergyState(none), 'none', none);
  for (const present of ['Penicillin (anaphylaxis)', 'Latex', 'Nuts']) assert.equal(rules.allergyState(present), 'present', present);
});

const READY = {
  code: 'X-1', title: 'T', version: '1.0', lastReviewed: '2026-05-27', nextReviewDue: '2029-05-27',
  authors: 'A', clinicalReviewer: 'C', educationalReviewer: 'E',
  overview: { summary: 'S', targetLearners: 'L', duration: 15, debriefDuration: 30, totalSessionTime: 60 }
};

test('readiness: the governance block and overview, nothing clinical', () => {
  assert.deepEqual(rules.readiness(READY), { ready: true, missing: [] });
  const bare = rules.readiness({ code: 'X', title: 'T', overview: { summary: 'S' } });
  assert.equal(bare.ready, false);
  const missing = bare.missing.map(m => m.path);
  for (const p of ['clinicalReviewer', 'educationalReviewer', 'lastReviewed', 'nextReviewDue', 'authors', 'overview.targetLearners', 'overview.duration']) {
    assert.ok(missing.includes(p), p);
  }
  assert.ok(!missing.some(p => /patient|progression|allerg/i.test(p)), 'no clinical content is mandated');
  assert.equal(rules.readiness({ ...READY, nextReviewDue: '2026-01-01' }).ready, false, 'reversed review dates are not ready');
  assert.equal(rules.readiness({ ...READY, overview: { ...READY.overview, totalSessionTime: 10 } }).ready, false, 'impossible timings are not ready');
});

test('state: drafts, incomplete older records and ready scenarios', () => {
  assert.equal(rules.scenarioState({ ...READY, review: { status: 'draft' } }), 'draft');
  assert.equal(rules.scenarioState({ code: 'X', title: 'T' }), 'incomplete', 'records are never assumed ready');
  assert.equal(rules.scenarioState(READY), 'ready');
  assert.equal(rules.scenarioState({ ...READY, review: { status: 'approved' } }), 'ready');
});

const PROGRAMMES = [
  { id: 'p1', name: 'Foundation Year 1 Induction', description: 'Ward emergencies', scenarioIds: ['shared'] },
  { id: 'p2', name: 'Undergraduate Medicine Year 5', description: 'Final year', scenarioIds: ['shared'] }
];
const SCENARIOS = [
  { id: 'shared', code: 'UHB-UG-PE-01', title: 'Acute Pulmonary Embolism (Sam Phillips)', summary: 'Pleuritic chest pain' },
  { id: 'loose', code: 'UX-TEST-20261010', title: 'TEST ONLY — UI and UX save validation', summary: 'Disposable' }
];

test('search: finds a scenario in no programme, by code or title', () => {
  for (const q of ['UX-TEST-20261010', 'ux-test-20261010', 'save validation']) {
    const r = rules.searchLibrary(q, SCENARIOS, PROGRAMMES);
    assert.deepEqual(r.scenarios.map(h => h.scenario.id), ['loose'], q);
    assert.deepEqual(r.scenarios[0].programmes, []);
  }
});

test('search: a scenario in two programmes appears once, with both programmes', () => {
  const r = rules.searchLibrary('PULMONARY', SCENARIOS, PROGRAMMES);
  assert.equal(r.scenarios.length, 1);
  assert.deepEqual(r.scenarios[0].programmes.map(p => p.id), ['p1', 'p2']);
  assert.equal(r.programmes.length, 0, 'programmes match on their own name and description only');
});

test('search: every word must match, in any field; programmes by name', () => {
  assert.equal(rules.searchLibrary('embolism chest', SCENARIOS, PROGRAMMES).scenarios.length, 1);
  assert.equal(rules.searchLibrary('embolism disposable', SCENARIOS, PROGRAMMES).scenarios.length, 0);
  assert.deepEqual(rules.searchLibrary('year 5', SCENARIOS, PROGRAMMES).programmes.map(p => p.id), ['p2']);
  assert.deepEqual(rules.searchLibrary('  ', SCENARIOS, PROGRAMMES), { scenarios: [], programmes: [] });
});

test('search: highlighting marks each matched term, case-insensitively', () => {
  const runs = rules.highlightRuns('Acute Pulmonary Embolism', 'pulm EMB');
  assert.deepEqual(runs.filter(r => r.match).map(r => r.text), ['Pulm', 'Emb']);
  assert.equal(runs.map(r => r.text).join(''), 'Acute Pulmonary Embolism');
});

// --- ASPiH standards ---------------------------------------------------------

const CORE = 'Core values (safety, EDI, sustainability, excellence)';
const FACULTY = 'Faculty — trained, competent, continuously developing';

test('aspih: a new scenario starts with every standard "Not reviewed" and no evidence', () => {
  const entries = rules.aspihEntries(rules.blankScenario().aspihMapping);
  assert.equal(entries.length, rules.ASPIH_CRITERIA.length);
  for (const e of entries) {
    assert.equal(e.assessment, 'not-reviewed', e.domain);
    assert.equal(e.notes, '', e.domain);
    assert.ok(e.prompt, 'each standard has its own evidence prompt');
  }
  assert.equal(rules.aspihSummary([]).counts.met, 0, 'nothing is met by default');
});

test('aspih: older records read as saved, never silently changed', () => {
  const saved = [
    { domain: CORE, coveredBy: rules.LEGACY_ASPIH_EVIDENCE, status: true },
    { domain: FACULTY, coveredBy: 'Faculty peer reviewed yearly.', status: false },
    { domain: 'A locally added standard', coveredBy: 'Local note', status: true }
  ];
  const before = JSON.stringify(saved);
  const entries = rules.aspihEntries(saved);
  assert.equal(JSON.stringify(saved), before, 'reading does not modify the record');
  const core = entries.find(e => e.domain === CORE);
  assert.deepEqual([core.assessment, core.legacy, core.genericEvidence, core.notes], ['met', true, true, rules.LEGACY_ASPIH_EVIDENCE]);
  const faculty = entries.find(e => e.domain === FACULTY);
  assert.deepEqual([faculty.assessment, faculty.legacy, faculty.notes], ['needs-work', true, 'Faculty peer reviewed yearly.']);
  const extra = entries.find(e => e.domain === 'A locally added standard');
  assert.ok(extra && !extra.standard && extra.assessment === 'met', 'domains outside the list are kept');
  assert.equal(entries.filter(e => !e.saved).every(e => e.assessment === 'not-reviewed'), true, 'unsaved standards are not reviewed');
});

test('aspih: saving writes the state and a matching legacy status', () => {
  assert.deepEqual(rules.aspihRecord({ domain: CORE, notes: 'n', assessment: 'met' }), { domain: CORE, coveredBy: 'n', status: true, assessment: 'met' });
  for (const a of ['needs-work', 'not-applicable', 'not-reviewed']) assert.equal(rules.aspihRecord({ domain: CORE, assessment: a }).status, false, a);
  assert.equal(rules.aspihRecord({ domain: CORE, assessment: 'bogus' }).assessment, 'not-reviewed');
  // Round trip: a legacy record keeps its status and evidence.
  const legacy = { domain: FACULTY, coveredBy: 'Evidence', status: true };
  const e = rules.aspihEntries([legacy]).find(x => x.domain === FACULTY);
  const back = rules.aspihRecord(e);
  assert.deepEqual([back.status, back.coveredBy, back.assessment], [true, 'Evidence', 'met']);
});

test('aspih: an explicit assessment wins and status is kept in step', () => {
  assert.equal(rules.aspihAssessment({ assessment: 'not-applicable', status: true }), 'not-applicable');
  const s = rules.normaliseAspih({ aspihMapping: [{ domain: CORE, assessment: 'met', status: false }, { domain: FACULTY, status: true }] });
  assert.equal(s.aspihMapping[0].status, true);
  assert.deepEqual(s.aspihMapping[1], { domain: FACULTY, status: true }, 'records without an assessment are untouched');
});

// --- Sections and completion --------------------------------------------------

test('sections: a new scenario completes nothing by its defaults alone', () => {
  for (const blank of [rules.blankScenario(), rules.structureTemplate()]) {
    const sections = rules.sectionStatus(blank);
    assert.equal(sections.length, 7);
    assert.equal(sections.filter(s => s.state === 'complete').length, 0);
  }
  const ids = rules.sectionStatus({}).map(s => s.id);
  assert.deepEqual(ids, ['tab-general', 'tab-outcomes', 'tab-patient', 'tab-setup', 'tab-progression', 'tab-debrief', 'tab-governance'], 'overview first, governance last');
});

test('sections: complete when the key content is filled in; each criterion links to its field', () => {
  const s = rules.blankScenario();
  Object.assign(s, { code: 'X-1', title: 'T' });
  Object.assign(s.overview, { summary: 'S', targetLearners: 'L', modality: 'Hybrid (Manikin + Actor)' });
  const general = rules.sectionStatus(s).find(x => x.id === 'tab-general');
  assert.equal(general.state, 'complete');
  s.overview.totalSessionTime = 10; // shorter than its parts
  const broken = rules.sectionStatus(s).find(x => x.id === 'tab-general');
  assert.equal(broken.state, 'partial', 'invalid timings are not complete');
  for (const sec of rules.sectionStatus({})) {
    for (const c of sec.criteria) {
      assert.ok(c.path || c.target, `${sec.id}: ${c.label} links somewhere`);
      if (c.path) assert.equal(rules.FIELDS[c.path]?.step, sec.id, `${c.path} lives in ${sec.id}`);
    }
  }
});

test('sections: readiness details are reported in the section that holds them', () => {
  const sections = rules.sectionStatus({ code: 'X', title: 'T' });
  const gov = sections.find(s => s.id === 'tab-governance');
  assert.ok(gov.required && gov.neededForUse.some(m => m.path === 'clinicalReviewer'));
  const general = sections.find(s => s.id === 'tab-general');
  assert.ok(general.neededForUse.some(m => m.path === 'overview.summary'));
  assert.ok(sections.filter(s => !s.required).every(s => s.neededForUse.length === 0), 'optional sections hold no readiness details');
  assert.equal(rules.FIELDS['prebrief.duration'].step, 'tab-general', 'prebrief time sits with the other timings');
});

test('sections: patient completion needs allergies entered or confirmed none', () => {
  const s = { patientInfo: { demographics: { name: 'Sam' }, background: { presentingComplaint: 'Pain', allergies: '' } }, handover: [{ situation: 'S' }] };
  assert.equal(rules.sectionStatus(s).find(x => x.id === 'tab-patient').state, 'partial');
  s.patientInfo.background.allergies = 'No known allergies';
  assert.equal(rules.sectionStatus(s).find(x => x.id === 'tab-patient').state, 'complete');
});

// --- Timing -------------------------------------------------------------------

test('timing: the total is the sum of the parts, extra time is explained, shortfalls flagged', () => {
  const t = (total) => rules.sessionTiming({ overview: { duration: 15, debriefDuration: 30, totalSessionTime: total }, prebrief: { duration: 10 } });
  assert.deepEqual([t(55).sum, t(55).state, t(55).extra], [55, 'matches', 0]);
  assert.deepEqual([t(60).state, t(60).extra], ['extra', 5], 'the old 60 min default reads as 5 min of setup');
  assert.equal(t(40).state, 'short');
  assert.equal(t(undefined).state, 'missing');
  const blank = rules.blankScenario();
  assert.equal(rules.sessionTiming(blank).state, 'matches', 'new scenarios start consistent (10 + 15 + 30 = 55)');
  assert.equal(rules.durationProblems(blank).length, 0);
});

// --- Phases -------------------------------------------------------------------

const PHASE = {
  phaseName: 'Baseline', duration: '3–5 min', trigger: 'Scenario starts',
  vitals: { hr: '110', rr: '24', spo2: '91', bp: '', temp: '37.2', gcs: '' },
  patientPresentation: { appearance: 'Sweaty', mood: '', communication: '', keyLines: '' },
  investigations: [{ name: 'ECG', result: 'Sinus tachycardia' }], expectedActions: [{ role: 'Lead', action: 'A–E' }], cues: []
};

test('phases: the collapsed summary shows name, duration, trigger and observations', () => {
  const s = rules.phaseSummary(PHASE);
  assert.equal(s.name, 'Baseline');
  assert.equal(s.duration, '3–5 min');
  assert.equal(s.trigger, 'Scenario starts');
  assert.equal(s.observations, 'HR 110 · RR 24 · SpO₂ 91% · Temp 37.2°C');
  assert.deepEqual(s.counts, { investigations: 1, expectedActions: 1, cues: 0 });
  assert.equal(rules.phaseSummary({}).observations, '');
});

test('phases: a duplicate is a full, independent copy', () => {
  const copy = rules.copyPhase(PHASE);
  assert.equal(copy.phaseName, 'Baseline (copy)');
  assert.deepEqual({ ...copy, phaseName: PHASE.phaseName }, PHASE);
  copy.investigations[0].result = 'changed';
  assert.equal(PHASE.investigations[0].result, 'Sinus tachycardia', 'editing the copy leaves the original alone');
});

// --- Starting points ------------------------------------------------------------

test('starting points: the standard structure adds setup only, no clinical content', () => {
  const s = rules.structureTemplate({ today: '2026-10-10', author: 'Fictional Author' });
  assert.deepEqual(s.progression.map(p => p.phaseName), ['Baseline', 'Deterioration', 'Resolution']);
  for (const p of s.progression) {
    assert.equal(p.trigger, '');
    assert.ok(Object.values(p.vitals).every(v => v === ''), 'no observations');
  }
  assert.equal(s.patientInfo.demographics.name, '');
  assert.deepEqual(s.environment.medications, []);
  assert.deepEqual(s.aspihMapping, []);
  assert.equal(s.versionHistory[0].author, 'Fictional Author');
});

test('starting points: a copy keeps the content but not identity, sign-off or reviews', () => {
  const source = {
    ...READY, id: 'scenario_src', code: 'FIC-01', title: 'Fictional chest pain',
    review: { status: 'approved' }, progression: [PHASE],
    aspihMapping: [{ domain: CORE, coveredBy: 'Own evidence', status: true }, { domain: FACULTY, coveredBy: rules.LEGACY_ASPIH_EVIDENCE, status: true }],
    versionHistory: [{ version: '1.0', date: '2026-01-01', author: 'X', change: 'Initial' }]
  };
  const before = JSON.stringify(source);
  const copy = rules.copyForNewScenario(source, { today: '2026-10-10', author: 'Fictional Author' });
  assert.equal(JSON.stringify(source), before, 'the source is untouched');
  assert.deepEqual([copy.id, copy.code, copy.title, copy.review], ['', 'FIC-01-COPY', 'Fictional chest pain (copy)', undefined]);
  assert.deepEqual([copy.lastReviewed, copy.nextReviewDue, copy.clinicalReviewer, copy.educationalReviewer], ['', '', '', '']);
  assert.deepEqual(copy.progression, source.progression);
  assert.ok(copy.aspihMapping.every(m => m.assessment === 'not-reviewed' && m.status === false));
  assert.equal(copy.aspihMapping.find(m => m.domain === CORE).coveredBy, 'Own evidence', 'specific evidence is kept to edit');
  assert.equal(copy.aspihMapping.find(m => m.domain === FACULTY).coveredBy, '', 'the old generic text is dropped');
  assert.match(copy.versionHistory[0].change, /Created from FIC-01/);
  assert.equal(rules.readiness(copy).ready, false, 'a copy needs its own sign-off before use');
});

// --- Review schedule -----------------------------------------------------

test('reviews: adding months keeps the day, falling back to the month end', () => {
  assert.equal(rules.addMonths('2026-10-10', 12), '2027-10-10');
  assert.equal(rules.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(rules.addMonths('2024-02-29', 12), '2025-02-28');
  assert.equal(rules.addMonths('2026-03-15', -3), '2025-12-15');
  assert.equal(rules.addMonths('10/10/2026', 6), '2027-04-10', 'day-first dates are read too');
  assert.equal(rules.addMonths('not a date', 6), '');
});

test('reviews: the review cycle comes from the last and next dates', () => {
  assert.equal(rules.reviewCycleMonths('2024-01-10', '2026-01-10'), 24);
  assert.equal(rules.reviewCycleMonths('2026-01-01', '2026-07-01'), 6);
  assert.equal(rules.reviewCycleMonths('', '2026-07-01'), null);
  assert.equal(rules.reviewCycleMonths('2026-01-01', '2026-01-05'), null, 'under a month is not a cycle');
});

test('reviews: buckets split due-soon into 30 and 90 days, and missing or bad dates are undated', () => {
  assert.equal(rules.reviewBucket('2026-10-09', TODAY), 'overdue');
  assert.equal(rules.reviewBucket('2026-10-10', TODAY), 'due30');
  assert.equal(rules.reviewBucket('2026-11-09', TODAY), 'due30');
  assert.equal(rules.reviewBucket('2026-11-10', TODAY), 'due90');
  assert.equal(rules.reviewBucket('2027-01-08', TODAY), 'due90');
  assert.equal(rules.reviewBucket('2027-01-09', TODAY), 'current');
  assert.equal(rules.reviewBucket('', TODAY), 'undated');
  assert.equal(rules.reviewBucket('31/02/2026', TODAY), 'undated');
});

test('reviews: due dates and relative dates in words', () => {
  assert.equal(rules.dueText('2026-10-10', TODAY), 'Due today');
  assert.equal(rules.dueText('2026-10-11', TODAY), 'Due in 1 day');
  assert.equal(rules.dueText('2026-09-01', TODAY), 'Overdue by 39 days');
  assert.equal(rules.dueText('2027-04-10', TODAY), 'Due in 6 months');
  assert.equal(rules.dueText('2029-10-10', TODAY), 'Due in 3 years');
  assert.equal(rules.dueText('', TODAY), 'No review date');
  assert.equal(rules.dueText('soon', TODAY), 'Not a valid date');
  assert.equal(rules.relativeDate('2024-10-10', TODAY), '2 years ago');
  assert.equal(rules.relativeDate(TODAY, TODAY), 'today');
});

test('reviews: written date prefers creation, then the earliest version, then the draft', () => {
  assert.deepEqual(rules.writtenDate({ createdAt: '2026-03-04T10:00:00.000Z', versionHistory: [{ date: '2020-01-01' }] }), { iso: '2026-03-04', source: 'created' });
  assert.deepEqual(rules.writtenDate({ versionHistory: [{ date: '2025-06-01' }, { date: '01/02/2024' }, { date: 'n/a' }] }), { iso: '2024-02-01', source: 'history' });
  assert.deepEqual(rules.writtenDate({ review: { createdAt: '2026-05-05T00:00:00Z' } }), { iso: '2026-05-05', source: 'draft' });
  assert.equal(rules.writtenDate({}), null);
});

test('reviews: last reviewer is the field, else the newest logged review', () => {
  assert.equal(rules.lastReviewer({ lastReviewedBy: ' Dr A ' }), 'Dr A');
  const reviewLog = [{ type: 'review', reviewer: 'Old' }, { type: 'review', reviewer: 'Newer' }, { type: 'rescheduled' }];
  assert.equal(rules.lastReviewer({ reviewLog }), 'Newer');
  assert.equal(rules.lastReviewer({}), '');
});

test('reviews: recording a review needs a past or present date, a reviewer and a later due date', () => {
  const ok = { date: TODAY, reviewer: 'Dr A', outcome: 'no-changes', nextReviewDue: '2027-10-10' };
  assert.deepEqual(rules.reviewRecordProblems(ok, TODAY), []);
  const paths = (input) => rules.reviewRecordProblems({ ...ok, ...input }, TODAY).map(p => p.path);
  assert.deepEqual(paths({ date: '2026-10-11' }), ['date']);
  assert.deepEqual(paths({ date: '' }), ['date']);
  assert.deepEqual(paths({ nextReviewDue: TODAY }), ['nextReviewDue']);
  assert.deepEqual(paths({ nextReviewDue: '30/02/2027' }), ['nextReviewDue']);
  assert.deepEqual(paths({ reviewer: '   ' }), ['reviewer']);
  assert.deepEqual(paths({ outcome: 'fine' }), ['outcome']);
  assert.deepEqual(paths({ notes: 'x'.repeat(rules.MAX_REVIEW_NOTES + 1) }), ['notes']);
  assert.deepEqual(rules.rescheduleProblems({ nextReviewDue: '2026-10-09' }, TODAY).map(p => p.path), ['nextReviewDue']);
  assert.deepEqual(rules.rescheduleProblems({ nextReviewDue: TODAY }, TODAY), []);
});

test('rename: find and replace, prefixes and suffixes, and one by one', () => {
  const items = [{ id: 'a', code: 'UG-01', title: 'Adult Sepsis' }, { id: 'b', code: 'UHB-UG-02', title: 'Paediatric sepsis' }];
  const replaced = rules.renamePreview(items, { mode: 'replace', find: 'sepsis', replace: 'septic shock' });
  assert.deepEqual(replaced.map(r => r.after), ['Adult septic shock', 'Paediatric septic shock']);
  assert.ok(replaced.every(r => r.changed));
  const exact = rules.renamePreview(items, { mode: 'replace', find: 'sepsis', replace: 'X', matchCase: true });
  assert.deepEqual(exact.map(r => r.after), ['Adult Sepsis', 'Paediatric X']);
  assert.deepEqual(rules.renamePreview(items, { mode: 'replace', find: 'a.*', replace: 'Z' }).map(r => r.after), ['Adult Sepsis', 'Paediatric sepsis'], 'find is plain text, not a pattern');
  assert.equal(rules.renamePreview(items, { mode: 'replace', find: 'Adult', replace: '$& $1' })[0].after, '$& $1 Sepsis', 'the replacement is plain text too');
  const prefixed = rules.renamePreview(items, { field: 'code', mode: 'affix', prefix: 'UHB-' });
  assert.deepEqual(prefixed.map(r => [r.after, r.changed]), [['UHB-UG-01', true], ['UHB-UG-02', false]], 'an existing prefix is not added twice');
  const each = rules.renamePreview(items, { mode: 'each', values: { a: '  Adult   sepsis (2026) ' } });
  assert.deepEqual(each.map(r => r.after), ['Adult sepsis (2026)', 'Paediatric sepsis'], 'spaces are tidied; untouched items stay');
  const removed = rules.renamePreview(items, { mode: 'replace', find: 'Adult Sepsis', replace: '' });
  assert.deepEqual(rules.renameProblems(removed).errors.map(e => e.id), ['a'], 'a blank result is an error');
  const dupCode = rules.renamePreview(items, { field: 'code', mode: 'each', values: { a: 'UHB-UG-02', b: 'UHB-UG-03' } });
  const { errors, warnings } = rules.renameProblems(dupCode, [{ id: 'c', code: 'uhb-ug-03' }]);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.map(w => w.id).sort(), ['b'], 'a code another scenario uses is a warning');
});

test('starting points: a copy drops the review history and reviewer', () => {
  const copy = rules.copyForNewScenario({ code: 'X', title: 'Y', lastReviewedBy: 'Dr A', createdAt: '2026-01-01T00:00:00Z', reviewLog: [{ type: 'review' }] }, { today: TODAY, author: 'Z' });
  assert.deepEqual([copy.lastReviewedBy, copy.createdAt, copy.reviewLog], ['', undefined, undefined]);
});

test('reviews: status boundaries on a fixed clock', () => {
  const at = (days) => rules.reviewBucket(rules.addDays(TODAY, days), TODAY);
  assert.deepEqual([-1, 0, 30, 31, 90, 91].map(at), ['overdue', 'due30', 'due30', 'due90', 'due90', 'current']);
  assert.equal(rules.reviewBucket('', TODAY), 'undated');
  assert.equal(rules.reviewBucket('2030-02-31', TODAY), 'undated');
  assert.equal(rules.dueText(rules.addDays(TODAY, -1), TODAY), 'Overdue by 1 day');
});

test('reviews: calendar arithmetic for cycles and days', () => {
  assert.equal(rules.addMonths('2026-05-31', 6), '2026-11-30');
  assert.equal(rules.addMonths('2024-02-29', 12), '2025-02-28');
  assert.equal(rules.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(rules.addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(rules.addDays('nope', 1), '');
});

test('reviews: a historical review may set a due date that has already passed', () => {
  const date = '2024-02-29';
  assert.deepEqual(rules.reviewRecordProblems({ date, reviewer: 'Dr A', nextReviewDue: rules.addMonths(date, 12) }, TODAY), []);
});

test('reviews: a new due date cannot fall before any target\'s last review', () => {
  const targets = [{ title: 'A', lastReviewed: '2026-01-01' }, { title: 'B', lastReviewed: '2027-03-01' }];
  const problems = rules.rescheduleProblems({ nextReviewDue: '2027-01-01' }, TODAY, targets);
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /“B” was last reviewed on 1 Mar 2027/);
  assert.deepEqual(rules.rescheduleProblems({ nextReviewDue: '2027-03-01' }, TODAY, targets), [], 'on the same day as the last review is allowed');
});

test('reviews: a recorded review cannot be older than a target\'s last review', () => {
  const targets = [{ title: 'A', lastReviewed: '2026-01-01' }, { title: 'B' }];
  const ok = { reviewer: 'Dr A', nextReviewDue: '2027-06-01' };
  assert.match(rules.reviewRecordProblems({ ...ok, date: '2025-12-31' }, TODAY, targets)[0].message, /“A” already has a more recent review/);
  assert.deepEqual(rules.reviewRecordProblems({ ...ok, date: '2026-01-01' }, TODAY, targets), [], 'the same day is fine');
});

test('debrief: a PEARLS debrief moves to the Diamond shape', () => {
  const s = { debrief: {
    reactions: { question: 'How are you feeling?', duration: 2 },
    description: { question: 'What happened?', duration: 3 },
    analysis: [{ point: 'P', strategy: 'Plus-Delta', question: 'Q' }],
    summary: { question: 'Take-homes?', points: ['One'], duration: 5 }
  } };
  assert.equal(rules.normaliseDebrief(s), true);
  assert.deepEqual(Object.keys(s.debrief), ['description', 'transition', 'analysis', 'application']);
  assert.deepEqual(s.debrief.transition, { question: 'How are you feeling?', duration: 2 });
  assert.deepEqual(s.debrief.application, { question: 'Take-homes?', points: ['One'], duration: 5 });
  assert.deepEqual(s.debrief.analysis, [{ point: 'P', question: 'Q' }]);
  assert.equal(rules.normaliseDebrief(s), false, 'already Diamond: unchanged');
  assert.equal(rules.normaliseDebrief({}), false);
});

test('debrief: the standard structure starts with the Diamond questions', () => {
  const s = rules.structureTemplate();
  assert.equal(s.debrief.description.question, rules.DIAMOND_QUESTIONS.description);
  assert.equal(s.debrief.transition.question, rules.DIAMOND_QUESTIONS.transition);
  assert.equal(s.debrief.application.question, rules.DIAMOND_QUESTIONS.application);
  assert.deepEqual(validateScenario({ code: 'X', title: 'Y', debrief: s.debrief }), []);
});
