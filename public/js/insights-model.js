// Insights: the numbers behind the Insights page, shared by the browser
// (window.insightsModel), the server (require('./public/js/insights-model.js'))
// and the tests. Plain functions over plain data: no DOM, no I/O.
//
//   facts(scenario, rules)       one compact record per scenario, built on
//                                the server so the page never needs every
//                                scenario's full document.
//   summarise(facts, { today })  everything the page draws, from those facts.
//
// Every count is of unique scenarios. Activity is dated by when the work was
// done (a review's own date, a version's date), not when it was typed in.

(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.insightsModel = model;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKS = 52;

  // Short names for the ASPiH standards, in the order rules.ASPIH_CRITERIA
  // lists them. The full wording is kept beside each one.
  const ASPIH_SHORT = [
    'Core values', 'Faculty', 'Simulated participants', 'Needs-based outcomes',
    'Evidence-informed design', 'Prebrief and debrief', 'Equipment and environment', 'Governance'
  ];

  // Total session length bands, in minutes (upper bound inclusive).
  const SESSION_BANDS = [
    { label: '≤ 30', max: 30 },
    { label: '31–60', max: 60 },
    { label: '61–90', max: 90 },
    { label: '91–120', max: 120 },
    { label: '> 120', max: Infinity }
  ];

  // --- Dates (UTC, date-only, like rules.js) --------------------------------

  const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
  const toIso = (d) => d.toISOString().slice(0, 10);
  function addDays(iso, n) {
    const d = toDate(iso);
    d.setUTCDate(d.getUTCDate() + n);
    return toIso(d);
  }
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
  // The Monday that starts the week holding `iso`.
  function weekStart(iso) {
    const day = (toDate(iso).getUTCDay() + 6) % 7; // Monday = 0
    return addDays(iso, -day);
  }
  const isoOf = (value) => {
    const s = String(value || '').slice(0, 10);
    return ISO.test(s) && !Number.isNaN(toDate(s).getTime()) ? s : null;
  };

  // --- People ---------------------------------------------------------------

  // "Dr A Smith, Dr B Jones and C Patel" → three names. Free text, so only
  // the obvious separators are used.
  function splitNames(text) {
    return String(text || '')
      .split(/\s*(?:[,;&\n/]|\band\b)\s*/i)
      .map(s => s.trim())
      .filter(s => s.length > 1 && s.length <= 80);
  }

  // --- Facts ------------------------------------------------------------------

  // One scenario as the Insights page needs it. `rules` is rules.js (passed
  // in so this file has no load order of its own).
  function facts(scenario, rules) {
    const s = scenario || {};
    const readiness = rules.readiness(s);
    const timing = rules.sessionTiming(s);
    const aspih = rules.aspihEntries(s.aspihMapping).filter(e => e.standard).map(e => e.assessment);
    const sections = rules.sectionStatus(s).map(x => x.state);
    const written = rules.writtenDate(s);

    const events = [];
    if (written) events.push({ type: 'written', date: written.iso });
    // Reviews and moved due dates, dated by the review itself.
    for (const e of Array.isArray(s.reviewLog) ? s.reviewLog : []) {
      if (!e || typeof e !== 'object') continue;
      const date = isoOf(rules.normaliseDate(e.date)) || isoOf(e.recordedAt);
      if (!date) continue;
      if (e.type === 'review') events.push({ type: 'review', date, who: String(e.reviewer || '').trim() });
      else if (e.type === 'rescheduled') events.push({ type: 'rescheduled', date });
    }
    // Every dated version after the first is a new version of the scenario.
    const versions = (Array.isArray(s.versionHistory) ? s.versionHistory : [])
      .map(v => isoOf(rules.normaliseDate(v && v.date)))
      .filter(Boolean)
      .sort();
    versions.slice(1).forEach(date => events.push({ type: 'version', date }));

    return {
      id: s.id,
      code: String(s.code || ''),
      title: String(s.title || ''),
      state: rules.scenarioState(s),
      missing: readiness.missing.map(m => m.label),
      modality: String(s.overview?.modality || '').trim(),
      timing: { prebrief: timing.prebrief, run: timing.run, debrief: timing.debrief, total: timing.total },
      aspih,
      sections,
      phases: Array.isArray(s.progression) ? s.progression.length : 0,
      nextReviewDue: String(s.nextReviewDue || ''),
      authors: splitNames(s.authors),
      events
    };
  }

  // --- Summary --------------------------------------------------------------

  const median = (values) => {
    const v = values.filter(n => Number.isFinite(n)).sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
  };

  // Count values case-insensitively, keeping the first spelling seen.
  function tally(values) {
    const map = new Map();
    for (const raw of values) {
      const key = raw.toLowerCase();
      const entry = map.get(key) || { label: raw, count: 0 };
      entry.count++;
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  function summarise(list, { today, rules, sections = rules?.SECTIONS || [], aspihCriteria = rules?.ASPIH_CRITERIA || [] } = {}) {
    const all = Array.isArray(list) ? list : [];
    const total = all.length;
    const pct = (n, of = total) => (of ? Math.round((n / of) * 100) : 0);

    // Readiness
    const states = { ready: 0, incomplete: 0, draft: 0 };
    all.forEach(f => { states[f.state] = (states[f.state] || 0) + 1; });
    const missing = tally(all.flatMap(f => [...new Set(f.missing)]));

    // Reviews: buckets, then when the dated ones fall due over 12 months.
    const buckets = { overdue: 0, due30: 0, due90: 0, undated: 0, current: 0 };
    const thisMonth = today.slice(0, 7);
    const horizon = [];
    for (let i = 0; i < 12; i++) {
      const d = toDate(`${thisMonth}-01`);
      d.setUTCMonth(d.getUTCMonth() + i);
      const iso = toIso(d);
      horizon.push({ month: iso.slice(0, 7), label: MONTHS[d.getUTCMonth()], year: d.getUTCFullYear(), count: 0, soon: daysBetween(today, iso) <= 90 });
    }
    let later = 0;
    for (const f of all) {
      const bucket = rules.reviewBucket(f.nextReviewDue, today);
      buckets[bucket]++;
      if (bucket === 'overdue' || bucket === 'undated') continue;
      const due = rules.readDate(f.nextReviewDue).iso;
      const slot = horizon.find(h => h.month === due.slice(0, 7));
      if (slot) slot.count++;
      else later++;
    }
    const dated = total - buckets.undated;
    const onTrack = dated - buckets.overdue;

    // ASPiH standards, per standard and overall.
    const aspih = aspihCriteria.map((c, i) => {
      const counts = { met: 0, 'needs-work': 0, 'not-applicable': 0, 'not-reviewed': 0 };
      all.forEach(f => { counts[f.aspih[i] || 'not-reviewed']++; });
      return { domain: c.domain, short: ASPIH_SHORT[i] || c.domain, counts };
    });
    const aspihAnswers = aspih.reduce((n, a) => n + total - a.counts['not-reviewed'], 0);
    const aspihMet = aspih.reduce((n, a) => n + a.counts.met, 0);
    const aspihApplicable = aspih.reduce((n, a) => n + total - a.counts['not-applicable'], 0);

    // Editor sections
    const sectionRows = sections.map((sec, i) => {
      const counts = { complete: 0, partial: 0, empty: 0 };
      all.forEach(f => { counts[f.sections[i] || 'empty']++; });
      return { key: sec.key, label: sec.label, required: !!sec.required, counts };
    });

    // Modality
    const modality = tally(all.map(f => f.modality || 'Not stated'));

    // Session shape
    const timing = {
      prebrief: median(all.map(f => f.timing.prebrief)),
      run: median(all.map(f => f.timing.run)),
      debrief: median(all.map(f => f.timing.debrief)),
      total: median(all.map(f => f.timing.total)),
      ratio: median(all.filter(f => f.timing.run > 0 && f.timing.debrief != null).map(f => f.timing.debrief / f.timing.run * 100)),
      bands: SESSION_BANDS.map(b => ({ label: b.label, count: 0 })),
      sessionMinutes: all.reduce((n, f) => n + (f.timing.total || 0), 0),
      runMinutes: all.reduce((n, f) => n + (f.timing.run || 0), 0),
      timed: all.filter(f => f.timing.total != null).length
    };
    for (const f of all) {
      if (f.timing.total == null) continue;
      const i = SESSION_BANDS.findIndex(b => f.timing.total <= b.max);
      timing.bands[i].count++;
    }
    if (timing.ratio != null) timing.ratio = timing.ratio / 100;
    const phases = median(all.map(f => f.phases).filter(n => n > 0));

    // Activity: one slot per week for the last 52 weeks, this week last.
    const lastWeek = weekStart(today);
    const firstWeek = addDays(lastWeek, -(WEEKS - 1) * 7);
    const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: addDays(firstWeek, i * 7), written: 0, review: 0, version: 0, rescheduled: 0, total: 0 }));
    const activity = { written: 0, review: 0, version: 0, rescheduled: 0, total: 0 };
    const reviewers = [];
    for (const f of all) {
      for (const e of f.events) {
        if (e.date < firstWeek || e.date > today) continue;
        const w = weeks[Math.floor(daysBetween(firstWeek, e.date) / 7)];
        if (!w) continue;
        w[e.type]++;
        w.total++;
        activity[e.type]++;
        activity.total++;
        if (e.type === 'review' && e.who) reviewers.push(e.who);
      }
    }
    let peak = null;
    weeks.forEach((w, i) => { if (w.total && (!peak || w.total >= peak.total)) peak = { ...w, index: i }; });
    const months = new Map();
    weeks.forEach(w => {
      const key = w.start.slice(0, 7);
      const m = months.get(key) || { month: key, label: `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, written: 0, review: 0, version: 0, rescheduled: 0, total: 0 };
      ['written', 'review', 'version', 'rescheduled', 'total'].forEach(k => { m[k] += w[k]; });
      months.set(key, m);
    });

    return {
      total,
      states,
      readyPct: pct(states.ready),
      missing,
      reviews: { buckets, horizon, later, dated, onTrack, onTrackPct: pct(onTrack) },
      aspih,
      aspihOverall: { answered: aspihAnswers, possible: total * aspihCriteria.length, met: aspihMet, applicable: aspihApplicable, metPct: pct(aspihMet, aspihApplicable) },
      sections: sectionRows,
      modality,
      timing,
      phases,
      activity: { weeks, totals: activity, peak, months: [...months.values()] },
      people: {
        authors: tally(all.flatMap(f => [...new Set(f.authors)])),
        reviewers: tally(reviewers)
      }
    };
  }

  return { facts, summarise, splitNames, weekStart, ASPIH_SHORT, SESSION_BANDS, WEEKS };
});
