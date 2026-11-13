// The iRIS briefing parser, against a real briefing's text (test-fixtures/
// iris-briefing.json): every section it should read, and the notes it should
// leave for the reviewer.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./test-fixtures/iris-briefing.json');
const { parseBriefing, suggestCode, isoFromIris, readVitals } = require('./importers/iris');
const { validateScenario } = require('./scenario-schema');
const rules = require('./public/js/rules.js');

const result = parseBriefing(fixture);
const s = result.scenario;

test('iris: title, code, authorship and the real-case flag', () => {
  assert.equal(s.title, 'Compromised SVT with Loss of Consciousness');
  assert.equal(s.code, 'UHB-PG-CSVTLC');
  assert.equal(s.authors, 'Cheryl Muir, Begley Louise');
  assert.equal(result.meta.created, '2022-07-07');
  assert.equal(s.basedOnRealCase, false);
  assert.equal(s.versionHistory[0].date, '2022-07-07');
  assert.match(s.references.evidenceBase, /iRIS/);
});

test('iris: overview, learners and timings', () => {
  assert.match(s.overview.summary, /^This scenario involves a 30 year old patient/);
  assert.match(s.overview.summary, /iRIS classification: Medicine · Medical · Adult · Cardiovascular/);
  assert.match(s.overview.targetLearners, /^FY1 and IMT3 doctors/);
  assert.match(s.overview.targetLearners, /x1-2 FY1 doctor/);
  assert.equal(s.overview.prerequisites, 'Moodle pre-learning module');
  assert.equal(s.overview.duration, 20);
  assert.equal(s.overview.debriefDuration, 30);
  assert.equal(s.overview.totalSessionTime, 60);
  assert.equal(s.overview.location, 'AMU');
  assert.match(s.overview.modality, /High-fidelity manikin/);
});

test('iris: learning outcomes split into technical and non-technical', () => {
  assert.equal(s.learningOutcomes.technical.length, 2);
  assert.match(s.learningOutcomes.technical[0].outcome, /^A to E approach/);
  assert.match(s.learningOutcomes.technical[1].outcome, /available resources\.$/);
  assert.match(s.learningOutcomes.technical[0].mapping, /FY1 and IMT3 curriculum/);
  assert.match(s.learningOutcomes.technical[0].mapping, /CiP7/);
  assert.equal(s.learningOutcomes.nonTechnical.length, 4);
  assert.match(s.learningOutcomes.nonTechnical[3].outcome, /^Position of Defib/);
  assert.match(s.learningOutcomes.nonTechnical[0].mapping, /Human factors: Followership/);
});

test('iris: patient, history and SBAR handover', () => {
  const d = s.patientInfo.demographics;
  assert.equal(d.name, 'Thomas Moore');
  assert.equal(d.age, '30');
  assert.equal(d.sex, '');
  assert.equal(d.weight, '78 kg');
  const bg = s.patientInfo.background;
  assert.match(bg.presentingComplaint, /night club/);
  assert.equal(bg.allergies, rules.NO_KNOWN_ALLERGIES || 'No known drug allergies');
  assert.equal(bg.currentMedications, 'Nil');
  assert.equal(s.handover.length, 1);
  assert.match(s.handover[0].role, /Staff nurse/);
  assert.match(s.handover[0].situation, /admitting Thomas Moore/);
  assert.match(s.handover[0].background, /consultant wants to monitor for 2 hours\.$/);
  assert.match(s.handover[0].assessment, /pale sweaty/);
  assert.equal(s.handover[0].recommendation, 'Could you please assist?');
  assert.match(s.prebrief.notes, /Faculty script \(from iRIS\):\n04:00\. AMU/);
  assert.match(s.prebrief.notes, /Learner brief \(from iRIS\):\nStudent Nurse/);
});

test('iris: faculty, in-scenario roles and setting', () => {
  const roles = s.faculty.facilitators.map(f => f.role);
  assert.deepEqual(roles.slice(0, 2), ['Director Facilitator', 'Control Facilitator']);
  assert.ok(roles.includes('Plant (nurse)') && roles.includes('Resus officer if possible'));
  assert.equal(s.faculty.facilitators.find(f => f.role === 'OSAD (if possible)').required, 'Desirable');
  const nurse = s.faculty.inScenarioRoles.find(r => /Registered nurse/.test(r.role));
  assert.ok(nurse, 'the nurse role is read');
  assert.match(nurse.purpose, /competent AMU qualified nurse/);
  assert.match(nurse.script, /new defibrillator/);
  const phone = s.faculty.inScenarioRoles.find(r => /escalation/.test(r.role));
  assert.match(phone.purpose, /Medical Registrar on call/);
  assert.match(phone.script, /Assess the Handover/);
  assert.equal(s.environment.setup.location, 'AMU');
  assert.equal(s.environment.setup.simulator, 'Laerdal mannikin');
  assert.match(s.environment.setup.monitorSetup, /3 lead ECG monitor/);
  assert.match(s.environment.setup.monitorSetup, /Parameters: ECG, SaO2, RR, NIBP, TempP/);
  assert.match(s.environment.setup.moulage, /^AMU – normal ward set up\. 04:00 AM/);
  assert.equal(s.environment.setup.vascularAccess, 'Peripheral 22G L ACF');
  assert.equal(s.environment.setup.fluidsRunning, 'None Required');
});

test('iris: equipment, fluids and drugs', () => {
  const by = (c) => s.environment.equipment.filter(e => e.category === c).map(e => e.item);
  assert.deepEqual(by('Respiratory'), ['Nebuliser', 'Nasal Canula', 'Venturi O2 Facemask', 'Oxygen Reservoir Facemask', 'Non Re-breathe Mask']);
  assert.deepEqual(by('Airway'), ['Oropharygeal', 'Self-inflating bag', 'Nasopharygeal', 'Yankeur']);
  assert.equal(by('General').length, 7);
  assert.ok(by('General').includes('Defibrillator & Emergency trolley'));
  assert.ok(by('Training props').includes('Thomas Moore clerking tM Clarking.pdf'), 'text-only: description and file name stay together');
  assert.equal(by('Training props').length, 6);
  const drugs = s.environment.medications;
  assert.deepEqual(drugs.map(m => m.drug), ['0.9% Saline', "Hartmann's Solution (Lactated Ringer's)", 'Adenosine', 'Midazolam']);
  assert.equal(drugs[2].strength, '6mg, 12mg, 18mg');
  assert.equal(drugs[2].notes, 'should be in red emergency drugs box');
  assert.equal(drugs[3].strength, '10mg (1mg/ml syringe)');
  assert.equal(drugs[0].notes, 'Available, prep room');
});

test('iris: every state becomes a phase with its readings', () => {
  assert.deepEqual(s.progression.map(p => p.phaseName), [
    'Baseline',
    '5 mins (no interventions)',
    'Treatment initiated - 1 synchronised shock ONLY',
    '15 minutes - No shocks delivered',
    'Unsynchronised shock delivered for SVT',
    'Treatment initiated - 2 synchronised shocks delivered'
  ]);
  const [p1, p2, p3, p4, p5, p6] = s.progression;
  assert.deepEqual(p1.vitals, { hr: '160', rr: '28', spo2: '97', bp: '110/70', temp: '37.4', gcs: '15' });
  assert.deepEqual(p2.vitals, { hr: '160', rr: '30', spo2: '90', bp: '70/45', temp: '37.4', gcs: '' });
  assert.equal(p2.duration, '5 min');
  assert.deepEqual(p3.vitals, { hr: '150', rr: '25', spo2: '94', bp: '100/70', temp: '37.4', gcs: '' });
  assert.deepEqual(p4.vitals, { hr: '', rr: '', spo2: '', bp: '', temp: '', gcs: '' }, 'an arrest state has no readings');
  assert.equal(p4.duration, '15 min');
  assert.match(p5.trigger, /^Will need an indication for technician/);
  assert.deepEqual(p6.vitals, { hr: '120', rr: '28', spo2: '85', bp: '90/50', temp: '37.4', gcs: '' });
  assert.equal(p1.trigger, 'Start of scenario');
  assert.match(p1.patientPresentation.appearance, /^Sweaty, own clothes/);
  assert.match(p1.patientPresentation.appearance, /ACVPU: A/);
  assert.match(p2.patientPresentation.appearance, /ACVPU: P\/U/);
  assert.match(p1.investigations[0].result, /^Bloods taken but results pending/);
  const rescue = p2.cues.map(c => c.cue).join(' | ');
  assert.match(rescue, /At decline of conscious level and BP drop, confirm patient is still breathing/);
  assert.match(rescue, /If candidates have prolonged hesitancy/);
  assert.equal(p2.cues[0].condition, 'If learners do not act');
  assert.ok(s.progression.every(p => !p.phaseName.includes('Creative Commons')));
});

test('iris: debrief points map onto the Diamond analysis', () => {
  const a = s.debrief.analysis;
  const tech = a.filter(x => x.focus === 'Technical skills').map(x => x.point);
  assert.equal(tech.length, 2);
  assert.match(tech[0], /^A to E approach/);
  assert.match(tech[1], /available resources\.$/);
  assert.equal(a.filter(x => x.focus === 'Non-technical skills').length, 4);
  const prompts = a.filter(x => x.question).map(x => x.question);
  assert.ok(prompts.length >= 6, `prompts read: ${prompts.length}`);
  assert.ok(prompts.some(q => /^Was there clear communication about patient’s condition\?$/.test(q)));
  assert.ok(prompts.some(q => /^Acknowledge tachycardia challenging algorithm\.$/.test(q)));
  assert.equal(a.filter(x => /^A to E approach/.test(x.point)).length, 1, 'the repeated per-state debrief block is read once');
  assert.equal(s.debrief.description.question, rules.DIAMOND_QUESTIONS.description);
  assert.deepEqual(s.debrief.application.points, ['IMT3 will have a separate scenario they were "busy" with. Discuss prioritisation in debrief']);
  assert.match(result.meta.model, /Diamond model debrief/);
});

test('iris: resources and references', () => {
  assert.match(s.references.guidelines, /^RESUS guideline - tachyarrhythmias Tachycardia Algorithm 2021\.pdf$/m);
  assert.equal(s.references.guidelines.split('\n').length, 3);
});

test('iris: the result is a valid scenario and the notes name the gaps', () => {
  assert.deepEqual(validateScenario(s), []);
  assert.ok(result.notes.some(n => /sex as "Any"/.test(n)));
  assert.ok(result.notes.some(n => /could not be separated/.test(n)), 'text-only input is flagged where columns matter');
  assert.ok(!result.notes.some(n => /No states/.test(n)));
});

test('iris: an empty or unreadable PDF is refused with a reason', () => {
  const r = parseBriefing({ fileName: 'x.pdf', pages: [] });
  assert.equal(r.scenario, null);
  assert.match(r.notes[0], /No text could be read/);
});

test('iris: code suggestions and dates', () => {
  assert.equal(suggestCode(['UHB', 'Undergraduate', 'UoB 5th Year', 'Acute Myocardial Infarction'], 'Acute Myocardial Infarction'), 'UHB-UG-AMI');
  assert.equal(suggestCode(['Sepsis in the Elderly'], 'Sepsis in the Elderly'), 'SEPSIS-SE');
  assert.equal(suggestCode([], ''), 'IRIS-SCEN');
  assert.equal(isoFromIris('07-Jul-2022'), '2022-07-07');
  assert.equal(isoFromIris('nonsense'), '');
});

test('iris: monitor readings with positions go to the label above them', () => {
  const lines = [
    { text: 'HR SPO2 ETCO2 RR BP Temp', parts: [{ x: 30, text: 'HR' }, { x: 90, text: 'SPO2' }, { x: 150, text: 'ETCO2' }, { x: 210, text: 'RR' }, { x: 270, text: 'BP' }, { x: 340, text: 'Temp' }] },
    { text: '160 97 28 110 / 70 37.4', parts: [{ x: 34, text: '160' }, { x: 95, text: '97' }, { x: 214, text: '28' }, { x: 272, text: '110 / 70' }, { x: 344, text: '37.4' }] }
  ];
  assert.deepEqual(readVitals(lines, () => {}, 'x'), { hr: '160', rr: '28', spo2: '97', bp: '110/70', temp: '37.4' });
  const arrest = [{ text: 'HR SPO2 ETCO2 RR BP Temp', parts: lines[0].parts }, { text: 'bpm % br/min mmHg', parts: [{ x: 30, text: 'bpm' }] }];
  assert.deepEqual(readVitals(arrest, () => {}, 'x'), { hr: '', rr: '', spo2: '', bp: '', temp: '' });
});
