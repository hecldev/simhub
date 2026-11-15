// Scenario rules shared by the browser (window.simRules), the server
// (require('./public/js/rules.js')) and the tests. Plain functions over plain
// data: no DOM, no I/O, no dependencies, so the editor, the API and the
// regression tests all apply exactly the same rules.
//
//   Dates        review dates are stored date-only as ISO "YYYY-MM-DD". Older
//                records use "DD/MM/YYYY"; both are read. Nothing here goes
//                through Date's string parser or local midnight, so a date can
//                never shift a day with the time zone.
//   Review       overdue / due soon / current, and missing or unreadable dates
//                reported as such (never silently "current").
//   Durations    whole minutes in range; the total session covers the
//                scenario, debrief and prebrief.
//   Allergies    blank means "not entered", never "no known allergies".
//   Readiness    the cover-page governance block of the master template
//                (code, version, review dates, authors, clinical and
//                educational sign-off) plus the at-a-glance overview (summary,
//                learners, timings). No clinical content is mandated.
//   Sections     the editor's steps and what "complete" means for each.
//   ASPiH        explicit review states per standard (not reviewed, met,
//                needs work, not applicable), read compatibly from the older
//                Met tick box.
//   Timing       prebrief + scenario + debrief, and how the total relates.
//   Phases       collapsed-card summaries and copies.
//   Starting     blank, standard structure, or a copy of another scenario.
//   Search       one library-wide search over programmes and scenarios.

(function (root, factory) {
  const rules = factory();
  if (typeof module === 'object' && module.exports) module.exports = rules;
  else root.simRules = rules;
})(typeof self !== 'undefined' ? self : this, function () {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');

  // --- Dates -------------------------------------------------------------

  // Read a stored or typed date. Accepts ISO (2026-05-27) and day-first
  // (27/05/2026, 27-05-2026, 27.05.2026, 7/5/2026). Returns
  //   { state: 'blank' } | { state: 'invalid', raw } | { state: 'ok', iso, y, m, d }
  function readDate(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return { state: 'blank', raw };
    let parts = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
    let y, m, d;
    if (parts) [, y, m, d] = parts.map(Number);
    else {
      parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
      if (!parts) return { state: 'invalid', raw };
      [, d, m, y] = parts.map(Number);
    }
    const check = new Date(Date.UTC(y, m - 1, d));
    if (y < 1900 || y > 2200 || check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
      return { state: 'invalid', raw };
    }
    return { state: 'ok', raw, iso: `${y}-${pad(m)}-${pad(d)}`, y, m, d };
  }

  // The stored form of a date: ISO when readable, otherwise unchanged (so a
  // bad value is never silently dropped; validation reports it instead).
  function normaliseDate(value) {
    const r = readDate(value);
    return r.state === 'ok' ? r.iso : (r.state === 'blank' ? '' : r.raw);
  }

  // "27 May 2026" for display. Unreadable values are shown as entered.
  function formatDate(value, fallback = '—') {
    const r = readDate(value);
    if (r.state === 'blank') return fallback;
    if (r.state === 'invalid') return r.raw;
    return `${r.d} ${MONTHS[r.m - 1]} ${r.y}`;
  }

  // Today's calendar date where the code runs, as ISO.
  function todayIso(now = new Date()) {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  // Whole days from ISO date a to ISO date b (b − a).
  function daysBetween(aIso, bIso) {
    const a = readDate(aIso), b = readDate(bIso);
    return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
  }

  // --- Review status -----------------------------------------------------

  const REVIEW_SOON_DAYS = 90;

  // { state: 'missing' | 'invalid' | 'overdue' | 'soon' | 'current', days, iso }
  function reviewStatus(nextReviewDue, today = todayIso()) {
    const r = readDate(nextReviewDue);
    if (r.state === 'blank') return { state: 'missing', days: null, iso: null };
    if (r.state === 'invalid') return { state: 'invalid', days: null, iso: null, raw: r.raw };
    const days = daysBetween(today, r.iso);
    return { state: days < 0 ? 'overdue' : days <= REVIEW_SOON_DAYS ? 'soon' : 'current', days, iso: r.iso };
  }

  // --- Review schedule ---------------------------------------------------
  // The Reviews page, recording a review, rescheduling and bulk renaming.

  const REVIEW_OUTCOMES = [
    { value: 'no-changes', label: 'No changes needed' },
    { value: 'minor-updates', label: 'Minor updates made' },
    { value: 'major-revision', label: 'Major revision made' }
  ];
  const REVIEW_CYCLES = [6, 12, 24, 36]; // months, offered as presets
  const DEFAULT_REVIEW_CYCLE = 12;
  const MAX_REVIEWER = 200;
  const MAX_REVIEW_NOTES = 2000;

  function reviewOutcomeLabel(value) {
    return REVIEW_OUTCOMES.find(o => o.value === value)?.label || '';
  }

  // An ISO date plus whole months; the 31st falls back to the month's end.
  function addMonths(iso, months) {
    const r = readDate(iso);
    if (r.state !== 'ok') return '';
    const total = r.y * 12 + (r.m - 1) + months;
    const y = Math.floor(total / 12), m = total % 12 + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}-${pad(m)}-${pad(Math.min(r.d, last))}`;
  }

  // An ISO date plus (or minus) whole days.
  function addDays(iso, days) {
    const r = readDate(iso);
    if (r.state !== 'ok') return '';
    const d = new Date(Date.UTC(r.y, r.m - 1, r.d + days));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  // The scenario's review cycle in whole months (last review to next due),
  // or null when either date is unreadable or the gap isn't 1–120 months.
  function reviewCycleMonths(lastReviewed, nextReviewDue) {
    const a = readDate(lastReviewed), b = readDate(nextReviewDue);
    if (a.state !== 'ok' || b.state !== 'ok') return null;
    const months = Math.round(daysBetween(a.iso, b.iso) / 30.44);
    return months >= 1 && months <= 120 ? months : null;
  }

  // Finer than reviewStatus, for the Reviews page's tiles and filters.
  const REVIEW_BUCKETS = [
    { value: 'overdue', label: 'Overdue' },
    { value: 'due30', label: 'Due within 30 days' },
    { value: 'due90', label: `Due in 31–${REVIEW_SOON_DAYS} days` },
    { value: 'undated', label: 'No valid date' },
    { value: 'current', label: 'Current' }
  ];

  function reviewBucket(nextReviewDue, today = todayIso()) {
    const st = reviewStatus(nextReviewDue, today);
    if (st.state === 'soon') return st.days <= 30 ? 'due30' : 'due90';
    if (st.state === 'missing' || st.state === 'invalid') return 'undated';
    return st.state;
  }

  // A span of days in words: "12 days", "5 months", "2 years".
  function spanText(days) {
    const n = Math.abs(days);
    const unit = (v, w) => `${v} ${w}${v === 1 ? '' : 's'}`;
    if (n < 60) return unit(n, 'day');
    if (n < 730) return unit(Math.round(n / 30.44), 'month');
    return unit(Math.round(n / 365.25), 'year');
  }

  // How a date relates to today: "today", "3 days ago", "in 5 months".
  function relativeDate(value, today = todayIso()) {
    const r = readDate(value);
    if (r.state !== 'ok') return '';
    const days = daysBetween(today, r.iso);
    if (days === 0) return 'today';
    return days < 0 ? `${spanText(days)} ago` : `in ${spanText(days)}`;
  }

  // The review due date in words, for tables and chips.
  function dueText(nextReviewDue, today = todayIso()) {
    const st = reviewStatus(nextReviewDue, today);
    if (st.state === 'missing') return 'No review date';
    if (st.state === 'invalid') return 'Not a valid date';
    if (st.days === 0) return 'Due today';
    return st.days < 0 ? `Overdue by ${spanText(st.days)}` : `Due in ${spanText(st.days)}`;
  }

  // When a scenario was written: when it was created in SimHub, else its
  // earliest dated version, else when its draft was started.
  // { iso, source: 'created' | 'history' | 'draft' } or null.
  function writtenDate(scenario) {
    const fromStamp = (stamp) => readDate(String(stamp || '').slice(0, 10));
    const created = fromStamp(scenario?.createdAt);
    if (created.state === 'ok') return { iso: created.iso, source: 'created' };
    const dated = (Array.isArray(scenario?.versionHistory) ? scenario.versionHistory : [])
      .map(v => readDate(v?.date)).filter(r => r.state === 'ok').map(r => r.iso).sort();
    if (dated.length) return { iso: dated[0], source: 'history' };
    const draft = fromStamp(scenario?.review?.createdAt);
    if (draft.state === 'ok') return { iso: draft.iso, source: 'draft' };
    return null;
  }

  // Who last reviewed it: the "Last reviewed by" field, else the newest
  // review in its log. Empty when nobody is recorded.
  function lastReviewer(scenario) {
    const named = String(scenario?.lastReviewedBy || '').trim();
    if (named) return named;
    const reviews = (Array.isArray(scenario?.reviewLog) ? scenario.reviewLog : []).filter(e => e && e.type !== 'rescheduled');
    return String(reviews[reviews.length - 1]?.reviewer || '').trim();
  }

  // Problems with a review being recorded, as { path, message }. A review
  // may be historical, but not older than a target's current last review
  // (that would move its last-reviewed date backwards).
  function reviewRecordProblems(input = {}, today = todayIso(), scenarios = []) {
    const problems = [];
    const date = readDate(input.date);
    const next = readDate(input.nextReviewDue);
    if (date.state === 'blank') problems.push({ path: 'date', message: 'Enter the date of the review.' });
    else if (date.state === 'invalid') problems.push({ path: 'date', message: `Review date “${date.raw}” isn't a real date.` });
    else if (date.iso > today) problems.push({ path: 'date', message: "The review date can't be in the future." });
    else {
      const newer = scenarios.find(s => { const last = readDate(s?.lastReviewed); return last.state === 'ok' && date.iso < last.iso; });
      if (newer) problems.push({ path: 'date', message: `“${newer.title}” already has a more recent review (${formatDate(newer.lastReviewed)}).` });
    }
    if (next.state === 'blank') problems.push({ path: 'nextReviewDue', message: 'Choose when the next review is due.' });
    else if (next.state === 'invalid') problems.push({ path: 'nextReviewDue', message: `Next review due “${next.raw}” isn't a real date.` });
    else if (date.state === 'ok' && next.iso <= date.iso) problems.push({ path: 'nextReviewDue', message: 'The next review must be after the review date.' });
    const reviewer = String(input.reviewer ?? '').trim();
    if (!reviewer) problems.push({ path: 'reviewer', message: 'Enter who reviewed the scenario.' });
    else if (reviewer.length > MAX_REVIEWER) problems.push({ path: 'reviewer', message: `Reviewer can be up to ${MAX_REVIEWER} characters.` });
    if (input.outcome && !REVIEW_OUTCOMES.some(o => o.value === input.outcome)) problems.push({ path: 'outcome', message: 'Choose an outcome from the list.' });
    if (String(input.notes ?? '').length > MAX_REVIEW_NOTES) problems.push({ path: 'notes', message: `Notes can be up to ${MAX_REVIEW_NOTES} characters.` });
    return problems;
  }

  // Problems with moving review due dates, as { path, message }. The new
  // date can't be in the past, or before any target's last review (the same
  // rule as the editor: next review on or after the last one).
  function rescheduleProblems(input = {}, today = todayIso(), scenarios = []) {
    const problems = [];
    const next = readDate(input.nextReviewDue);
    if (next.state === 'blank') problems.push({ path: 'nextReviewDue', message: 'Choose the new review due date.' });
    else if (next.state === 'invalid') problems.push({ path: 'nextReviewDue', message: `“${next.raw}” isn't a real date.` });
    else if (next.iso < today) problems.push({ path: 'nextReviewDue', message: "The new due date can't be in the past." });
    else {
      const clash = scenarios.find(s => { const last = readDate(s?.lastReviewed); return last.state === 'ok' && next.iso < last.iso; });
      if (clash) problems.push({ path: 'nextReviewDue', message: `“${clash.title}” was last reviewed on ${formatDate(clash.lastReviewed)}, after this date.` });
    }
    if (String(input.reason ?? '').length > MAX_REVIEW_NOTES) problems.push({ path: 'reason', message: `The reason can be up to ${MAX_REVIEW_NOTES} characters.` });
    return problems;
  }

  // Bulk rename. `items` are { id, code, title }; returns one row per item:
  // { id, field, before, after, changed }. Modes:
  //   replace  every occurrence of `find` (plain text) becomes `replace`
  //   affix    `prefix` + value + `suffix`, skipping ones already there
  //   each     `values[id]` as typed
  function renamePreview(items = [], { field = 'title', mode = 'replace', find = '', replace = '', prefix = '', suffix = '', matchCase = false, values = {} } = {}) {
    const key = field === 'code' ? 'code' : 'title';
    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return items.map(item => {
      const before = String(item?.[key] ?? '');
      let after = before;
      if (mode === 'replace' && find) {
        after = before.replace(new RegExp(escapeRe(find), matchCase ? 'g' : 'gi'), () => replace);
      } else if (mode === 'affix') {
        if (prefix && !before.startsWith(prefix)) after = prefix + after;
        if (suffix && !before.endsWith(suffix)) after = after + suffix;
      } else if (mode === 'each' && Object.prototype.hasOwnProperty.call(values, item.id)) {
        after = String(values[item.id] ?? '');
      }
      after = after.replace(/\s+/g, ' ').trim();
      return { id: item.id, field: key, before, after, changed: after !== before };
    });
  }

  // Problems in a rename preview: blanks and over-long values stop it; codes
  // that another scenario already uses are only warnings (codes may repeat).
  function renameProblems(rows = [], others = []) {
    const errors = [];
    const warnings = [];
    const label = (f) => (f === 'code' ? 'Code' : 'Title');
    for (const r of rows) {
      if (!r.changed) continue;
      if (!r.after) errors.push({ id: r.id, message: `${label(r.field)} can't be blank.` });
      else if (r.after.length > 500) errors.push({ id: r.id, message: `${label(r.field)} can be up to 500 characters.` });
    }
    if (rows.some(r => r.field === 'code')) {
      const finalCode = new Map(others.map(s => [s.id, String(s.code || '')]));
      rows.forEach(r => finalCode.set(r.id, r.after));
      const count = new Map();
      for (const c of finalCode.values()) if (c) count.set(c.toLowerCase(), (count.get(c.toLowerCase()) || 0) + 1);
      for (const r of rows) {
        if (r.changed && r.after && count.get(r.after.toLowerCase()) > 1) warnings.push({ id: r.id, message: `Another scenario also uses the code ${r.after}.` });
      }
    }
    return { errors, warnings };
  }

  // --- Field labels (plain language, shared by the editor and the API) ------

  // `step` is the editor step that holds the field: the overview and timings
  // come first, the governance block (version, review dates, authors and
  // sign-off) last.
  const FIELDS = {
    programme: { label: 'Programme', step: 'tab-general', input: 'form-programme' },
    code: { label: 'Scenario code', step: 'tab-general', input: 'form-code' },
    title: { label: 'Scenario title', step: 'tab-general', input: 'form-title' },
    version: { label: 'Version', step: 'tab-governance', input: 'form-version' },
    lastReviewed: { label: 'Last reviewed date', step: 'tab-governance', input: 'form-lastReviewed' },
    lastReviewedBy: { label: 'Last reviewed by', step: 'tab-governance', input: 'form-lastReviewedBy' },
    nextReviewDue: { label: 'Next review due date', step: 'tab-governance', input: 'form-nextReviewDue' },
    authors: { label: 'Author(s)', step: 'tab-governance', input: 'form-authors' },
    clinicalReviewer: { label: 'Clinical sign-off', step: 'tab-governance', input: 'form-clinicalReviewer' },
    educationalReviewer: { label: 'Educational sign-off', step: 'tab-governance', input: 'form-educationalReviewer' },
    'overview.summary': { label: 'Scenario summary', step: 'tab-general', input: 'form-summary' },
    'overview.targetLearners': { label: 'Target learners', step: 'tab-general', input: 'form-targetLearners' },
    'overview.modality': { label: 'Modality', step: 'tab-general', input: 'form-modality' },
    'overview.duration': { label: 'Scenario run time', step: 'tab-general', input: 'form-duration' },
    'overview.debriefDuration': { label: 'Debrief time', step: 'tab-general', input: 'form-debriefDuration' },
    'overview.totalSessionTime': { label: 'Total session time', step: 'tab-general', input: 'form-totalSessionTime' },
    'prebrief.duration': { label: 'Prebrief time', step: 'tab-general', input: 'form-prebrief-duration' },
    'prebrief.lead': { label: 'Prebrief lead', step: 'tab-debrief', input: 'form-prebrief-lead' },
    'patientInfo.demographics.name': { label: 'Patient name', step: 'tab-patient', input: 'form-patName' },
    'patientInfo.background.presentingComplaint': { label: 'Presenting complaint', step: 'tab-patient', input: 'form-patPC' },
    'patientInfo.background.allergies': { label: 'Allergies', step: 'tab-patient', input: 'form-patAllergies' },
    'environment.setup.location': { label: 'Location / setting', step: 'tab-setup', input: 'form-setup-location' },
    'debrief.description.question': { label: 'Description question', step: 'tab-debrief', input: 'form-debrief-desc' },
    'debrief.description.duration': { label: 'Description time', step: 'tab-debrief', input: 'form-debrief-desc-dur' },
    'debrief.transition.question': { label: 'Transition question', step: 'tab-debrief', input: 'form-debrief-transition' },
    'debrief.transition.duration': { label: 'Transition time', step: 'tab-debrief', input: 'form-debrief-transition-dur' },
    'debrief.application.question': { label: 'Application question', step: 'tab-debrief', input: 'form-debrief-app' },
    'debrief.application.duration': { label: 'Application time', step: 'tab-debrief', input: 'form-debrief-app-dur' }
  };

  function fieldLabel(path) {
    return FIELDS[path]?.label || path;
  }

  // --- Durations ---------------------------------------------------------

  const DURATIONS = [
    { path: 'overview.duration', min: 1 },
    { path: 'overview.debriefDuration', min: 0 },
    { path: 'prebrief.duration', min: 0 },
    { path: 'overview.totalSessionTime', min: 1 }
  ];
  const MAX_MINUTES = 1440;

  const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

  // Range and relationship problems for the timings, as { path, message }.
  // Absent values are skipped (only code and title are required to save).
  function durationProblems(scenario) {
    const problems = [];
    const val = {};
    for (const { path, min } of DURATIONS) {
      const v = get(scenario, path);
      if (v === undefined || v === null || v === '') continue;
      const label = fieldLabel(path);
      if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) {
        problems.push({ path, message: `${label} must be a whole number of minutes.` });
      } else if (v < min) {
        problems.push({ path, message: min === 0 ? `${label} can't be negative.` : `${label} must be at least ${min} minute.` });
      } else if (v > MAX_MINUTES) {
        problems.push({ path, message: `${label} can't be more than ${MAX_MINUTES} minutes (24 hours).` });
      } else {
        val[path] = v;
      }
    }
    const total = val['overview.totalSessionTime'];
    const sim = val['overview.duration'];
    if (total !== undefined && sim !== undefined && !problems.length) {
      const needed = sessionMinimum(scenario);
      if (total < needed) {
        problems.push({
          path: 'overview.totalSessionTime',
          message: `Total session time must be at least ${needed} minutes to fit the ${sessionParts(scenario)}.`
        });
      }
    }
    return problems;
  }

  // Minutes the session must cover: scenario + debrief + prebrief.
  function sessionMinimum(scenario) {
    const n = (p) => (Number.isInteger(get(scenario, p)) && get(scenario, p) > 0 ? get(scenario, p) : 0);
    return n('overview.duration') + n('overview.debriefDuration') + n('prebrief.duration');
  }

  function sessionParts(scenario) {
    const n = (p) => (Number.isInteger(get(scenario, p)) ? get(scenario, p) : 0);
    const parts = [`scenario (${n('overview.duration')})`, `debrief (${n('overview.debriefDuration')})`];
    if (n('prebrief.duration') > 0) parts.push(`prebrief (${n('prebrief.duration')})`);
    return parts.length === 3 ? `${parts[0]}, ${parts[1]} and ${parts[2]}` : parts.join(' and ');
  }

  // --- Review dates ------------------------------------------------------

  function reviewDateProblems(scenario) {
    const problems = [];
    const last = readDate(scenario?.lastReviewed);
    const next = readDate(scenario?.nextReviewDue);
    const unreadable = (path, r) => problems.push({
      path, message: `${fieldLabel(path)} “${r.raw}” isn't a real date. Choose it from the date picker, or type it as DD/MM/YYYY.`
    });
    if (last.state === 'invalid') unreadable('lastReviewed', last);
    if (next.state === 'invalid') unreadable('nextReviewDue', next);
    if (last.state === 'ok' && next.state === 'ok' && next.iso < last.iso) {
      problems.push({ path: 'nextReviewDue', message: `Next review due date must be on or after the last reviewed date (${formatDate(last.iso)}).` });
    }
    return problems;
  }

  // Every cross-field rule the schema can't express. The server runs these on
  // create, update and validate; the editor runs them before sending.
  function scenarioProblems(scenario) {
    return [...reviewDateProblems(scenario), ...durationProblems(scenario)];
  }

  // Store review dates as ISO. Call only once the scenario is valid.
  function normaliseScenarioDates(scenario) {
    if (!scenario || typeof scenario !== 'object') return scenario;
    for (const key of ['lastReviewed', 'nextReviewDue']) {
      if (typeof scenario[key] === 'string') scenario[key] = normaliseDate(scenario[key]);
    }
    return scenario;
  }

  // Turn schema and rule errors into one plain-language message per field.
  // Rule messages win over the schema's terser ones for the same field.
  function friendlyErrors(schemaErrors = [], ruleErrors = []) {
    const byPath = new Map();
    for (const e of ruleErrors) if (!byPath.has(e.path)) byPath.set(e.path, { path: e.path, message: e.message });
    for (const e of schemaErrors) {
      if (byPath.has(e.path)) continue;
      const known = FIELDS[e.path];
      const message = known ? `${known.label} ${e.message.replace(/^must be at least 0$/, "can't be negative")}.` : `${e.path} ${e.message}`;
      byPath.set(e.path, { path: e.path, message });
    }
    return [...byPath.values()];
  }

  // --- Allergies ---------------------------------------------------------

  const NO_KNOWN_ALLERGIES = 'No known allergies';

  // 'missing' (nothing entered), 'none' (explicitly no known allergies) or
  // 'present'. Blank never becomes a confirmed negative.
  function allergyState(text) {
    const s = String(text ?? '').trim();
    if (!s) return 'missing';
    if (/^(nkda|nkfa|nka|none known|none|nil\b|no known|no allergies)/i.test(s)) return 'none';
    return 'present';
  }

  // --- Readiness ---------------------------------------------------------

  const READY_FIELDS = ['code', 'title', 'version', 'lastReviewed', 'nextReviewDue', 'authors',
    'clinicalReviewer', 'educationalReviewer', 'overview.summary', 'overview.targetLearners'];

  // What stands between a scenario and "ready for use": [{ path, label, step, message }].
  function readiness(scenario) {
    const missing = [];
    const add = (path, message) => missing.push({ path, label: fieldLabel(path), step: FIELDS[path]?.step || 'tab-general', message });
    for (const path of READY_FIELDS) {
      const v = String(get(scenario, path) ?? '').trim();
      if (!v) add(path, `${fieldLabel(path)} is needed.`);
    }
    for (const p of reviewDateProblems(scenario)) {
      if (!missing.some(m => m.path === p.path)) add(p.path, p.message);
    }
    if (!Number.isInteger(get(scenario, 'overview.duration'))) add('overview.duration', 'Scenario run time is needed.');
    if (!Number.isInteger(get(scenario, 'overview.totalSessionTime'))) add('overview.totalSessionTime', 'Total session time is needed.');
    for (const p of durationProblems(scenario)) {
      if (!missing.some(m => m.path === p.path)) add(p.path, p.message);
    }
    return { ready: missing.length === 0, missing };
  }

  // Display state: 'draft' (saved as a draft, not yet marked ready),
  // 'incomplete' (in use but missing governance details — older records are
  // never assumed ready), or 'ready'.
  function scenarioState(scenario) {
    if (scenario?.review?.status === 'draft' || scenario?.status === 'draft') return 'draft';
    return readiness(scenario).ready ? 'ready' : 'incomplete';
  }

  // --- ASPiH standards ---------------------------------------------------
  // Each standard has an explicit review state. Older records only carry the
  // `status` tick box (true = Met); they are read as Met / Needs work (the
  // earlier "Not met") and keep their wording until someone changes them.
  // Saving writes both `assessment` and the matching `status`, so older
  // readers still see the same answer.

  const ASPIH_STATES = [
    { value: 'not-reviewed', label: 'Not reviewed' },
    { value: 'met', label: 'Met' },
    { value: 'needs-work', label: 'Needs work' },
    { value: 'not-applicable', label: 'Not applicable' }
  ];
  const ASPIH_STATE_VALUES = ASPIH_STATES.map(s => s.value);

  // The standards the editor lists, each with a prompt for the evidence.
  const ASPIH_CRITERIA = [
    { domain: 'Core values (safety, EDI, sustainability, excellence)', prompt: 'How the scenario supports psychological safety, inclusion and sustainability.' },
    { domain: 'Faculty — trained, competent, continuously developing', prompt: 'Who runs it and the training or experience they need.' },
    { domain: 'Simulated participants trained for role', prompt: 'How confederates or simulated participants are briefed or trained.' },
    { domain: 'Activity — needs-based, aligned learning outcomes', prompt: 'The learning need and how the outcomes address it.' },
    { domain: 'Activity — evidence-informed design', prompt: 'Guidelines, frameworks or evidence the design draws on.' },
    { domain: 'Activity — structured prebrief and debrief', prompt: 'How the prebrief and debrief are structured.' },
    { domain: 'Resources — equipment and environment fit for purpose', prompt: 'The equipment and setting, and how they are checked.' },
    { domain: 'Governance — review, sign-off, version control', prompt: 'Review dates, sign-off and version control for this scenario.' }
  ];

  // The text earlier versions of the editor filled in for every standard.
  const LEGACY_ASPIH_EVIDENCE = 'Addresses requirements in relevant scenario protocols.';

  function aspihAssessment(item) {
    if (item && ASPIH_STATE_VALUES.includes(item.assessment)) return item.assessment;
    if (item && item.status === true) return 'met';
    if (item && item.status === false) return 'needs-work';
    return 'not-reviewed';
  }

  function aspihStateLabel(value) {
    return ASPIH_STATES.find(s => s.value === value)?.label || 'Not reviewed';
  }

  // Every standard to show: the listed ones in order (saved answer or "Not
  // reviewed"), then any other saved domains (e.g. from the API), so nothing
  // saved is dropped.
  function aspihEntries(mapping) {
    const saved = Array.isArray(mapping) ? mapping.filter(m => m && typeof m === 'object') : [];
    const used = new Set();
    const entry = (domain, m, prompt, standard) => ({
      domain: String(domain ?? ''),
      notes: m ? String(m.coveredBy ?? '') : '',
      assessment: aspihAssessment(m),
      prompt,
      standard,
      saved: !!m,
      // Saved before review states existed: shown from the old tick box.
      legacy: !!m && !ASPIH_STATE_VALUES.includes(m.assessment) && typeof m.status === 'boolean',
      genericEvidence: !!m && String(m.coveredBy ?? '').trim() === LEGACY_ASPIH_EVIDENCE
    });
    const entries = ASPIH_CRITERIA.map(c => {
      const i = saved.findIndex((m, idx) => !used.has(idx) && m.domain === c.domain);
      if (i >= 0) used.add(i);
      return entry(c.domain, i >= 0 ? saved[i] : null, c.prompt, true);
    });
    saved.forEach((m, idx) => { if (!used.has(idx)) entries.push(entry(m.domain, m, '', false)); });
    return entries;
  }

  // The stored form of one standard.
  function aspihRecord({ domain, notes = '', assessment = 'not-reviewed' }) {
    const value = ASPIH_STATE_VALUES.includes(assessment) ? assessment : 'not-reviewed';
    return { domain, coveredBy: notes, status: value === 'met', assessment: value };
  }

  // Keep `status` in step with `assessment` where an assessment is given
  // (an API client may send only one). Records without one are untouched.
  function normaliseAspih(scenario) {
    if (!scenario || !Array.isArray(scenario.aspihMapping)) return scenario;
    for (const m of scenario.aspihMapping) {
      if (m && ASPIH_STATE_VALUES.includes(m.assessment)) m.status = m.assessment === 'met';
    }
    return scenario;
  }

  // Counts per state across the listed and saved standards.
  function aspihSummary(mapping) {
    const counts = Object.fromEntries(ASPIH_STATE_VALUES.map(v => [v, 0]));
    const entries = aspihEntries(mapping);
    for (const e of entries) counts[e.assessment]++;
    return { counts, total: entries.length, reviewed: entries.length - counts['not-reviewed'] };
  }

  // --- Session timing ------------------------------------------------------
  // The whole session is prebrief + scenario + debrief. The editor works the
  // total out from those, unless the author sets a longer total to allow for
  // setup, transitions or breaks. A total shorter than the parts is never
  // valid (see durationProblems).

  function sessionTiming(scenario) {
    const val = (p) => { const v = get(scenario, p); return Number.isInteger(v) && v >= 0 ? v : null; };
    const prebrief = val('prebrief.duration');
    const run = val('overview.duration');
    const debrief = val('overview.debriefDuration');
    const total = val('overview.totalSessionTime');
    const sum = (prebrief || 0) + (run || 0) + (debrief || 0);
    const state = total === null ? 'missing' : total === sum ? 'matches' : total > sum ? 'extra' : 'short';
    return { prebrief, run, debrief, total, sum, extra: total === null ? null : total - sum, state };
  }

  // --- Phases ----------------------------------------------------------------

  const VITAL_KEYS = [['hr', 'HR'], ['rr', 'RR'], ['spo2', 'SpO₂'], ['bp', 'BP'], ['temp', 'Temp'], ['gcs', 'GCS']];

  // What a collapsed phase card shows: name, duration, entry trigger and the
  // target observations that are filled in.
  function phaseSummary(phase) {
    const v = phase?.vitals || {};
    const text = (x) => String(x ?? '').trim();
    const unit = (key, x) => (key === 'spo2' && !x.includes('%') ? `${x}%` : key === 'temp' && !x.includes('°') ? `${x}°C` : x);
    const observations = VITAL_KEYS
      .filter(([key]) => text(v[key]))
      .map(([key, label]) => `${label} ${unit(key, text(v[key]))}`);
    return {
      name: text(phase?.phaseName),
      duration: text(phase?.duration),
      trigger: text(phase?.trigger),
      observations: observations.join(' · '),
      counts: {
        investigations: (phase?.investigations || []).length,
        expectedActions: (phase?.expectedActions || []).length,
        cues: (phase?.cues || []).length
      }
    };
  }

  // A full, independent copy of a phase, named as a copy.
  function copyPhase(phase) {
    const copy = JSON.parse(JSON.stringify(phase || {}));
    copy.phaseName = `${String(copy.phaseName || 'Phase').trim()} (copy)`;
    return copy;
  }

  // --- Editor sections -----------------------------------------------------
  // The editor's steps in order. A section is complete when its key content
  // is filled in: never by being visited, and never by defaults alone (new
  // scenarios start with no rows, and the typical timings can't complete a
  // section by themselves). `required` sections hold the details needed
  // before the scenario can be marked ready (see readiness()); the others are
  // recommended.

  const has = (scenario, path) => String(get(scenario, path) ?? '').trim() !== '';
  const anyRow = (list, ...keys) => Array.isArray(list) && list.some(r => keys.some(k => String(r?.[k] ?? '').trim()));
  const timingsValid = (s) => Number.isInteger(get(s, 'overview.duration')) && Number.isInteger(get(s, 'overview.totalSessionTime')) && durationProblems(s).length === 0;

  const SECTIONS = [
    {
      id: 'tab-general', key: 'general', label: 'Overview & timing', icon: 'fa-circle-info', required: true,
      intro: 'What the scenario is, who it’s for and how long the session takes.',
      criteria: [
        { label: 'Title', path: 'title', done: s => has(s, 'title') },
        { label: 'Scenario code', path: 'code', done: s => has(s, 'code') },
        { label: 'Summary', path: 'overview.summary', done: s => has(s, 'overview.summary') },
        { label: 'Target learners', path: 'overview.targetLearners', done: s => has(s, 'overview.targetLearners') },
        { label: 'Modality', path: 'overview.modality', done: s => has(s, 'overview.modality') },
        { label: 'Valid session timings', path: 'overview.totalSessionTime', done: timingsValid }
      ]
    },
    {
      id: 'tab-outcomes', key: 'outcomes', label: 'Learning outcomes', icon: 'fa-bullseye',
      intro: 'What learners should be able to do, clinically and as a team.',
      criteria: [
        { label: 'A technical outcome', target: 'tech-outcomes-repeater', done: s => anyRow(s?.learningOutcomes?.technical, 'outcome') },
        { label: 'A non-technical outcome', target: 'nontech-outcomes-repeater', done: s => anyRow(s?.learningOutcomes?.nonTechnical, 'outcome') }
      ]
    },
    {
      id: 'tab-patient', key: 'patient', label: 'Patient & SBAR', icon: 'fa-hospital-user',
      intro: 'The simulated patient and the handover learners receive.',
      criteria: [
        { label: 'Patient name', path: 'patientInfo.demographics.name', done: s => has(s, 'patientInfo.demographics.name') },
        { label: 'Presenting complaint', path: 'patientInfo.background.presentingComplaint', done: s => has(s, 'patientInfo.background.presentingComplaint') },
        { label: 'Allergies, or none confirmed', path: 'patientInfo.background.allergies', done: s => allergyState(get(s, 'patientInfo.background.allergies')) !== 'missing' },
        { label: 'An SBAR handover situation', target: 'sbar-repeater', done: s => anyRow(s?.handover, 'situation') }
      ]
    },
    {
      id: 'tab-setup', key: 'setup', label: 'Faculty & setup', icon: 'fa-people-group',
      intro: 'Who runs the scenario and how the room is set up.',
      criteria: [
        { label: 'A facilitator role', target: 'facilitators-repeater', done: s => anyRow(s?.faculty?.facilitators, 'role') },
        { label: 'Location / setting at the start', path: 'environment.setup.location', done: s => has(s, 'environment.setup.location') }
      ]
    },
    {
      id: 'tab-progression', key: 'progression', label: 'Progression', icon: 'fa-chart-line',
      intro: 'The phases of the scenario in order, with triggers and target observations.',
      criteria: [
        { label: 'A phase with an entry trigger', target: 'phases-repeater', done: s => anyRow(s?.progression, 'trigger') },
        { label: 'Target observations for a phase', target: 'phases-repeater', done: s => Array.isArray(s?.progression) && s.progression.some(p => VITAL_KEYS.some(([k]) => String(p?.vitals?.[k] ?? '').trim())) }
      ]
    },
    {
      id: 'tab-debrief', key: 'debrief', label: 'Prebrief & debrief', icon: 'fa-comments',
      intro: 'How learners are prepared, and the debrief plan.',
      criteria: [
        { label: 'Prebrief lead', path: 'prebrief.lead', done: s => has(s, 'prebrief.lead') },
        { label: 'Description question', path: 'debrief.description.question', done: s => has(s, 'debrief.description.question') },
        { label: 'Transition question', path: 'debrief.transition.question', done: s => has(s, 'debrief.transition.question') },
        { label: 'An analysis or take-home point', target: 'debrief-analysis-repeater', done: s => anyRow(s?.debrief?.analysis, 'point', 'question') || (s?.debrief?.application?.points || []).some(p => String(p).trim()) },
        { label: 'Application question', path: 'debrief.application.question', done: s => has(s, 'debrief.application.question') }
      ]
    },
    {
      id: 'tab-governance', key: 'governance', label: 'Governance & standards', icon: 'fa-shield-halved', required: true,
      intro: 'Version, review dates, sign-off, ASPiH standards and references.',
      criteria: [
        { label: 'Version', path: 'version', done: s => has(s, 'version') },
        { label: 'Review dates', path: 'lastReviewed', done: s => has(s, 'lastReviewed') && has(s, 'nextReviewDue') && reviewDateProblems(s).length === 0 },
        { label: 'Author(s)', path: 'authors', done: s => has(s, 'authors') },
        { label: 'Clinical sign-off', path: 'clinicalReviewer', done: s => has(s, 'clinicalReviewer') },
        { label: 'Educational sign-off', path: 'educationalReviewer', done: s => has(s, 'educationalReviewer') },
        { label: 'Every ASPiH standard reviewed', target: 'aspih-list', done: s => aspihSummary(s?.aspihMapping).counts['not-reviewed'] === 0 }
      ]
    }
  ];

  // Per section: 'complete' | 'partial' | 'empty', each criterion and whether
  // it's met, and the readiness details that live in it.
  function sectionStatus(scenario) {
    const { missing } = readiness(scenario);
    return SECTIONS.map(sec => {
      const criteria = sec.criteria.map(c => ({ label: c.label, path: c.path || null, target: c.target || null, done: !!c.done(scenario || {}) }));
      const done = criteria.filter(c => c.done).length;
      return {
        id: sec.id, key: sec.key, label: sec.label, icon: sec.icon, required: !!sec.required, intro: sec.intro,
        state: done === criteria.length ? 'complete' : done ? 'partial' : 'empty',
        criteria, done, total: criteria.length,
        neededForUse: missing.filter(m => m.step === sec.id)
      };
    });
  }

  // --- Starting points -----------------------------------------------------
  // New scenarios start blank, from a setup-only structure, or as a copy of
  // an existing scenario. None of them adds clinical content.

  // The Diamond debrief (Jaye, Thomas & Reedy, 2015): description, a
  // transition that acknowledges how it felt, analysis of technical and
  // non-technical skills, then application to practice.
  const DIAMOND_QUESTIONS = {
    description: 'Can you describe what happened?',
    transition: 'How did that feel?',
    application: 'What will you take from this into your clinical practice?'
  };
  const ANALYSIS_FOCUS = ['Technical skills', 'Non-technical skills'];

  function emptyDebrief() {
    return { description: { question: '', duration: 3 }, transition: { question: '', duration: 3 }, analysis: [], application: { question: '', points: [], duration: 4 } };
  }

  // Scenarios saved before the Diamond debrief used PEARLS: their reactions
  // question (how it felt) becomes the transition, the summary becomes
  // application, and the PEARLS analysis strategy is dropped. Returns true
  // if anything changed.
  function normaliseDebrief(scenario) {
    const d = scenario && scenario.debrief;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
    let changed = false;
    if ('reactions' in d) { if (!('transition' in d)) d.transition = d.reactions; delete d.reactions; changed = true; }
    if ('summary' in d) { if (!('application' in d)) d.application = d.summary; delete d.summary; changed = true; }
    if (Array.isArray(d.analysis)) {
      for (const a of d.analysis) {
        if (a && typeof a === 'object' && 'strategy' in a) { delete a.strategy; changed = true; }
      }
    }
    if (changed) {
      // Keep the stored order the same as the debrief runs.
      const ordered = {};
      for (const k of ['description', 'transition', 'analysis', 'application']) if (k in d) ordered[k] = d[k];
      for (const k of Object.keys(d)) if (!(k in ordered)) ordered[k] = d[k];
      scenario.debrief = ordered;
    }
    return changed;
  }
  const PREBRIEF_CHECKLIST = ['Introductions and housekeeping', 'Fiction contract', 'Basic assumption', 'Confidentiality', 'Orientation to the simulator and environment'];

  function initialVersion(today, author, change = 'Initial version') {
    return [{ version: '1.0', date: today || todayIso(), author: author || '', change }];
  }

  // Typical timings (10 + 15 + 30 = 55 min, total worked out); no rows.
  function blankScenario({ today, author } = {}) {
    return {
      id: '', code: '', title: '', version: '1.0', lastReviewed: '', lastReviewedBy: '', nextReviewDue: '',
      authors: '', clinicalReviewer: '', educationalReviewer: '', basedOnRealCase: false, realCaseNotes: '',
      overview: { summary: '', targetLearners: '', prerequisites: '', modality: '', location: '', duration: 15, debriefDuration: 30, totalSessionTime: 55 },
      learningOutcomes: { technical: [], nonTechnical: [] },
      patientInfo: {
        demographics: { name: '', age: '', sex: '', weight: '', identifier: '' },
        background: { presentingComplaint: '', history: '', pastMedicalHistory: '', currentMedications: '', allergies: '', socialHistory: '', ice: '' }
      },
      handover: [],
      faculty: { facilitators: [], inScenarioRoles: [] },
      environment: { setup: {}, equipment: [], medications: [] },
      progression: [],
      prebrief: { lead: '', duration: 10, notes: '', checklist: [] },
      debrief: emptyDebrief(),
      aspihMapping: [],
      references: { guidelines: '', evidenceBase: '', preLearning: '', relatedScenarios: '' },
      versionHistory: initialVersion(today, author)
    };
  }

  // Setup structure only: three named, empty phases, the prebrief safety
  // checklist, the Diamond debrief questions and two faculty roles.
  function structureTemplate(opts = {}) {
    const s = blankScenario(opts);
    const phase = (phaseName) => ({
      phaseName, trigger: '', duration: '',
      vitals: { hr: '', rr: '', spo2: '', bp: '', temp: '', gcs: '' },
      patientPresentation: { appearance: '', mood: '', communication: '', keyLines: '' },
      investigations: [], expectedActions: [], cues: []
    });
    s.progression = [phase('Baseline'), phase('Deterioration'), phase('Resolution')];
    s.prebrief.checklist = [...PREBRIEF_CHECKLIST];
    s.debrief.description.question = DIAMOND_QUESTIONS.description;
    s.debrief.transition.question = DIAMOND_QUESTIONS.transition;
    s.debrief.application.question = DIAMOND_QUESTIONS.application;
    s.faculty.facilitators = [
      { role: 'Lead facilitator / debriefer', responsibilities: '', required: 'Essential' },
      { role: 'Simulation technician (control room)', responsibilities: '', required: 'Essential' }
    ];
    return s;
  }

  // A new scenario based on an existing one. The content comes across; the
  // identity, review dates, sign-off and review record don't, every ASPiH
  // standard goes back to "Not reviewed" (its notes are kept to edit), and the
  // version history starts again. Uses the same "(copy)" / "-COPY" naming as
  // duplicating in the Organiser. Attached files are not copied.
  function copyForNewScenario(source, { today, author } = {}) {
    const s = JSON.parse(JSON.stringify(source || {}));
    for (const key of ['id', 'review', 'deletedAt', 'createdAt', 'updatedAt', 'reviewLog']) delete s[key];
    normaliseDebrief(s);
    s.id = '';
    s.title = s.title ? `${s.title} (copy)` : '';
    s.code = s.code ? `${s.code}-COPY` : '';
    s.version = '1.0';
    s.lastReviewed = '';
    s.lastReviewedBy = '';
    s.nextReviewDue = '';
    s.clinicalReviewer = '';
    s.educationalReviewer = '';
    s.aspihMapping = aspihEntries(s.aspihMapping)
      .filter(e => e.saved)
      .map(e => aspihRecord({ domain: e.domain, notes: e.genericEvidence ? '' : e.notes, assessment: 'not-reviewed' }));
    const from = [source?.code, source?.title].filter(Boolean).join(' – ');
    s.versionHistory = initialVersion(today, author, from ? `Created from ${from}.` : 'Initial version');
    return s;
  }

  // --- Search ------------------------------------------------------------

  const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const terms = (query) => fold(query).trim().split(/\s+/).filter(Boolean);

  // Every term appears somewhere in the given fields (case- and accent-insensitive).
  function matchesAll(fields, query) {
    const hay = fields.map(fold).join('\n');
    return terms(query).every(t => hay.includes(t));
  }

  // One search over the whole library. Scenarios are listed once each, with
  // the programmes they belong to (none for unassigned ones); programmes match
  // on their own name and description.
  function searchLibrary(query, scenarios = [], programmes = []) {
    const ts = terms(query);
    if (!ts.length) return { scenarios: [], programmes: [] };
    const seen = new Set();
    const scenarioHits = [];
    for (const s of scenarios) {
      if (!s || seen.has(s.id)) continue;
      if (!matchesAll([s.code, s.title, s.summary, s.targetLearners], query)) continue;
      seen.add(s.id);
      scenarioHits.push({ scenario: s, programmes: programmes.filter(p => Array.isArray(p.scenarioIds) && p.scenarioIds.includes(s.id)) });
    }
    const q = fold(query).trim();
    const rank = (s) => (fold(s.code) === q ? 0 : fold(s.title).startsWith(q) || fold(s.code).startsWith(q) ? 1 : 2);
    scenarioHits.sort((a, b) => rank(a.scenario) - rank(b.scenario) || String(a.scenario.title).localeCompare(String(b.scenario.title)));
    const programmeHits = programmes
      .filter(p => matchesAll([p.name, p.description], query))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { scenarios: scenarioHits, programmes: programmeHits };
  }

  // Split text into [{ text, match }] runs for highlighting the query's terms.
  function highlightRuns(text, query) {
    const src = String(text ?? '');
    const ts = terms(query);
    if (!ts.length || !src) return [{ text: src, match: false }];
    const folded = fold(src);
    // fold() can change length for some characters; fall back to no highlight.
    if (folded.length !== src.length) return [{ text: src, match: false }];
    const hit = new Array(src.length).fill(false);
    for (const t of ts) {
      let i = folded.indexOf(t);
      while (i !== -1) { hit.fill(true, i, i + t.length); i = folded.indexOf(t, i + t.length); }
    }
    const runs = [];
    for (let i = 0; i < src.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.match === hit[i]) last.text += src[i];
      else runs.push({ text: src[i], match: hit[i] });
    }
    return runs;
  }

  return {
    readDate, normaliseDate, formatDate, todayIso, daysBetween,
    REVIEW_SOON_DAYS, reviewStatus,
    REVIEW_OUTCOMES, REVIEW_CYCLES, DEFAULT_REVIEW_CYCLE, MAX_REVIEWER, MAX_REVIEW_NOTES, REVIEW_BUCKETS,
    reviewOutcomeLabel, addMonths, addDays, reviewCycleMonths, reviewBucket, spanText, relativeDate, dueText,
    writtenDate, lastReviewer, reviewRecordProblems, rescheduleProblems, renamePreview, renameProblems,
    FIELDS, fieldLabel,
    durationProblems, sessionMinimum, reviewDateProblems, scenarioProblems, normaliseScenarioDates, friendlyErrors,
    NO_KNOWN_ALLERGIES, allergyState,
    READY_FIELDS, readiness, scenarioState,
    ASPIH_STATES, ASPIH_CRITERIA, LEGACY_ASPIH_EVIDENCE, aspihAssessment, aspihStateLabel, aspihEntries, aspihRecord, normaliseAspih, aspihSummary,
    sessionTiming, phaseSummary, copyPhase,
    SECTIONS, sectionStatus,
    DIAMOND_QUESTIONS, ANALYSIS_FOCUS, normaliseDebrief, PREBRIEF_CHECKLIST, blankScenario, structureTemplate, copyForNewScenario,
    matchesAll, searchLibrary, highlightRuns
  };
});
