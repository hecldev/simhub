// Unit tests for manikin programming and the Laerdal LLEAP exporter:
// reading observations, carry-forward between phases, export checks, the
// .thx package (ZIP and XML) and importing it back. No server needed:
// `npm run test:unit`. If sample themes are present in "LEEAP files/"
// (not committed), they are imported and re-exported too.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const manikin = require('./public/js/manikin.js');
const lleap = require('./exporters/laerdal-lleap');
const { createZip, readZip } = require('./exporters/zip');
const xml = require('./exporters/xml');
const { validateScenario } = require('./scenario-schema');

const phase = (name, vitals, m) => ({ phaseName: name, vitals, ...(m ? { manikin: m } : {}) });

const SCENARIO = {
  code: 'TEST-PE-01',
  title: 'Pulmonary embolism — test',
  version: '1.2',
  overview: { summary: 'A test.', targetLearners: 'FY1', duration: 15, debriefDuration: 20 },
  patientInfo: {
    demographics: { name: 'Sam Test', age: '42 yrs', sex: 'Female', weight: '70 kg' },
    background: { presentingComplaint: 'Breathless', pastMedicalHistory: 'None', allergies: 'Penicillin' }
  },
  handover: [{ role: 'FY1', situation: 'S', background: 'B', assessment: 'A', recommendation: 'R' }],
  learningOutcomes: { technical: [{ id: 1, outcome: 'Recognise PE', mapping: '' }], nonTechnical: [{ id: 1, outcome: 'Escalate', mapping: '' }] },
  environment: { equipment: [{ category: 'Airway', item: 'NRB mask', qty: '1' }], medications: [{ drug: 'Heparin', route: 'IV', strength: '5000 units', notes: '' }] },
  progression: [
    phase('Phase 1 - Baseline', { hr: '110', rr: '24', spo2: '91%', bp: '125/80', temp: '37.2', gcs: 'A / 15' }, { trendSeconds: 0, notes: 'Patient anxious', settings: { rhythm: 'sinus', etco2: 30 } }),
    phase('Phase 2 - Deterioration', { hr: '130', rr: '32', spo2: '85', bp: '95/60', temp: '' }, { trendSeconds: 120, notes: '', settings: {} }),
    phase('Phase 3 - Arrest', { hr: '', rr: '0', spo2: '', bp: '', temp: '' }, { trendSeconds: 0, notes: '', settings: { rhythm: 'vf' } })
  ],
  manikin: { model: 'SimMan3G' }
};

test('observations: plain numbers are read, anything else is reported', () => {
  assert.equal(manikin.readNumber('110', 'bpm').value, 110);
  assert.equal(manikin.readNumber('91%', '%').value, 91);
  assert.equal(manikin.readNumber('37,5', '°c').value, 37.5);
  assert.equal(manikin.readNumber('', '').state, 'blank');
  assert.equal(manikin.readNumber('A / 15', '').state, 'invalid');
  assert.equal(manikin.readNumber('90s', '').state, 'invalid');
  assert.deepEqual(manikin.readBp('125 / 80 mmHg'), { state: 'ok', sys: 125, dia: 80 });
  assert.equal(manikin.readBp('90').dia, null);
  assert.equal(manikin.readBp('low').state, 'invalid');
});

test('phase values: problems name the field; diastolic must be below systolic', () => {
  const r = manikin.ownValues(phase('P', { hr: 'fast', bp: '80/120', spo2: '120' }));
  const keys = r.problems.map(p => p.key);
  assert.ok(keys.includes('hr'));
  assert.ok(keys.includes('spo2'), 'out of range');
  assert.ok(keys.includes('bpDia'), 'diastolic above systolic');
  assert.equal(r.values.hr, undefined);
});

test('states: blanks carry forward, so every phase is a complete state', () => {
  const [p1, p2, p3] = manikin.states(SCENARIO);
  assert.equal(p1.values.rhythm, 'sinus');
  assert.equal(p1.values.tempPeri, 37.2, 'peripheral follows core');
  assert.equal(p2.values.rhythm, 'sinus');
  assert.equal(p2.values.temp, 37.2);
  assert.ok(p2.carriedKeys.includes('rhythm'));
  assert.ok(!p2.carriedKeys.includes('hr'));
  assert.equal(p2.trendSeconds, 120);
  assert.equal(p3.values.rhythm, 'vf');
  assert.equal(p3.values.rr, 0);
  assert.equal(p3.values.rr, 0);
  assert.equal(p3.values.bpSys, 95, 'carried from P2');
  assert.equal(p3.values.hr, 0, 'VF fixes the heart rate at 0, as LLEAP requires');
  assert.equal(p3.derived.hr, 'set by rhythm');
  assert.ok(!p3.carriedKeys.includes('hr'));
  assert.equal(p1.derived.tempPeri, 'follows core');
});

test('export check: errors block, missing basics in phase 1 warn', () => {
  assert.deepEqual(manikin.exportProblems(SCENARIO), []);
  const noPhases = manikin.exportProblems({ ...SCENARIO, progression: [] });
  assert.equal(noPhases[0].level, 'error');
  const bad = JSON.parse(JSON.stringify(SCENARIO));
  bad.progression[1].vitals.bp = 'low';
  assert.equal(manikin.exportProblems(bad)[0].level, 'error');
  assert.match(manikin.exportProblems(bad)[0].message, /Phase 2 - Deterioration: BP “low”/);
  const bare = { progression: [phase('Only', { hr: '80' })] };
  const w = manikin.exportProblems(bare);
  assert.equal(w.length, 1);
  assert.equal(w[0].level, 'warning');
  assert.match(w[0].message, /heart rhythm, BP, respiratory rate, SpO₂/);
  assert.match(w[0].message, /starts from its defaults/);
});

test('schema: manikin fields validate; unknown settings and values are refused', () => {
  assert.deepEqual(validateScenario(SCENARIO), []);
  const bad = JSON.parse(JSON.stringify(SCENARIO));
  bad.progression[0].manikin.settings.rhythm = 'torsades-made-up';
  bad.progression[0].manikin.settings.pupils = 'dilated';
  bad.progression[0].manikin.trendSeconds = -5;
  bad.manikin.model = 'Robot';
  const paths = validateScenario(bad).map(e => e.path);
  assert.ok(paths.includes('progression[0].manikin.settings.rhythm'));
  assert.ok(paths.includes('progression[0].manikin.settings.pupils'));
  assert.ok(paths.includes('progression[0].manikin.trendSeconds'));
  assert.ok(paths.includes('manikin.model'));
});

test('compare: lists only what changed, phase by phase', () => {
  const after = JSON.parse(JSON.stringify(SCENARIO));
  after.progression[0].vitals.hr = '120';
  after.progression[1].manikin.trendSeconds = 300;
  const diff = manikin.compare(SCENARIO, after);
  assert.equal(diff.length, 2);
  assert.deepEqual(diff[0].changes.map(c => c.key), ['hr']);
  assert.equal(diff[0].changes[0].to, '120 bpm');
  assert.deepEqual(diff[1].changes.map(c => c.key), ['trend'], 'P2 sets its own HR, so only its trend changed');
});

test('zip: round trip keeps names and bytes; damage is detected', () => {
  const entries = [{ name: 'a.xml', data: '<a/>' }, { name: 'Labs/Ünïcode chart.pdf', data: Buffer.from('%PDF-1.4 test') }, { name: 'empty.txt', data: '' }];
  const zip = createZip(entries);
  const back = readZip(zip);
  assert.deepEqual(back.map(e => e.name), entries.map(e => e.name));
  assert.equal(back[1].data.toString(), '%PDF-1.4 test');
  const broken = Buffer.from(zip);
  broken[40] ^= 0xff;
  assert.throws(() => readZip(broken));
  assert.throws(() => createZip([{ name: '../evil', data: 'x' }]));
  assert.throws(() => readZip(Buffer.from('not a zip at all, honestly')));
});

test('xml: escaping round-trips through the parser', () => {
  const s = xml.el('A:Root', { 'xmlns:A': 'urn:x', note: 'a "b" <c> & d\nline' }, xml.el('Child', null, xml.text('x < y & z')));
  const doc = xml.parse(s);
  assert.equal(doc.local, 'Root');
  assert.equal(doc.attrs.note, 'a "b" <c> & d\nline');
  assert.equal(xml.textOf(xml.kid(doc, 'Child')), 'x < y & z');
});

test('LLEAP theme: package layout, frames and values', () => {
  const pdf = Buffer.from('%PDF-1.4 chart');
  const theme = lleap.buildTheme(SCENARIO, [
    { name: 'ECG: today.pdf', type: 'application/pdf', data: pdf },
    { name: 'ECG: today.pdf', type: 'application/pdf', data: pdf },
    { name: 'clip.gif', type: 'image/gif', data: Buffer.from('GIF89a') }
  ], { exportedBy: 'Tester', exportedAt: new Date(2026, 9, 16) });
  assert.equal(theme.fileName, 'TEST-PE-01 - Pulmonary embolism - test.thx');
  assert.deepEqual(theme.skippedFiles, ['clip.gif']);
  const files = readZip(theme.buffer);
  const names = files.map(f => f.name);
  for (const n of ['CtgPresets.xml', 'ScenarioRFIDMappings.xml', 'SoundPresets.xml', 'ScenarioPatient.xml', 'ScenarioInfo.xml', 'Scenario.xml']) assert.ok(names.includes(n), n);
  assert.ok(names.includes('Labs/ECG- today.pdf') && names.includes('Labs/ECG- today (2).pdf'), names.join());
  const sound = files.find(f => f.name === 'SoundPresets.xml');
  assert.ok(sound.data.equals(fs.readFileSync(path.join(__dirname, 'exporters/laerdal-lleap/template/SoundPresets.xml'))), 'Laerdal files copied unchanged');

  const doc = xml.parse(files.find(f => f.name === 'Scenario.xml').data);
  const views = xml.kids(xml.kid(doc, 'EventViews'), 'EventView');
  assert.equal(views.length, 1, 'one event view, as LLEAP\'s own themes');
  const frames = xml.kids(xml.kid(views[0], 'Frames'), 'ExecutionElement');
  assert.deepEqual(frames.map(f => f.attrs.StorageId), ['1', '2', '3'], 'unique state ids from 1, as LLEAP 9 numbers them');
  assert.equal(xml.textOf(xml.kid(doc, 'StartExecutionElementStorageId')), '1');
  assert.equal(doc.attrs.Version, '8', 'LLEAP 9 file format');
  assert.equal(doc.attrs.UseVocalSoundLogic, 'USE_NEW');
  for (const f of files.filter(f => /^Scenario(Info|Patient)?\.xml$/.test(f.name))) assert.deepEqual([...f.data.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${f.name} starts with a UTF-8 byte-order mark`);
  assert.deepEqual(frames.map(f => xml.textOf(xml.kid(f, 'DisplayName'))), ['1. Baseline', '2. Deterioration', '3. Arrest']);
  assert.ok(frames.every(f => f.attrs.VisibleInOnTheFly === 'true'), 'frames show in Manual mode');
  assert.equal(xml.path(frames[0], 'EntryResponse', 'Responses').attrs.SetAllOtherParamsToDefault, 'true', 'the first frame starts from defaults');
  assert.equal(xml.path(frames[1], 'EntryResponse', 'Responses').attrs.SetAllOtherParamsToDefault, undefined);
  assert.ok(frames.every(f => f.attrs.RemovePendingDelays === 'false'));
  assert.equal(xml.path(frames[0], 'EntryResponse', 'Trend'), null, 'no transition into the first state');
  assert.deepEqual(xml.path(frames[1], 'EntryResponse', 'Trend').attrs, { CurveType: 'LINEAR', Duration_Seconds: '120' }, 'a phase\'s transition time is the state\'s trend');
  assert.ok(frames.every(f => !xml.path(f, 'EntryResponse', 'Responses', 'TrendResponse')));
  const responses = (f) => Object.fromEntries(xml.kids(xml.path(f, 'EntryResponse', 'Responses', 'SingleValueResponses')).map(r => [r.attrs.Id.replace('Laerdal.Response.', ''), r.attrs]));
  const p1 = responses(frames[0]);
  assert.equal(p1['Ecg.BasicRhythm'].NewValue, 'SINUS');
  assert.equal(p1['Ecg.HeartRate_bpm'].NewValue, '110');
  assert.equal(p1['BloodPressure.Diastolic_mmHg'].NewValue, '80');
  assert.equal(p1['SpO2.Value_Percent'].NewValue, '91');
  assert.equal(p1['etCO2.Value_mmHg'].NewValue, '30', 'EtCO₂ is its own value, not the temperature');
  assert.equal(p1['CVP.Value_mmHg'], undefined, 'unset values are not invented');
  const p2 = responses(frames[1]);
  assert.equal(p2['Ecg.HeartRate_bpm'].SetDuration_Seconds, '0', 'the state is trended as a whole, not value by value');
  assert.equal(p2['Ecg.BasicRhythm'].NewValue, 'SINUS', 'carried forward');
  assert.equal(responses(frames[2])['Ecg.BasicRhythm'].NewValue, 'VF');
  assert.match(xml.textOf(xml.kid(frames[0], 'Description')), /Operator Notes: Patient anxious/);

  const info = xml.parse(files.find(f => f.name === 'ScenarioInfo.xml').data);
  assert.equal(xml.textOf(xml.kid(info, 'TargetedManikin')), 'SimMan3G');
  assert.deepEqual(xml.kids(xml.kid(info, 'AllowedManikins')).map(n => xml.textOf(n)), ['SimMan3GMystic', 'SimMan3GTrauma', 'SimMan3GEssential', 'SimMan3GEssentialBleeding'], 'runs on the rest of the SimMan 3G family');
  assert.deepEqual(xml.kids(xml.kid(info, 'Configurations')).map(n => `${n.attrs.Id}=${n.attrs.NewValue}`), ['Laerdal.Response.Config.UpperPortBleeding=NO_BLEEDING', 'Laerdal.Response.Config.LowerPortBleeding=NO_BLEEDING']);
  assert.match(xml.textOf(xml.kid(info, 'ShortDescription')), /^\*\* Exported from SimHub: TEST-PE-01 version 1\.2, 2026-10-16 by Tester/);
  const patient = xml.parse(files.find(f => f.name === 'ScenarioPatient.xml').data);
  assert.equal(xml.textOf(xml.kid(patient, 'Sex')), 'FEMALE');
  assert.equal(xml.textOf(xml.kid(patient, 'Age')), '42');
  assert.equal(patient.attrs.ShowHeightInLearnerBrief, 'false');
  assert.match(xml.textOf(xml.kid(patient, 'LearnerBrief')), /Known Allergies:\nPenicillin/);
});

test('LLEAP theme: a scenario with problems is refused with the list', () => {
  const bad = JSON.parse(JSON.stringify(SCENARIO));
  bad.progression[0].vitals.spo2 = 'normal';
  assert.throws(() => lleap.buildTheme(bad), (err) => Array.isArray(err.problems) && /SpO₂ “normal”/.test(err.message));
});

test('LLEAP theme: import reads back what export wrote', () => {
  const theme = lleap.buildTheme(SCENARIO, [{ name: 'chart.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4') }]);
  const back = lleap.importTheme(theme.buffer, theme.fileName);
  assert.deepEqual(validateScenario(back.scenario), []);
  assert.equal(back.attachments.length, 1);
  assert.equal(back.scenario.patientInfo.demographics.name, 'Sam Test');
  assert.equal(back.scenario.patientInfo.background.allergies, 'Penicillin');
  assert.equal(back.scenario.overview.summary, 'A test.');
  const a = manikin.states(SCENARIO), b = manikin.states(back.scenario);
  assert.equal(b.length, a.length);
  a.forEach((s, i) => assert.deepEqual(b[i].values, s.values, `phase ${i + 1}`));
  assert.equal(b[1].trendSeconds, 120);
});

test('file names: Windows-safe and ASCII punctuation', () => {
  assert.equal(lleap.safeName('A/B: “C” — D?'), 'A-B- C - D-');
  assert.equal(lleap.safeName('CON'), '_CON');
  assert.equal(lleap.themeFileName({ code: '', title: '' }), 'Scenario.thx');
});

test('LLEAP theme: every element and attribute is one LLEAP 9 writes itself', () => {
  const known = require('./test-fixtures/lleap-shapes.json').shapes;
  // Not in LLEAP 9's own themes (they have no equipment lists), but part of
  // the format: iRIS themes carry it and LLEAP loads them.
  known['ScenarioInfo.xml'] = [...known['ScenarioInfo.xml'], '/ScenarioInfo/EquipmentCheckList []', '/ScenarioInfo/EquipmentCheckList/EquipmentNeeded [Lang]'];
  const rich = JSON.parse(JSON.stringify(SCENARIO));
  rich.manikin.model = 'SimMan3GTrauma';
  rich.progression[0].manikin.settings = { rhythm: 'sinus', etco2: 30, pupilLeft: 'large', tongueEdema: 'half', lungLeft: 'wheezes', bleedUpper: true, bleedUpperType: 'venous', bleedUpperRate: 50, sweat: 'heavy', convulsions: 'clonic', cvp: 8 };
  const files = readZip(lleap.buildTheme(rich).buffer);
  const shape = (node, acc = new Set(), p = '') => {
    const k = `${p}/${node.local}`;
    acc.add(`${k} [${Object.keys(node.attrs).filter(a => !a.includes(':') || a.startsWith('xmlns')).sort().join(',')}]`);
    node.children.forEach(c => shape(c, acc, k));
    return acc;
  };
  for (const name of ['Scenario.xml', 'ScenarioInfo.xml', 'ScenarioPatient.xml']) {
    const mine = [...shape(xml.parse(files.find(e => e.name === name).data))];
    assert.deepEqual(mine.filter(k => !known[name].includes(k)), [], `${name}: nothing LLEAP hasn't written itself`);
  }
});

test('models: settings follow what each simulator supports', () => {
  assert.ok(manikin.MODELS.some(m => m.key === 'SimMan3G' && m.label === 'SimMan 3G'));
  assert.ok(manikin.support('pupilLeft', 'SimMan3G'), 'SimMan 3G has reactive pupils');
  assert.equal(manikin.support('pupilLeft', 'SimManALS'), null, 'SimMan ALS does not');
  assert.equal(manikin.support('chestRise', 'SimMan3G'), null);
  assert.ok(manikin.support('chestRise', 'SimJunior2'));
  assert.ok(manikin.choicesFor('rhythm', 'SimMan3G').length >= 30);
  assert.deepEqual(manikin.choicesFor('tongueEdema', 'SimManALS').map(c => c.value), ['normal', 'max'], 'ALS has no half-swollen tongue');
  const s = { manikin: { model: 'SimManALS' }, progression: [phase('P1', { hr: '80', bp: '120/80', rr: '12', spo2: '98' }, { settings: { rhythm: 'sinus', pupilLeft: 'large', tongueEdema: 'half' } })] };
  const problems = manikin.exportProblems(s);
  assert.ok(problems.some(p => p.level === 'warning' && /Pupil, left isn't available on SimMan ALS/.test(p.message)), 'unsupported setting warns');
  assert.ok(problems.some(p => p.level === 'error' && /Tongue oedema “Half” isn't available on SimMan ALS/.test(p.message)), 'unsupported value blocks');
});

test('models: heart rate limits follow the rhythm', () => {
  const s = (hr, rhythm) => ({ progression: [phase('P1', { hr, bp: '120/80', rr: '12', spo2: '98' }, { settings: { rhythm } })] });
  assert.deepEqual(manikin.exportProblems(s('180', 'sinus')), []);
  assert.match(manikin.exportProblems(s('230', 'sinus'))[0].message, /230 bpm is outside what SimMan 3G accepts with Sinus Rhythm \(20–200\)/);
  const block = { progression: [phase('P1', { hr: '80', bp: '120/80', rr: '12', spo2: '98' }, { settings: { rhythm: 'sinus' } }), phase('P2', {}, { settings: { rhythm: 'av-block3' } })] };
  assert.match(manikin.exportProblems(block)[0].message, /P2: Heart rate 80 bpm \(carried from an earlier phase\) is outside .* 3° AV-Block \(10–50\)\. Set it for this phase\./);
  const af = { progression: [phase('P1', { hr: '80', bp: '120/80', rr: '12', spo2: '98' }, { settings: { rhythm: 'sinus', extrasystole: 'unifocal-pvc' } }), phase('P2', { hr: '130' }, { settings: { rhythm: 'a-fib' } })] };
  assert.deepEqual(manikin.exportProblems(af), []);
  assert.equal(manikin.states(af)[1].values.extrasystole, 'none', 'AF allows no extrasystoles, so none is set');
  assert.equal(manikin.exportProblems(s('230', 'svt')).length, 0, 'SVT allows faster rates');
});

test('LLEAP theme: model-specific mappings', () => {
  const als = { code: 'ALS-1', title: 'ALS', manikin: { model: 'SimManALS' }, progression: [phase('P1', { hr: '80', bp: '120/80', rr: '12', spo2: '98' }, { settings: { rhythm: 'sinus', lungLeft: 'wheezes' } })] };
  const files = readZip(lleap.buildTheme(als).buffer);
  const scenarioXml = files.find(f => f.name === 'Scenario.xml').data.toString();
  assert.match(scenarioXml, /AA:Id="Laerdal.Response.Auscultation.LungLeft.AnteriorWhole" NewValue="WHEEZES"/);
  assert.match(scenarioXml, /AA:Id="Laerdal.Response.Auscultation.LungLeft.PosteriorWhole" NewValue="WHEEZES"/);
  const info = xml.parse(files.find(f => f.name === 'ScenarioInfo.xml').data);
  assert.equal(xml.textOf(xml.kid(info, 'TargetedManikin')), 'SimManALS');
  assert.equal(xml.kid(info, 'Configurations'), null, 'no bleeding ports on ALS');
  const g = JSON.parse(JSON.stringify(SCENARIO));
  g.progression[0].manikin.settings = { rhythm: 'sinus', lungLeft: 'coarse-crackles', tongueEdema: 'half', pea: false, bleedLower: true };
  const xml3g = readZip(lleap.buildTheme(g).buffer).find(f => f.name === 'Scenario.xml').data.toString();
  assert.match(xml3g, /AA:Id="Laerdal.Response.Auscultation.LungLeft.PresetName" NewValue="Coarse crackles"/, 'SimMan uses the sound presets');
  assert.match(xml3g, /AA:Id="Laerdal.Response.Airway.TongueEdema_Percent" NewValue="50"/, 'mapped choices send their number');
  assert.match(xml3g, /AA:Id="Laerdal.Response.Ecg.PEA" NewValue="false"/);
  const info3g = readZip(lleap.buildTheme(g).buffer).find(f => f.name === 'ScenarioInfo.xml').data.toString();
  assert.match(info3g, /Config.LowerPortBleeding" NewValue="BLEEDING"/, 'a bleeding phase opens its port');
});

// Real themes, when the samples folder is present locally.
const SAMPLES = path.join(__dirname, 'LEEAP files');
const samples = fs.existsSync(SAMPLES) ? fs.readdirSync(SAMPLES).filter(f => f.toLowerCase().endsWith('.thx')) : [];
for (const file of samples) {
  test(`sample theme imports and re-exports: ${file}`, () => {
    const original = readZip(fs.readFileSync(path.join(SAMPLES, file)));
    const { scenario, attachments } = lleap.importTheme(fs.readFileSync(path.join(SAMPLES, file)), file);
    assert.deepEqual(validateScenario(scenario), []);
    assert.ok(scenario.progression.length > 0);
    const theme = lleap.buildTheme(scenario, attachments.map(a => ({ ...a, type: 'application/pdf' })));
    const mine = readZip(theme.buffer);
    assert.equal(mine.filter(e => e.name.startsWith('Labs/')).length, original.filter(e => e.name.startsWith('Labs/')).length);
    const again = lleap.importTheme(theme.buffer, file).scenario;
    assert.deepEqual(manikin.states(again).map(s => s.values), manikin.states(scenario).map(s => s.values), 'export then import keeps every value');
  });
}
