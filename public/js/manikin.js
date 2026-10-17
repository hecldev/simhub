// Manikin programming shared by the browser (window.simManikin), the server
// (require('./public/js/manikin.js')), the exporters and the tests. Plain
// functions over plain data: no DOM, no I/O.
//
// The model is brand-neutral. Each phase of a scenario is one patient state
// the operator can apply on the manikin; its values come from two places so
// nothing is entered twice:
//   phase.vitals          HR, RR, SpO₂, BP and temperature, as written for
//                         the faculty brief (free text, e.g. "125/80").
//   phase.manikin         everything else the manikin needs (rhythm, EtCO₂,
//                         airway, eyes, sounds, trend time, operator notes…),
//                         as typed values: choices as short codes
//                         ("sinus-ischaemia"), switches as true/false,
//                         numbers as numbers.
// Values left blank carry forward from the previous phase, so each exported
// state is complete and the operator can jump between phases in any order.
//
// Which settings exist, which simulator models support them, and their
// values and ranges come from the generated catalogue (manikin-catalog.js,
// built from the manufacturer's own capability data). Exporters
// (exporters/<brand>/) translate the neutral keys to the vendor's ids.

(function (root, factory) {
  const catalog = typeof module === 'object' && module.exports ? require('./manikin-catalog.js') : root.simManikinCatalog;
  const manikin = factory(catalog);
  if (typeof module === 'object' && module.exports) module.exports = manikin;
  else root.simManikin = manikin;
})(typeof self !== 'undefined' ? self : this, function (catalog) {

  const MODELS = catalog.models;
  const DEFAULT_MODEL = 'SimMan3G';
  const GROUPS = catalog.groups;
  const PARAMS = catalog.params;
  const PARAM = Object.fromEntries(PARAMS.map(p => [p.key, p]));
  // Settings typed in the Manikin panel (not read from the observations).
  const SETTINGS = PARAMS.filter(p => !p.vital);

  // How long the manikin takes to move to a phase's values. 0 = at once.
  const TREND_CHOICES = [0, 30, 60, 120, 180, 300, 600, 900];
  const MAX_TREND_SECONDS = 3600;

  function trendLabel(seconds) {
    const s = Number(seconds) || 0;
    if (s <= 0) return 'Immediately';
    if (s < 60) return `Over ${s} s`;
    const m = s / 60;
    return `Over ${Number.isInteger(m) ? m : m.toFixed(1)} min`;
  }

  function modelInfo(key) {
    return MODELS.find(m => m.key === key) || null;
  }

  function modelLabel(key) {
    return modelInfo(key)?.label || String(key || '');
  }

  // How `model` supports a setting: { kind, choices?, min?, max?, byRhythm? },
  // or null when it doesn't.
  function support(key, model) {
    return PARAM[key]?.support?.[model] || null;
  }

  function choicesFor(key, model) {
    return support(key, model)?.choices || [];
  }

  // Every choice any model offers for a setting (first label wins).
  function allChoices(key) {
    const seen = new Map();
    for (const s of Object.values(PARAM[key]?.support || {})) {
      for (const c of s.choices || []) if (!seen.has(c.value)) seen.set(c.value, c);
    }
    return [...seen.values()];
  }

  function kindOf(key) {
    const s = Object.values(PARAM[key]?.support || {})[0];
    return s ? s.kind : 'number';
  }

  // The label for a stored value, preferring the model's own wording.
  function valueLabel(key, value, model = null) {
    if (value === undefined || value === null || value === '') return '';
    const kind = kindOf(key);
    if (kind === 'toggle') return value === true ? 'On' : value === false ? 'Off' : String(value);
    if (kind === 'choice') {
      return (model && choicesFor(key, model).find(c => c.value === value)?.label)
        || allChoices(key).find(c => c.value === value)?.label || String(value);
    }
    const p = PARAM[key];
    return `${value}${p.unit ? ` ${p.unit}` : ''}`;
  }

  // The widest range any model accepts (what the schema allows).
  function overallRange(key) {
    const ranges = Object.values(PARAM[key]?.support || {}).filter(s => s.min !== undefined);
    if (!ranges.length) return null;
    return { min: Math.min(...ranges.map(r => r.min)), max: Math.max(...ranges.map(r => r.max)) };
  }

  // --- Reading observations ---------------------------------------------

  // A whole observation must be a plain number ("110", "37.2", "91%",
  // "110 bpm"); anything else ("A / 15", "unrecordable", "90s") can't drive a
  // manikin and is reported, never guessed at.
  function readNumber(raw, unitPattern) {
    const s = String(raw ?? '').trim();
    if (!s) return { state: 'blank' };
    const m = new RegExp(`^(-?\\d+(?:[.,]\\d+)?)\\s*(?:${unitPattern})?$`, 'i').exec(s);
    if (!m) return { state: 'invalid', raw: s };
    return { state: 'ok', value: parseFloat(m[1].replace(',', '.')) };
  }

  // "125/80", "125 / 80 mmHg". A systolic alone ("90") gives no diastolic.
  function readBp(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return { state: 'blank' };
    const m = /^(\d{1,3})\s*(?:\/\s*(\d{1,3}))?\s*(?:mm\s*hg)?$/i.exec(s);
    if (!m) return { state: 'invalid', raw: s };
    return { state: 'ok', sys: Number(m[1]), dia: m[2] === undefined ? null : Number(m[2]) };
  }

  const VITAL_UNITS = { hr: 'bpm|/min', rr: '/min|bpm|breaths/min', spo2: '%', temp: '°c|°|c' };

  // The values a phase sets itself (no carry-forward), checked against the
  // model. Returns { values, problems: [{ key, level, message }] }. A setting
  // the model doesn't have is a warning and is left out of `values`.
  function ownValues(phase, model = DEFAULT_MODEL) {
    const values = {};
    const problems = [];
    const error = (key, message) => problems.push({ key, level: 'error', message });
    const v = phase?.vitals || {};
    for (const key of ['hr', 'rr', 'spo2', 'temp']) {
      const r = readNumber(v[key], VITAL_UNITS[key]);
      if (r.state === 'ok') values[key] = r.value;
      else if (r.state === 'invalid') error(key, `${PARAM[key].label} “${r.raw}” isn't a number the manikin can use.`);
    }
    const bp = readBp(v.bp);
    if (bp.state === 'ok') {
      values.bpSys = bp.sys;
      if (bp.dia !== null) values.bpDia = bp.dia;
      else error('bpDia', `BP “${String(v.bp).trim()}” has no diastolic. Write it as systolic/diastolic, e.g. 120/80.`);
    } else if (bp.state === 'invalid') {
      error('bpSys', `BP “${bp.raw}” isn't a reading the manikin can use. Write it as systolic/diastolic, e.g. 120/80.`);
    }

    const settings = phase?.manikin?.settings || {};
    for (const p of SETTINGS) {
      const raw = settings[p.key];
      if (raw === undefined || raw === null || raw === '') continue;
      const kind = kindOf(p.key);
      if (kind === 'toggle') {
        if (typeof raw === 'boolean') values[p.key] = raw;
        else error(p.key, `${p.label} must be on or off.`);
      } else if (kind === 'choice') {
        if (allChoices(p.key).some(c => c.value === raw)) values[p.key] = raw;
        else error(p.key, `${p.label} “${raw}” isn't a value SimHub knows.`);
      } else {
        const n = typeof raw === 'number' ? raw : readNumber(raw, '').value;
        if (Number.isFinite(n)) values[p.key] = n;
        else error(p.key, `${p.label} “${raw}” isn't a number.`);
      }
    }

    // Against the model: supported at all, a value it offers, in its range.
    const name = modelLabel(model);
    for (const key of Object.keys(values)) {
      const p = PARAM[key];
      const s = support(key, model);
      if (!s) {
        problems.push({ key, level: 'warning', message: `${p.label} isn't available on ${name}, so it won't be sent.` });
        delete values[key];
      } else if (s.kind === 'choice' && !s.choices.some(c => c.value === values[key])) {
        error(key, `${p.label} “${valueLabel(key, values[key])}” isn't available on ${name}.`);
        delete values[key];
      } else if (s.kind === 'number' && s.min !== undefined && (values[key] < s.min || values[key] > s.max)) {
        error(key, `${p.label} ${values[key]}${p.unit ? ` ${p.unit}` : ''} is outside what ${name} accepts (${s.min}–${s.max}).`);
        delete values[key];
      }
    }
    if (values.bpSys !== undefined && values.bpDia !== undefined && values.bpDia >= values.bpSys) {
      error('bpDia', `Diastolic BP (${values.bpDia}) must be lower than systolic (${values.bpSys}).`);
    }
    if (values.papSys !== undefined && values.papDia !== undefined && values.papDia >= values.papSys) {
      error('papDia', `PAP diastolic (${values.papDia}) must be lower than systolic (${values.papSys}).`);
    }
    return { values, problems };
  }

  // Every phase as a complete manikin state: own values, then values carried
  // from earlier phases. Each state records which keys were carried.
  function states(scenario) {
    const model = settings(scenario).model;
    const phases = Array.isArray(scenario?.progression) ? scenario.progression : [];
    let carried = {};
    return phases.map((phase, i) => {
      const { values: own, problems } = ownValues(phase, model);
      const values = { ...carried, ...own };
      // Values SimHub fills in, with the reason shown beside them.
      const derived = {};
      // Peripheral temperature follows core unless set in this or an earlier phase.
      if (own.tempPeri === undefined && carried.tempPeri === undefined && values.temp !== undefined && support('tempPeri', model)) {
        values.tempPeri = values.temp;
        derived.tempPeri = 'follows core';
      }
      // The rhythm can fix a value (VF: heart rate 0), narrow its range
      // (complete heart block: 10–50 bpm) or its options (no extrasystoles in
      // AF). A single possibility is set for the author; anything else that
      // doesn't fit is reported.
      const rhythmName = values.rhythm ? valueLabel('rhythm', values.rhythm, model) : '';
      for (const key of Object.keys(values)) {
        const dep = values.rhythm && support(key, model)?.byRhythm?.[values.rhythm];
        if (!dep) continue;
        const p = PARAM[key];
        const from = own[key] === undefined ? ' (carried from an earlier phase)' : '';
        if (dep.min !== undefined) {
          if (dep.min === dep.max) {
            if (values[key] !== dep.min) { values[key] = dep.min; derived[key] = 'set by rhythm'; }
          } else if (values[key] < dep.min || values[key] > dep.max) {
            problems.push({ key, level: 'error', message: `${p.label} ${values[key]}${p.unit ? ` ${p.unit}` : ''}${from} is outside what ${modelLabel(model)} accepts with ${rhythmName} (${dep.min}–${dep.max}). Set it for this phase.` });
          }
        } else if (dep.choices && !dep.choices.includes(values[key])) {
          if (dep.choices.length === 1) { values[key] = dep.choices[0]; derived[key] = 'set by rhythm'; }
          else problems.push({ key, level: 'error', message: `${p.label} “${valueLabel(key, values[key], model)}”${from} isn't available with ${rhythmName}.` });
        }
      }
      const carriedKeys = Object.keys(values).filter(k => own[k] === undefined && !derived[k]);
      carried = { ...carried, ...own };
      const m = phase?.manikin || {};
      const trend = Number.isInteger(m.trendSeconds) ? m.trendSeconds : 0;
      return {
        index: i,
        name: String(phase?.phaseName || '').trim() || `Phase ${i + 1}`,
        values,
        own,
        carriedKeys,
        derived,
        trendSeconds: Math.min(Math.max(trend, 0), MAX_TREND_SECONDS),
        notes: String(m.notes || ''),
        problems
      };
    });
  }

  // What stops or weakens an export, in plain language. `level` is 'error'
  // (export refused) or 'warning' (exports, but check it).
  function exportProblems(scenario) {
    const out = [];
    const model = scenario?.manikin?.model;
    if (model && !modelInfo(model)) {
      out.push({ level: 'error', phase: null, message: `“${model}” isn't a simulator SimHub can export to.` });
    }
    const list = states(scenario);
    if (!list.length) {
      out.push({ level: 'error', phase: null, message: 'Add at least one phase in Scenario progression: each phase becomes a patient state on the manikin.' });
      return out;
    }
    list.forEach(s => {
      s.problems.forEach(p => out.push({ level: p.level, phase: s.index, key: p.key, message: `${s.name}: ${p.message}` }));
    });
    const first = list[0];
    const core = ['rhythm', 'hr', 'bpSys', 'rr', 'spo2'].filter(k => first.values[k] === undefined && !first.problems.some(p => p.key === k));
    if (core.length) {
      const name = (k) => ({ rhythm: 'heart rhythm', hr: 'heart rate', bpSys: 'BP', rr: 'respiratory rate', spo2: 'SpO₂' })[k];
      out.push({ level: 'warning', phase: 0, message: `${first.name} doesn't set ${core.map(name).join(', ')}. The manikin starts from its defaults for these.` });
    }
    return out;
  }

  // Scenario-level settings with defaults filled in.
  function settings(scenario) {
    const m = scenario?.manikin || {};
    return { model: modelInfo(m.model) ? m.model : DEFAULT_MODEL };
  }

  // Phase-by-phase differences between two scenarios (e.g. two versions),
  // over the complete states. [{ phase, name, changes: [{ key, label, from, to }] }]
  function compare(before, after) {
    const a = states(before), b = states(after);
    const modelA = settings(before).model, modelB = settings(after).model;
    const out = [];
    if (modelA !== modelB) out.push({ phase: null, name: 'Simulator', changes: [{ key: 'model', label: 'Simulator', from: modelLabel(modelA), to: modelLabel(modelB) }] });
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i], y = b[i];
      if (!x || !y) {
        out.push({ phase: i, name: (y || x).name, added: !x, removed: !y, changes: [] });
        continue;
      }
      const changes = [];
      if (x.name !== y.name) changes.push({ key: 'name', label: 'Phase name', from: x.name, to: y.name });
      for (const p of PARAMS) {
        if (x.values[p.key] !== y.values[p.key]) {
          changes.push({ key: p.key, label: p.label, from: valueLabel(p.key, x.values[p.key], modelA) || '—', to: valueLabel(p.key, y.values[p.key], modelB) || '—' });
        }
      }
      if (x.trendSeconds !== y.trendSeconds) changes.push({ key: 'trend', label: 'Values change', from: trendLabel(x.trendSeconds), to: trendLabel(y.trendSeconds) });
      if (x.notes !== y.notes) changes.push({ key: 'notes', label: 'Operator notes', from: x.notes || '—', to: y.notes || '—' });
      if (changes.length) out.push({ phase: i, name: y.name, changes });
    }
    return out;
  }

  return {
    SOURCE: catalog.source, MODELS, DEFAULT_MODEL, GROUPS, PARAMS, PARAM, SETTINGS, TREND_CHOICES, MAX_TREND_SECONDS,
    trendLabel, modelInfo, modelLabel, support, choicesFor, allChoices, kindOf, valueLabel, overallRange,
    readNumber, readBp, ownValues, states, exportProblems, settings, compare
  };
});
