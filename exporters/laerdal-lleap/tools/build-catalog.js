#!/usr/bin/env node
// Builds SimHub's manikin catalogue from an LLEAP installation.
//
//   node exporters/laerdal-lleap/tools/build-catalog.js "<LLEAP>/InstructorApplication"
//
// LLEAP ships, inside its .NET libraries, the table it uses to decide what
// each Laerdal simulator supports (ManikinCapabilities: every setting, which
// models support it, valid values and ranges, defaults) and the English
// labels it shows for them (UnifiedTranslation). This reads both, without
// running anything, and writes:
//
//   public/js/manikin-catalog.js        brand-neutral settings and models for
//                                       the editor, the rules and the server
//   exporters/laerdal-lleap/catalog.json  how each setting maps to Laerdal
//                                       response ids and values, per model
//
// Which SimHub setting maps to which Laerdal response is the SPEC below; all
// support, values, ranges and value labels come from Laerdal's own data. Re-run
// after an LLEAP upgrade to pick up new models or values.

const fs = require('fs');
const path = require('path');
const xml = require('../../xml');

// --- What SimHub exposes ----------------------------------------------------
// One entry per setting. `laerdal` lists candidate mappings in order of
// preference; for each model the first one the model supports is used.
//   id        Laerdal response id (without "Laerdal.Response.")
//   ids       several responses set to the same value (e.g. both lung areas)
//   presets   sound presets from SoundPresets.xml (HEART, LEFTLUNG, ...)
//   vital     read from the phase's observations instead of being typed
//   bp        'sys' | 'dia' (read from the BP observation)
//   byRhythm  the range or values depend on the heart rhythm
const GROUPS = [
  { key: 'cardiac', label: 'Heart' },
  { key: 'breathing', label: 'Breathing' },
  { key: 'airway', label: 'Airway' },
  { key: 'neuro', label: 'Eyes and neurology' },
  { key: 'fluids', label: 'Bleeding, sweat and secretions' },
  { key: 'sounds', label: 'Sounds' },
  { key: 'temperature', label: 'Temperature' },
  { key: 'invasive', label: 'Invasive monitoring' }
];

const SPEC = [
  { key: 'rhythm', label: 'Heart rhythm', group: 'cardiac', primary: true, laerdal: [{ id: 'Ecg.BasicRhythm' }] },
  { key: 'hr', label: 'Heart rate', short: 'HR', group: 'cardiac', unit: 'bpm', vital: 'hr', decimals: 0, laerdal: [{ id: 'Ecg.HeartRate_bpm', byRhythm: true }] },
  { key: 'bpSys', label: 'Systolic BP', short: 'BP sys', group: 'cardiac', unit: 'mmHg', vital: 'bp', bp: 'sys', decimals: 0, laerdal: [{ id: 'BloodPressure.Systolic_mmHg' }] },
  { key: 'bpDia', label: 'Diastolic BP', short: 'BP dia', group: 'cardiac', unit: 'mmHg', vital: 'bp', bp: 'dia', decimals: 0, laerdal: [{ id: 'BloodPressure.Diastolic_mmHg' }] },
  { key: 'pea', label: 'Pulseless electrical activity (PEA)', short: 'PEA', group: 'cardiac', laerdal: [{ id: 'Ecg.PEA' }] },
  { key: 'extrasystole', label: 'Extrasystoles', group: 'cardiac', laerdal: [{ id: 'Ecg.Extrasystole', byRhythm: true }] },
  { key: 'extrasystoleFrequency', label: 'Extrasystole frequency', short: 'Ectopics', group: 'cardiac', unit: '%', decimals: 0, laerdal: [{ id: 'Ecg.ExtrasystoleFrequency' }] },

  { key: 'rr', label: 'Respiratory rate', short: 'RR', group: 'breathing', unit: '/min', vital: 'rr', decimals: 0, laerdal: [{ id: 'Respiration.RR_BreathsPerMinute' }] },
  { key: 'spo2', label: 'SpO₂', short: 'SpO₂', group: 'breathing', unit: '%', vital: 'spo2', decimals: 0, laerdal: [{ id: 'SpO2.Value_Percent' }] },
  { key: 'etco2', label: 'EtCO₂', short: 'EtCO₂', group: 'breathing', primary: true, unit: 'mmHg', decimals: 0, hint: '1 kPa ≈ 7.5 mmHg', laerdal: [{ id: 'etCO2.Value_mmHg' }] },
  { key: 'cyanosisThreshold', label: 'Cyanosis below SpO₂', short: 'Cyanosis below', group: 'breathing', unit: '%', decimals: 0, laerdal: [{ id: 'SpO2.CyanosisThreshold_Percent' }] },
  { key: 'chestRise', label: 'Chest rise', group: 'breathing', laerdal: [{ id: 'Respiration.ChestRise' }] },
  { key: 'breathingPattern', label: 'Breathing pattern', group: 'breathing', laerdal: [{ id: 'Respiration.BreathingPattern' }] },
  { key: 'lungCompliance', label: 'Lung compliance', group: 'breathing', laerdal: [{ id: 'Airway.LungCompliance_Percent' }] },
  { key: 'resistanceLeft', label: 'Airway resistance, left', group: 'breathing', laerdal: [{ id: 'Airway.LungResistanceLeft_Percent' }] },
  { key: 'resistanceRight', label: 'Airway resistance, right', group: 'breathing', laerdal: [{ id: 'Airway.LungResistanceRight_Percent' }] },
  { key: 'pneumothoraxLeft', label: 'Pneumothorax, left', group: 'breathing', laerdal: [{ id: 'Airway.PneumothoraxLeftVer2' }] },
  { key: 'pneumothoraxRight', label: 'Pneumothorax, right', group: 'breathing', laerdal: [{ id: 'Airway.PneumothoraxRightVer2' }] },

  { key: 'tongueEdema', label: 'Tongue oedema', group: 'airway', laerdal: [{ id: 'Airway.TongueEdema_Percent' }] },
  { key: 'tongueFallback', label: 'Tongue fallback', group: 'airway', laerdal: [{ id: 'Airway.TongueFallback' }] },
  { key: 'pharyngealObstruction', label: 'Pharyngeal swelling', group: 'airway', laerdal: [{ id: 'Airway.PharyngealObstruction' }] },
  { key: 'laryngospasm', label: 'Laryngospasm', group: 'airway', laerdal: [{ id: 'Airway.Laryngospasm_Percent' }] },
  { key: 'trismus', label: 'Trismus', group: 'airway', laerdal: [{ id: 'Airway.Trismus' }] },
  { key: 'cervicalMotion', label: 'Decreased neck movement', group: 'airway', laerdal: [{ id: 'Airway.DecreasedCervicalMotion' }] },

  { key: 'pupilLeft', label: 'Pupil, left', group: 'neuro', laerdal: [{ id: 'Eyes.PupilSizeLeft' }] },
  { key: 'pupilRight', label: 'Pupil, right', group: 'neuro', laerdal: [{ id: 'Eyes.PupilSizeRight' }] },
  { key: 'pupilReaction', label: 'Pupils react to light', group: 'neuro', laerdal: [{ id: 'Eyes.LightSensitivity' }] },
  { key: 'eyelids', label: 'Eyelids', group: 'neuro', laerdal: [{ id: 'Eyes.EyelidStatus' }] },
  { key: 'blinking', label: 'Blinking', group: 'neuro', laerdal: [{ id: 'Eyes.BlinkRate' }] },
  { key: 'convulsions', label: 'Convulsions', group: 'neuro', laerdal: [{ id: 'Convulsions.Type' }] },
  { key: 'muscleTone', label: 'Muscle tone', group: 'neuro', laerdal: [{ id: 'MuscleTone.Type' }] },

  { key: 'bleedUpper', label: 'Bleeding, upper port', group: 'fluids', laerdal: [{ id: 'Bleeding.UpperPortEnabled' }] },
  { key: 'bleedUpperType', label: 'Upper port bleed type', group: 'fluids', laerdal: [{ id: 'Bleeding.UpperPortBleedingType' }] },
  { key: 'bleedUpperRate', label: 'Upper port bleed rate', short: 'Upper rate', group: 'fluids', unit: '%', decimals: 0, laerdal: [{ id: 'Bleeding.UpperPortRate_Percent' }] },
  { key: 'bleedLower', label: 'Bleeding, lower port', group: 'fluids', laerdal: [{ id: 'Bleeding.LowerPortEnabled' }] },
  { key: 'bleedLowerType', label: 'Lower port bleed type', group: 'fluids', laerdal: [{ id: 'Bleeding.LowerPortBleedingType' }] },
  { key: 'bleedLowerRate', label: 'Lower port bleed rate', short: 'Lower rate', group: 'fluids', unit: '%', decimals: 0, laerdal: [{ id: 'Bleeding.LowerPortRate_Percent' }] },
  { key: 'sweat', label: 'Sweating', group: 'fluids', laerdal: [{ id: 'Secretions.SweatAmount' }] },
  { key: 'secretionMouth', label: 'Secretions, mouth', group: 'fluids', laerdal: [{ id: 'Secretions.Mouth' }] },
  { key: 'secretionNose', label: 'Secretions, nose', group: 'fluids', laerdal: [{ id: 'Secretions.Nose' }] },
  { key: 'secretionEyes', label: 'Secretions, eyes', group: 'fluids', laerdal: [{ id: 'Secretions.Eyes' }] },
  { key: 'secretionEars', label: 'Secretions, ears', group: 'fluids', laerdal: [{ id: 'Secretions.Ears' }] },
  { key: 'froth', label: 'Frothing at the mouth', group: 'fluids', laerdal: [{ id: 'Secretions.Froth' }] },
  { key: 'urine', label: 'Urine output', group: 'fluids', laerdal: [{ id: 'Secretions.Urine' }] },

  { key: 'heartSound', label: 'Heart sounds', group: 'sounds', laerdal: [{ id: 'Auscultation.Heart.PresetName', presets: 'HEART' }, { id: 'Auscultation.Heart.Whole' }] },
  { key: 'lungLeft', label: 'Lung sounds, left', group: 'sounds', laerdal: [{ id: 'Auscultation.LungLeft.PresetName', presets: 'LEFTLUNG' }, { ids: ['Auscultation.LungLeft.AnteriorWhole', 'Auscultation.LungLeft.PosteriorWhole'] }, { id: 'Auscultation.LungLeft.Whole' }] },
  { key: 'lungRight', label: 'Lung sounds, right', group: 'sounds', laerdal: [{ id: 'Auscultation.LungRight.PresetName', presets: 'RIGHTLUNG' }, { ids: ['Auscultation.LungRight.AnteriorWhole', 'Auscultation.LungRight.PosteriorWhole'] }, { id: 'Auscultation.LungRight.Whole' }] },
  { key: 'bowelSound', label: 'Bowel sounds', group: 'sounds', laerdal: [{ id: 'Auscultation.Bowel.PresetName', presets: 'BOWEL' }, { id: 'Auscultation.Bowel.Whole' }] },

  { key: 'temp', label: 'Core temperature', short: 'Temp', group: 'temperature', unit: '°C', vital: 'temp', decimals: 1, laerdal: [{ id: 'Temp.TBlood_Celcius' }] },
  { key: 'tempPeri', label: 'Peripheral temperature', short: 'T peri', group: 'temperature', unit: '°C', decimals: 1, hint: 'Blank follows the core temperature', laerdal: [{ id: 'Temp.TPeri_Celcius' }] },

  { key: 'cvp', label: 'CVP', group: 'invasive', unit: 'mmHg', decimals: 0, laerdal: [{ id: 'CVP.Value_mmHg' }] },
  { key: 'icp', label: 'ICP', group: 'invasive', unit: 'mmHg', decimals: 0, laerdal: [{ id: 'ICP_mmHg' }] },
  { key: 'papSys', label: 'PAP systolic', short: 'PAP sys', group: 'invasive', unit: 'mmHg', decimals: 0, laerdal: [{ id: 'PAP.Systolic_mmHg' }] },
  { key: 'papDia', label: 'PAP diastolic', short: 'PAP dia', group: 'invasive', unit: 'mmHg', decimals: 0, laerdal: [{ id: 'PAP.Diastolic_mmHg' }] },
  { key: 'wedge', label: 'Wedge pressure', short: 'PCWP', group: 'invasive', unit: 'mmHg', decimals: 0, laerdal: [{ id: 'PAP.Wedge_mmHg' }] },
  { key: 'cardiacOutput', label: 'Cardiac output', short: 'CO', group: 'invasive', unit: 'L/min', decimals: 1, laerdal: [{ id: 'CardiacOutput.Value_LiterPerMinute' }] }
];

// Models offered in SimHub, in LLEAP's names. A theme targets one; for the
// SimMan 3G family it also lists the others it runs on, as LLEAP's own do.
const MODELS = [
  { key: 'SimMan3G', family: 'SimMan3GSpecies' },
  { key: 'SimMan3GMystic', family: 'SimMan3GSpecies' },
  { key: 'SimMan3GTrauma', family: 'SimMan3GSpecies' },
  { key: 'SimMan3GEssential', family: 'SimMan3GSpecies' },
  { key: 'SimMan3GEssentialBleeding', family: 'SimMan3GSpecies' },
  { key: 'SimManALS' },
  { key: 'SimJunior2' },
  { key: 'SimBaby2' },
  { key: 'SimNewB2' },
  { key: 'SimMomManualDelivery' },
  { key: 'SimMomAutomaticDelivery' },
  { key: 'MamaAnne' }
];

// --- Reading LLEAP's libraries ----------------------------------------------

function embeddedXml(dll, rootTag) {
  const b = fs.readFileSync(dll);
  const tag = Buffer.from(rootTag);
  for (let i = b.indexOf(tag); i !== -1; i = b.indexOf(tag, i + 1)) {
    // Each embedded file is preceded by its BOM and a 4-byte length.
    const start = b.lastIndexOf(Buffer.from([0xef, 0xbb, 0xbf, 0x3c, 0x3f, 0x78, 0x6d, 0x6c]), i);
    if (start < 4 || i - start > 400) continue;
    const len = b.readUInt32LE(start - 4);
    if (len > 0 && start + len <= b.length) {
      const text = b.subarray(start, start + len);
      if (/DataVersion="\d+"/.test(text.subarray(0, 600).toString()) && text.includes(Buffer.from('<Responses>'))) return text;
    }
  }
  throw new Error(`No ${rootTag} table found in ${dll}`);
}

// .NET .resources string tables (name → value).
function dotnetStrings(dll) {
  const b = fs.readFileSync(dll);
  const r7 = (i) => { let v = 0, s = 0, x; do { x = b[i++]; v |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return [v, i]; };
  const out = {};
  for (let p = b.indexOf(Buffer.from([0xce, 0xca, 0xef, 0xbe])); p !== -1; p = b.indexOf(Buffer.from([0xce, 0xca, 0xef, 0xbe]), p + 4)) {
    try {
      let i = p + 8;
      const skip = b.readInt32LE(p + 8); i = p + 12 + skip;
      const n = b.readInt32LE(i + 4), ntypes = b.readInt32LE(i + 8); i += 12;
      for (let t = 0; t < ntypes; t++) { let l; [l, i] = r7(i); i += l; }
      while ((i - p) % 8) i++;
      i += 4 * n;
      const pos = []; for (let k = 0; k < n; k++) pos.push(b.readInt32LE(i + 4 * k));
      i += 4 * n;
      const dataOff = b.readInt32LE(i); i += 4;
      const names = i;
      for (const np of pos) {
        let j = names + np, l;
        [l, j] = r7(j);
        const name = b.subarray(j, j + l).toString('utf16le'); j += l;
        let k = p + dataOff + b.readInt32LE(j), code;
        [code, k] = r7(k);
        if (code === 1) { [l, k] = r7(k); out[name] = b.subarray(k, k + l).toString('utf8'); }
      }
    } catch { /* not a string table */ }
  }
  return out;
}

// --- Helpers over the capability table --------------------------------------

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function build(dir) {
  const capPath = path.join(dir, 'ManikinCapabilitiesHelperCsNet.dll');
  const trPath = path.join(dir, 'UnifiedTranslation.dll');
  const cap = xml.parse(embeddedXml(capPath, '<AA:ManikinCapabilities'));
  const tr = dotnetStrings(trPath);
  const presetsXml = xml.parse(fs.readFileSync(path.join(__dirname, '..', 'template', 'SoundPresets.xml')));
  const presets = {};
  for (const p of xml.kids(xml.kid(presetsXml, 'Presets'))) (presets[p.attrs.myType] ||= []).push(p.attrs.presetName);

  const groups = {};
  for (const g of xml.kids(cap, 'ManikinGroup')) groups[g.attrs.Name] = xml.kids(g, 'Manikin').map(m => xml.textOf(m).trim());
  const membersOf = (name) => groups[name] ? groups[name].flatMap(membersOf) : [name];
  const inGroup = (model, name) => membersOf(name).includes(model);
  const responses = {};
  for (const r of xml.kids(xml.kid(cap, 'Responses'), 'Response')) responses[r.attrs.Id.replace('Laerdal.Response.', '')] = r;

  const supported = (r, model) => {
    const on = xml.kids(xml.kid(r, 'SupportedOn'), 'Manikin').map(m => m.attrs.Name);
    return !on.length || on.some(n => inGroup(model, n));
  };
  // The Settings element that applies to `model`: its own override, else a
  // group's, else the general one.
  const settingsFor = (holder, model) => {
    const specific = xml.kids(holder, 'ManikinSpecificSettings');
    const own = specific.find(s => s.attrs.Manikin === model) || specific.find(s => inGroup(model, s.attrs.Manikin));
    return xml.kid(own || holder, 'Settings');
  };
  const optional = (r, model) => xml.kids(xml.kid(r, 'OptionalOn'), 'Manikin').filter(m => inGroup(model, m.attrs.Name)).map(m => xml.textOf(xml.kid(m, 'FeatureName')).trim());
  const numericRange = (s) => { const n = xml.kid(s, 'NumericRange'); return n ? { min: Number(n.attrs.Min), max: Number(n.attrs.Max) } : null; };

  const labelOf = (id, r, value) => {
    const map = xml.kids(xml.kid(r, 'EnumToNumericMap'), 'Mapping').find(m => m.attrs.Name === value);
    if (map) return tr[`Laerdal.Response.${id}_Mapping_${value}`] || (/^\d+$/.test(value) ? `${value}%` : value.charAt(0) + value.slice(1).toLowerCase());
    if (value === 'true' || value === 'false') return value === 'true' ? 'On' : 'Off';
    return tr[`${r.attrs.DataType}_${value}`] || value;
  };

  // Resolve one setting for one model → { mapping, kind, choices | range }.
  const resolve = (spec, model) => {
    for (const cand of spec.laerdal) {
      const ids = cand.ids || [cand.id];
      const rs = ids.map(id => responses[id]);
      if (rs.some(r => !r) ) { console.warn(`! ${spec.key}: unknown response ${ids.join(', ')}`); continue; }
      if (!rs.every(r => supported(r, model))) continue;
      const r = rs[0], id = ids[0];
      const type = r.attrs.DataType;
      const holder = xml.kid(r, 'DependentSettingsGroup') ? xml.path(r, 'DependentSettingsGroup', 'DependentSettings') : r;
      const s = settingsFor(holder, model);
      const out = { ids: ids.map(i => `Laerdal.Response.${i}`), optional: optional(r, model) };
      // The model's default value leads its list ("Normal", "Off", "None").
      const def = s?.attrs.Default;
      // Per-rhythm range or values, where they differ from the general ones.
      const rhythmDependent = () => {
        const by = {};
        if (!cand.byRhythm || !xml.kid(r, 'DependentSettingsGroup')) return by;
        for (const dep of xml.kids(xml.kid(r, 'DependentSettingsGroup'), 'DependentSettings')) {
          if (!dep.attrs.DependentValue) continue;
          const ds = settingsFor(dep, model);
          const rr = numericRange(ds);
          const vals = xml.kids(xml.kid(ds, 'EnumRange'), 'ValidEnumValue').map(v => slug(xml.textOf(v).trim()));
          if (rr && (rr.min !== out.min || rr.max !== out.max)) by[slug(dep.attrs.DependentValue)] = rr;
          else if (vals.length && out.choices && vals.length !== out.choices.length) by[slug(dep.attrs.DependentValue)] = { choices: vals };
        }
        return by;
      };
      const defaultFirst = (list) => [...list].sort((a, b) => (b.vendor === def || b.vendorName === def) - (a.vendor === def || a.vendorName === def));
      if (cand.presets) {
        out.kind = 'choice';
        out.choices = presets[cand.presets].map(name => ({ value: slug(name), label: name, vendor: name }));
        return out;
      }
      const mapping = xml.kids(xml.kid(r, 'EnumToNumericMap'), 'Mapping');
      const valid = xml.kids(xml.kid(s, 'EnumRange'), 'ValidEnumValue').map(v => xml.textOf(v).trim());
      if (mapping.length) {
        out.kind = 'choice';
        out.choices = defaultFirst(valid.map(v => ({ value: slug(v), label: labelOf(id, r, v), vendor: mapping.find(m => m.attrs.Name === v).attrs.MapsTo, vendorName: v })))
          .map(({ vendorName, ...c }) => c);
        return out;
      }
      if (type === 'Bool') { out.kind = 'toggle'; return out; }
      if (/Enum$/.test(type)) {
        // Every enum value when the table doesn't narrow it for this model.
        const all = valid.length ? valid : Object.keys(tr).filter(k => k.startsWith(`${type}_`) && !k.endsWith('_Short')).map(k => k.slice(type.length + 1)).filter(v => v !== 'UNSET');
        out.kind = 'choice';
        out.choices = defaultFirst([...new Set(all)].map(v => ({ value: slug(v), label: labelOf(id, r, v), vendor: v })));
        out.byRhythm = rhythmDependent();
        return out;
      }
      out.kind = 'number';
      out.integer = type === 'Integer';
      const range = numericRange(s);
      if (range) Object.assign(out, range);
      out.byRhythm = rhythmDependent();
      return out;
    }
    return null;
  };

  const catalog = { source: {}, groups: GROUPS, models: [], params: [] };
  const vendor = { source: {}, models: {}, params: {} };
  const dataVersion = cap.attrs.DataVersion;
  catalog.source = vendor.source = { from: 'Laerdal LLEAP ManikinCapabilities', dataVersion, built: new Date().toISOString().slice(0, 10) };

  for (const m of MODELS) {
    const label = tr[`ManikinNameEnum_${m.key}`] || m.key;
    catalog.models.push({ key: m.key, label, brand: 'laerdal' });
    vendor.models[m.key] = { targeted: m.key, allowed: m.family ? membersOf(m.family).filter(k => k !== m.key) : [] };
  }

  for (const spec of SPEC) {
    const p = { key: spec.key, label: spec.label, group: spec.group };
    for (const k of ['short', 'unit', 'vital', 'bp', 'decimals', 'hint', 'primary']) if (spec[k] !== undefined) p[k] = spec[k];
    p.support = {};
    vendor.params[spec.key] = {};
    for (const m of MODELS) {
      const res = resolve(spec, m.key);
      if (!res) continue;
      const ui = { kind: res.kind };
      if (res.choices) ui.choices = res.choices.map(({ value, label }) => ({ value, label }));
      for (const k of ['min', 'max', 'integer', 'byRhythm']) if (res[k] !== undefined && !(k === 'byRhythm' && !Object.keys(res[k]).length)) ui[k] = res[k];
      if (res.optional.length) ui.optional = res.optional;
      p.support[m.key] = ui;
      vendor.params[spec.key][m.key] = { ids: res.ids, ...(res.choices ? { values: Object.fromEntries(res.choices.map(c => [c.value, c.vendor])) } : {}) };
    }
    if (!Object.keys(p.support).length) console.warn(`! ${spec.key}: no model supports it`);
    catalog.params.push(p);
  }
  return { catalog, vendor };
}

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(path.join(dir, 'ManikinCapabilitiesHelperCsNet.dll'))) {
    console.error('Usage: build-catalog.js "<LLEAP install>/InstructorApplication"');
    process.exit(1);
  }
  const { catalog, vendor } = build(dir);
  const root = path.join(__dirname, '..', '..', '..');
  const header = `// Generated by exporters/laerdal-lleap/tools/build-catalog.js from Laerdal LLEAP
// (ManikinCapabilities data version ${catalog.source.dataVersion}). Do not edit by hand: re-run the tool.
// Which simulator models SimHub offers, and for each manikin setting which
// models support it, with its values (labels as LLEAP shows them) or range.
`;
  fs.writeFileSync(path.join(root, 'public/js/manikin-catalog.js'), `${header}
(function (root, data) {
  if (typeof module === 'object' && module.exports) module.exports = data;
  else root.simManikinCatalog = data;
})(typeof self !== 'undefined' ? self : this, ${JSON.stringify(catalog)});
`);
  fs.writeFileSync(path.join(__dirname, '..', 'catalog.json'), JSON.stringify(vendor, null, 1) + '\n');
  console.log(`${catalog.models.length} models, ${catalog.params.length} settings, data version ${catalog.source.dataVersion}`);
}

module.exports = { build, SPEC, MODELS };
