// Laerdal LLEAP theme files (.thx) for Manual mode.
//
// A theme is a ZIP of Laerdal "Scenario" XML. It is written the way LLEAP 9
// writes themes itself (file format 8, as in the SimJunior and MamaAnne
// themes it ships, editor 9.0.x), so LLEAP loads it without converting it:
//
//   Scenario.xml              one event view holding one state (frame) per
//                             phase, listed in LLEAP's Theme Control, each
//                             setting the manikin values when the operator
//                             activates it. The first state also resets
//                             everything else to the model's defaults. A
//                             phase's transition time is the state's trend
//                             ("Duration_Seconds"), as LLEAP's timer button
//                             sets it
//   ScenarioInfo.xml          description, equipment, objectives, target
//                             simulator (and the others it runs on), the
//                             starting vital signs and bleeding ports
//   ScenarioPatient.xml       patient details and the learner brief
//   Labs/*                    documents shown to learners (the scenario's
//                             attached PDFs and images)
//   CtgPresets.xml, ScenarioRFIDMappings.xml, SoundPresets.xml
//                             Laerdal's standard content, copied unchanged
//                             from ./template (sound presets named by the
//                             heart, lung and bowel sound settings)
//
// Which response ids and values each setting uses on each model comes from
// catalog.json, generated from LLEAP's own capability data (see tools/).
// Compared with themes from the iRIS platform: EtCO₂, CVP and ICP carry their
// own values (iRIS writes the temperature into all three), trend times are
// honoured, and the patient height, which SimHub doesn't record, is hidden
// from the learner brief rather than shown as "1 cm".

const fs = require('fs');
const path = require('path');
const { createZip, readZip } = require('../zip');
const { el, text, parse, kids, kid, path: at, textOf } = require('../xml');
const manikin = require('../../public/js/manikin.js');
const CATALOG = require('./catalog.json');

const TEMPLATE_DIR = path.join(__dirname, 'template');
const TEMPLATE_FILES = ['CtgPresets.xml', 'ScenarioRFIDMappings.xml', 'SoundPresets.xml'];
// Laerdal's files carry this date for the standard entries.
const TEMPLATE_DATE = new Date(2019, 3, 20, 22, 41, 14);

const NS_SCENARIO = 'http://www.laerdal.com/Scenario';
// As LLEAP 9 writes them: a UTF-8 byte-order mark, the declaration and the
// generator comment, then the document on one line.
const BOM = '﻿';
const XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>';
const GENERATOR_COMMENT = '<!--Created by Liquid XML Data Binding Libraries (www.liquid-technologies.com) for Laerdal Medical AS -->';
const PROLOGUE = BOM + XML_DECLARATION + GENERATOR_COMMENT;
const EDITOR_VERSION = '9.0.2.407';
const FILE_FORMAT = '8';

// Starting vital signs in ScenarioInfo.xml, as LLEAP's own themes list them.
const INFO_VITALS = ['rhythm', 'hr', 'rr', 'bpSys', 'bpDia', 'spo2', 'temp', 'tempPeri', 'etco2'];

// --- Values -------------------------------------------------------------

// The Laerdal responses a neutral setting writes on `model`:
// [{ id, value }] (one setting may set several responses, e.g. both lung areas).
function laerdalValues(key, value, model) {
  const map = CATALOG.params[key]?.[model];
  if (!map) return [];
  let v;
  if (map.values) v = map.values[value];
  else if (typeof value === 'boolean') v = value ? 'true' : 'false';
  else v = String(Number(Number(value).toFixed(manikin.PARAM[key].decimals ?? 2)));
  if (v === undefined) return [];
  return map.ids.map(id => ({ id, value: v }));
}

function svr(id, value, trendSeconds = 0) {
  return el('SingleValueResponse', {
    Delay_Seconds: 0,
    'AA:Id': id,
    NewValue: value,
    SetType: 'SET_ABSOLUTE',
    SetDuration_Seconds: trendSeconds,
    SetDurationCurveType: 'LINEAR',
    SetBackAfter_Seconds: 0,
    SetBackDuration_Seconds: 0,
    SetBackDurationCurveType: 'LINEAR'
  });
}

// Responses for a state's values, in the catalogue's order. A per-value
// trend (`trendSeconds`) is only used by the older formats; LLEAP 9 times the
// whole state with one <Trend> instead.
function responses(values, model, keys = null, trendSeconds = 0) {
  return manikin.PARAMS
    .filter(p => values[p.key] !== undefined && (!keys || keys.includes(p.key)))
    .flatMap(p => {
      const trend = manikin.support(p.key, model)?.kind === 'number' ? trendSeconds : 0;
      return laerdalValues(p.key, values[p.key], model).map(r => svr(r.id, r.value, trend));
    });
}

// --- Text helpers -------------------------------------------------------

const clean = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();
const lines = (...parts) => parts.flat().filter(p => clean(p)).join('\n');
const labelled = (label, value) => clean(value) ? `${label}: ${clean(value)}` : '';
const block = (heading, body) => clean(body) ? `${heading}\n${clean(body)}\n` : '';

// "Phase 2 - Deterioration" → "Deterioration".
function phaseLabel(phase, i) {
  const name = clean(phase?.phaseName);
  return name.replace(/^phase\s*\d+\s*[-–—:·.]?\s*/i, '') || name || `Phase ${i + 1}`;
}

// Windows-safe file name: "UHB-FY-DKA-03 - Diabetic Ketoacidosis.thx".
function safeName(raw, max = 120) {
  const name = String(raw ?? '')
    .normalize('NFC')
    // Typographic punctuation as ASCII, so the name survives any unzip tool.
    .replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  const cut = name.length > max ? name.slice(0, max).trim() : name;
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cut) ? `_${cut}` : cut;
}

function themeFileName(scenario) {
  const code = clean(scenario.code), title = clean(scenario.title);
  const base = safeName(code && title ? `${code} - ${title}` : code || title || 'Scenario');
  return `${base || 'Scenario'}.thx`;
}

// --- ScenarioPatient.xml ------------------------------------------------

function firstNumber(value) {
  const m = /(\d+(?:[.,]\d+)?)/.exec(String(value ?? ''));
  return m ? Number(m[1].replace(',', '.')) : null;
}

// "42 yrs" → 42 YEAR; "6 months" → 6 MONTH; "3 weeks" / "10 days" likewise.
function readAge(raw) {
  const s = String(raw ?? '').toLowerCase();
  const n = firstNumber(s);
  if (n === null) return null;
  const unit = /month|mth|\bmo\b/.test(s) ? 'MONTH' : /week|wk/.test(s) ? 'WEEK' : /day/.test(s) ? 'DAY' : 'YEAR';
  return { value: Math.round(n), unit };
}

// LLEAP takes MALE or FEMALE; anything else (e.g. "Flexible") is left off
// the learner brief.
function readSex(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (/^(m|male|man|boy)\b/.test(s) && !/female|\//.test(s)) return 'MALE';
  if (/^(f|female|woman|girl)\b/.test(s) && !/\//.test(s)) return 'FEMALE';
  return null;
}

function learnerBrief(scenario) {
  const bg = scenario.patientInfo?.background || {};
  const handovers = Array.isArray(scenario.handover) ? scenario.handover : [];
  const sbar = handovers.map(h => lines(
    clean(h.role) ? `${clean(h.role)}:` : '',
    labelled('S', h.situation), labelled('B', h.background), labelled('A', h.assessment), labelled('R', h.recommendation)
  )).filter(Boolean);
  return [
    block('Presenting History:', lines(bg.presentingComplaint, bg.history)),
    block('Previous Medical History:', bg.pastMedicalHistory),
    block('Current Medications:', bg.currentMedications),
    block('Known Allergies:', bg.allergies),
    block('Social History:', bg.socialHistory),
    block('Instruction to Learner:', sbar.join('\n \n'))
  ].filter(Boolean).join('\n');
}

function patientXml(scenario) {
  const d = scenario.patientInfo?.demographics || {};
  const age = readAge(d.age);
  const weight = firstNumber(d.weight);
  const sex = readSex(d.sex);
  const show = (on) => on ? 'true' : 'false';
  return PROLOGUE + el('AA:ScenarioPatient', {
    'xmlns:AA': NS_SCENARIO,
    ShowNameInLearnerBrief: show(clean(d.name)),
    ShowAgeInLearnerBrief: show(age),
    ShowWeightInLearnerBrief: show(weight !== null),
    ShowHeightInLearnerBrief: 'false',
    ShowSexInLearnerBrief: show(sex),
    ShowPictureInLearnerBrief: 'false'
  },
    el('Name', null, text(clean(d.name))),
    el('Age', null, age ? age.value : 0),
    el('AgeUnit', null, age ? age.unit : 'YEAR'),
    el('Weight', null, weight !== null ? Number(weight.toFixed(1)) : 0),
    el('WeightUnit', null, 'KG'),
    // SimHub doesn't record height; hidden from the learner brief above.
    el('Height', null, 0),
    el('HeightUnit', null, 'CM'),
    el('Sex', null, sex || 'MALE'),
    el('PictureFile', null),
    el('LearnerBrief', { Lang: '' }, text(learnerBrief(scenario))),
    el('ShowAtStart', null, 'false'),
    el('AvailableAtSimulation', null, 'true'));
}

// --- ScenarioInfo.xml ---------------------------------------------------

function exportStamp(scenario, meta) {
  const version = clean(meta.versionLabel ?? scenario.version);
  const when = meta.exportedAt || new Date();
  const date = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  return `** Exported from SimHub: ${lines(clean(scenario.code)) || 'scenario'}${version ? ` version ${version}` : ''}${meta.frozen ? ' (earlier version)' : ''}, ${date}${meta.exportedBy ? ` by ${meta.exportedBy}` : ''}`;
}

function description(scenario, meta) {
  const ov = scenario.overview || {};
  const f = scenario.faculty || {};
  const setup = scenario.environment?.setup || {};
  const minutes = (n) => Number.isInteger(n) && n > 0 ? `${n} minutes` : '';
  const facilitators = (f.facilitators || []).map(x => lines(`${clean(x.role)}${clean(x.required) ? ` (${clean(x.required)})` : ''}`, clean(x.responsibilities) ? `  ${clean(x.responsibilities)}` : ''));
  const roles = (f.inScenarioRoles || []).map(x => lines(clean(x.role), clean(x.purpose) ? `  ${clean(x.purpose)}` : '', clean(x.script) ? `  Script: ${clean(x.script)}` : ''));
  return [
    `${exportStamp(scenario, meta)}\n`,
    block('Description:', ov.summary),
    block('Faculty Script:', lines(labelled('Expected scenario duration', minutes(ov.duration)), labelled('Debrief', minutes(ov.debriefDuration)), labelled('Target learners', ov.targetLearners))),
    block('Scenario Setup: Recommended Faculty:', facilitators.join('\n')),
    block('Scenario Setup: In-scenario Roles:', roles.join('\n')),
    block('Scenario Setup : Other Details', lines(
      labelled('Location', setup.location || ov.location),
      labelled('Simulator', setup.simulator),
      labelled('Patient position', setup.position),
      labelled('Monitor Setup', setup.monitorSetup),
      labelled('Vascular access', setup.vascularAccess),
      labelled('Oxygen at start', setup.oxygenAtStart),
      labelled('Fluids running', setup.fluidsRunning)
    ))
  ].filter(Boolean).join('\n');
}

function equipmentBlocks(scenario) {
  const env = scenario.environment || {};
  const out = [];
  if (clean(env.setup?.moulage)) out.push(block('Moulage: Effect Needed:', env.setup.moulage));
  const byCategory = new Map();
  for (const item of env.equipment || []) {
    if (!clean(item.item)) continue;
    const cat = clean(item.category) || 'General';
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(`${clean(item.item)}${clean(item.qty) ? ` x ${clean(item.qty)}` : ''}`);
  }
  for (const [cat, items] of byCategory) out.push(block(`Equipment Checklist: ${cat}`, items.join('\n')));
  const meds = (env.medications || []).filter(m => clean(m.drug)).map(m =>
    [clean(m.drug), clean(m.strength), clean(m.route)].filter(Boolean).join(', ') + (clean(m.notes) ? ` (${clean(m.notes)})` : ''));
  if (meds.length) out.push(block('Medications:', meds.join('\n')));
  return out;
}

function objectiveBlocks(scenario) {
  const ov = scenario.overview || {};
  const lo = scenario.learningOutcomes || {};
  const outcomes = (list) => (list || []).filter(o => clean(o.outcome)).map(o => `${clean(o.outcome)}${clean(o.mapping) ? ` (${clean(o.mapping)})` : ''}`);
  return [
    block('Learner Group:', lines(ov.targetLearners, labelled('Pre-requisites', ov.prerequisites))),
    block('Technical Learning Objectives', outcomes(lo.technical).join('\n')),
    block('Non Technical Learning Objectives', outcomes(lo.nonTechnical).join('\n'))
  ].filter(Boolean);
}

function infoXml(scenario, list, meta) {
  const first = list[0];
  const model = manikin.settings(scenario).model;
  const L = (tag, value) => el(tag, { Lang: 'en' }, text(value));
  return PROLOGUE + el('AA:ScenarioInfo', {
    'xmlns:AA': NS_SCENARIO, 'AA:Version': '3', 'AA:EditorVersion': EDITOR_VERSION, 'AA:MinimumExecuterVersion': '6', 'AA:HasPatientDescription': 'true'
  },
    el('AA:ScenarioType', null, 'SimulatorBasedTraining'),
    L('AA:ShortDescription', description(scenario, meta)),
    el('AA:LaerdalEquipment', null, el('AA:LaerdalEquipmentNeeded', null, 'PatientMonitor')),
    el('AA:EquipmentCheckList', null, equipmentBlocks(scenario).map(b => L('AA:EquipmentNeeded', b))),
    el('AA:LearningObjectives', null, objectiveBlocks(scenario).map(b => L('AA:LearningObjective', b))),
    el('AA:DefaultLanguage', null, 'en'),
    el('AA:UsedRoles', null, el('Role', { Lang: '' })),
    el('AA:TargetedManikin', null, text(CATALOG.models[model].targeted)),
    el('AA:AllowedManikins', null, CATALOG.models[model].allowed.map(m => el('AA:Name', null, text(m)))),
    el('AA:SupportedDevices', null, el('AA:Name', null, 'PC'), el('AA:Name', null, 'SimPad')),
    el('AA:VitalSigns', null, responses(first ? first.values : {}, model, INFO_VITALS)),
    bleedingConfig(list, model)
  );
}

// Bleeding ports are set up before the session: open on a model with ports
// when any phase bleeds from them, closed otherwise.
function bleedingConfig(list, model) {
  const ports = [['bleedUpper', 'Laerdal.Response.Config.UpperPortBleeding'], ['bleedLower', 'Laerdal.Response.Config.LowerPortBleeding']]
    .filter(([key]) => manikin.support(key, model));
  if (!ports.length) return null;
  return el('AA:Configurations', null, ports.map(([key, id]) =>
    svr(id, list.some(s => s.values[key] === true) ? 'BLEEDING' : 'NO_BLEEDING')));
}

// --- Scenario.xml -------------------------------------------------------

function frameDescription(phase, state) {
  const pres = phase.patientPresentation || {};
  const cues = (phase.cues || []).filter(c => clean(c.cue)).map(c => `- ${clean(c.condition) ? `${clean(c.condition)}: ` : ''}${clean(c.cue)}`);
  const actions = (phase.expectedActions || []).filter(a => clean(a.action)).map(a => `- ${clean(a.role) ? `${clean(a.role)}: ` : ''}${clean(a.action)}`);
  return lines(
    labelled('Transition Notes', [clean(phase.trigger).replace(/[.\s]+$/, ''), clean(phase.duration) ? `Expected duration ${clean(phase.duration)}` : ''].filter(Boolean).join('. ')),
    state.trendSeconds ? `Trend: values change ${manikin.trendLabel(state.trendSeconds).toLowerCase()}` : '',
    labelled('Operator Notes', state.notes),
    labelled('Observations', clean(phase.vitals?.gcs) ? `GCS / AVPU ${clean(phase.vitals.gcs)}` : ''),
    labelled('Patient', lines(pres.appearance, pres.mood, pres.communication).replace(/\n/g, ' ')),
    labelled('Patient says', pres.keyLines),
    cues.length ? `Cues:\n${cues.join('\n')}` : '',
    actions.length ? `Expected actions:\n${actions.join('\n')}` : ''
  ) + '\n';
}

// Frames are numbered ("1. Baseline") so they list in phase order.
function frameName(phase, i) {
  return `${i + 1}. ${phaseLabel(phase, i)}`;
}

// `format` is 'lleap9' for exports. 'legacy' (SimHub's first format: file
// format 5, ids from 0, a trend on each value) and 'iris' (one event view per
// phase, every frame id 1, as the iRIS platform writes) exist only to build
// diagnostic themes for comparing how LLEAP loads each layout.
function scenarioXml(scenario, list, format = 'lleap9') {
  const phases = scenario.progression || [];
  const model = manikin.settings(scenario).model;
  const meta = (i) => [
    el('DisplayName', { Lang: 'en' }, text(frameName(phases[i], i))),
    el('Description', { Lang: 'en' }, text(frameDescription(phases[i], list[i])))
  ];
  const root = (attrs, ...children) => (format === 'lleap9' ? PROLOGUE : XML_DECLARATION + GENERATOR_COMMENT) +
    el('AA:ScenarioFile', { 'xmlns:AA': NS_SCENARIO, ...attrs }, ...children);
  const flags = { AutoPerfusionHandling: 'true', UsingStrictLegacyConversion: 'false', AutoAirwayHandling: 'true', UseNewPulseLogic: 'true' };

  if (format === 'iris') {
    return root({ Version: '5', ...flags },
      el('StartExecutionElementStorageId', null, '1'),
      el('EventViews', null, list.map((state, i) => el('EventView', null,
        el('DisplayName', { Lang: 'en' }, text(`Phase ${i + 1}`)),
        el('Frames', null, el('ExecutionElement', { 'AA:StorageId': 1, VisibleInOnTheFly: 'false', RemovePendingDelays: 'false' },
          ...meta(i),
          el('EntryResponse', null, el('Responses', null, el('SingleValueResponses', null, responses(state.values, model))))))))),
      el('UserDefinedVariables', null),
      el('DesignerLayout', { Version: '0' }, el('ElementLayout', { IndexRelativeStorageId: '-1', 'AA:StorageId': 1, Tag: 'Frame' },
        el('SizeLocation', { TopLeftY: 50, TopLeftX: 424, SizeY: 0, SizeX: 0 }))));
  }

  if (format === 'legacy') {
    return root({ Version: '5', ...flags },
      el('StartExecutionElementStorageId', null, '0'),
      el('EventViews', null, el('EventView', null,
        el('DisplayName', { Lang: '' }, 'Phases'),
        el('Frames', null, list.map((state, i) =>
          el('ExecutionElement', { 'AA:StorageId': i, VisibleInOnTheFly: 'true', RemovePendingDelays: 'true' },
            ...meta(i),
            el('EntryResponse', null,
              el('Responses', i === 0 ? { SetAllOtherParamsToDefault: 'true' } : null,
                el('SingleValueResponses', null, responses(state.values, model, null, state.trendSeconds)),
                el('TrendResponse', { StopAllOther: 'true' })))))))),
      el('UserDefinedVariables', null),
      el('DesignerLayout', { Version: '0' }, list.map((_, i) => el('ElementLayout', { 'AA:StorageId': i, Tag: 'Frame', IndexRelativeStorageId: '-1' },
        el('SizeLocation', { SizeX: 0, SizeY: 0, TopLeftX: 50, TopLeftY: 50 + i * 320 })))));
  }

  // LLEAP 9: states numbered from 1; the first one is where the session
  // starts. A transition time is one <Trend> for the whole state.
  const frames = list.map((state, i) =>
    el('ExecutionElement', { 'AA:StorageId': i + 1, VisibleInOnTheFly: 'true', RemovePendingDelays: 'false' },
      ...meta(i),
      el('EntryResponse', null,
        state.trendSeconds ? el('Trend', { CurveType: 'LINEAR', Duration_Seconds: state.trendSeconds }) : null,
        el('Responses', i === 0 ? { SetAllOtherParamsToDefault: 'true' } : null,
          el('SingleValueResponses', null, responses(state.values, model))))));
  return root({ Version: FILE_FORMAT, ...flags, UseVocalSoundLogic: 'USE_NEW' },
    el('StartExecutionElementStorageId', null, '1'),
    el('EventViews', null, el('EventView', null,
      el('DisplayName', { Lang: 'en' }),
      el('Frames', null, frames))),
    el('UserDefinedVariables', null),
    el('DesignerLayout', { Version: '0' }, list.map((_, i) => el('ElementLayout', { 'AA:StorageId': i + 1, Tag: 'Frame', IndexRelativeStorageId: '-1' },
      el('SizeLocation', { SizeX: 0, SizeY: 0, TopLeftX: 358, TopLeftY: 50 + i * 300 })))));
}

// --- Export -------------------------------------------------------------

// Learner documents LLEAP shows from the Labs folder.
const LAB_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];

// scenario: the scenario (or an earlier version of it).
// attachments: [{ name, type, data: Buffer }] — the scenario's files.
// meta: { exportedAt: Date, exportedBy, versionLabel, frozen, format }
//   (format: see scenarioXml; leave it out for exports)
// Returns { fileName, buffer, problems, skippedFiles } or throws an Error with
// `.problems` when the scenario can't be exported.
function buildTheme(scenario, attachments = [], meta = {}) {
  const problems = manikin.exportProblems(scenario);
  const errors = problems.filter(p => p.level === 'error');
  if (errors.length) {
    const err = new Error(errors[0].message);
    err.problems = problems;
    throw err;
  }
  const list = manikin.states(scenario);
  const now = meta.exportedAt || new Date();
  const entries = TEMPLATE_FILES.map(name => ({ name, data: fs.readFileSync(path.join(TEMPLATE_DIR, name)), date: TEMPLATE_DATE }));
  entries.push(
    { name: 'ScenarioPatient.xml', data: patientXml(scenario), date: now },
    { name: 'ScenarioInfo.xml', data: infoXml(scenario, list, { ...meta, exportedAt: now }), date: now },
    { name: 'Scenario.xml', data: scenarioXml(scenario, list, meta.format), date: now }
  );
  const used = new Set();
  const skippedFiles = [];
  for (const file of attachments) {
    if (!LAB_TYPES.includes(file.type)) { skippedFiles.push(file.name); continue; }
    const ext = path.extname(file.name);
    const stem = safeName(path.basename(file.name, ext), 100) || 'Document';
    let name = `${stem}${ext.toLowerCase()}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext.toLowerCase()}`;
    used.add(name.toLowerCase());
    entries.push({ name: `Labs/${name}`, data: file.data, date: now });
  }
  return { fileName: themeFileName(scenario), buffer: createZip(entries), problems, skippedFiles };
}

// --- Import -------------------------------------------------------------

const IMAGE_OR_PDF = /\.(pdf|png|jpe?g|gif|webp)$/i;

// Split text on known "Heading:" lines → { heading: body }.
function sections(src, headings) {
  const out = {};
  let current = null;
  for (const line of String(src || '').replace(/\r\n?/g, '\n').split('\n')) {
    const h = headings.find(x => line.trim().toLowerCase() === x.toLowerCase());
    if (h) { current = h; out[h] = []; continue; }
    if (current) out[current].push(line);
    else (out[''] ||= []).push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}

const cut = (s, n) => { s = clean(s); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

function importPatient(node, scenario, notes) {
  if (!node) return;
  const t = (name) => clean(textOf(kid(node, name)));
  const unit = { YEAR: 'yrs', MONTH: 'months', WEEK: 'weeks', DAY: 'days' }[t('AgeUnit')] || t('AgeUnit').toLowerCase();
  const sex = { MALE: 'Male', FEMALE: 'Female' }[t('Sex')] || '';
  scenario.patientInfo.demographics = {
    name: cut(t('Name'), 500),
    age: t('Age') && t('Age') !== '0' ? `${t('Age')} ${unit}`.trim() : '',
    sex,
    weight: t('Weight') && t('Weight') !== '0' ? `${t('Weight')} ${t('WeightUnit').toLowerCase() || 'kg'}` : '',
    identifier: ''
  };
  const brief = sections(textOf(kid(node, 'LearnerBrief')), ['Presenting History:', 'Previous Medical History:', 'Current Medications:', 'Known Allergies:', 'Social History:', 'Instruction to Learner:', 'Patient Record Information:']);
  const bg = scenario.patientInfo.background;
  bg.history = cut([brief[''], brief['Presenting History:']].filter(Boolean).join('\n\n'), 20000);
  bg.pastMedicalHistory = cut(brief['Previous Medical History:'], 20000);
  bg.currentMedications = cut(brief['Current Medications:'], 20000);
  bg.allergies = cut(brief['Known Allergies:'], 20000);
  bg.socialHistory = cut([brief['Social History:'], brief['Patient Record Information:']].filter(Boolean).join('\n\n'), 20000);
  if (brief['Instruction to Learner:']) {
    scenario.handover = [{ role: 'Learners (imported brief)', situation: cut(brief['Instruction to Learner:'], 20000), background: '', assessment: '', recommendation: '' }];
    notes.push('The learner instructions were imported as one handover. Split them into SBAR handovers per role if you need to.');
  }
}

function importInfo(node, scenario, notes) {
  if (!node) return;
  const desc = clean(textOf(kid(node, 'ShortDescription'))).replace(/^\*\*[^\n]*\n*/, '');
  // iRIS and SimHub both write "Description:" then "Faculty Script:" and the
  // set-up notes; the description is the summary, the rest faculty notes.
  const parts = sections(desc, ['Description:', 'Faculty Script:']);
  const hasSummary = parts['Description:'] !== undefined;
  scenario.overview.summary = cut(hasSummary ? parts['Description:'] : desc, 20000);
  const facultyNotes = cut(hasSummary ? [parts[''], parts['Faculty Script:']].filter(Boolean).join('\n\n') : '', 20000);
  if (facultyNotes) scenario.faculty.facilitators.push({ role: 'Faculty notes (imported)', responsibilities: facultyNotes, required: '' });

  for (const eq of kids(kid(node, 'EquipmentCheckList'), 'EquipmentNeeded')) {
    const [head, ...body] = clean(textOf(eq)).split('\n');
    if (!head) continue;
    if (/^moulage/i.test(head)) { scenario.environment.setup.moulage = cut(body.join('\n'), 20000); continue; }
    const category = cut(head.replace(/^equipment checklists?\s*:?\s*/i, '').replace(/:$/, '') || head, 500);
    for (const line of body.map(clean).filter(Boolean)) {
      if (scenario.environment.equipment.length < 200) scenario.environment.equipment.push({ category, item: cut(line, 500), qty: '' });
    }
  }

  for (const lo of kids(kid(node, 'LearningObjectives'), 'LearningObjective')) {
    const body = clean(textOf(lo));
    const group = /Learner Group:\s*(.*)/i.exec(body);
    if (group) {
      scenario.overview.targetLearners = cut(group[1], 500);
      const pre = /Pre-requisites:\s*([\s\S]*)/i.exec(body);
      if (pre) scenario.overview.prerequisites = cut(pre[1], 20000);
      continue;
    }
    const bucket = /non[\s-]?technical|multi-disciplinary|human factors/i.test(body) ? 'nonTechnical' : 'technical';
    const skip = /^(objective type:|description:|delivery methods:|simulation;?|medical|multi-disciplinary|other|(non[\s-]?)?technical learning objectives)$/i;
    for (const line of body.split('\n').map(clean).filter(l => l && !skip.test(l))) {
      const list = scenario.learningOutcomes[bucket];
      if (list.length < 100) list.push({ id: list.length + 1, outcome: cut(line, 20000), mapping: '' });
    }
  }

  const model = clean(textOf(kid(node, 'TargetedManikin')));
  if (manikin.modelInfo(model)) scenario.manikin = { model };
  else if (model) notes.push(`The theme targets “${model}”, which SimHub can't export to yet; it was set to ${manikin.modelInfo(manikin.DEFAULT_MODEL).label}.`);
}

// Laerdal response id → { key, values: vendor value → SimHub value }, over
// every model, so themes for any model import.
const REVERSE = (() => {
  const out = {};
  for (const [key, models] of Object.entries(CATALOG.params)) {
    for (const map of Object.values(models)) {
      for (const id of map.ids) {
        const entry = out[id] ||= { key, values: {} };
        for (const [neutral, vendor] of Object.entries(map.values || {})) entry.values[vendor] ??= neutral;
      }
    }
  }
  // Older names LLEAP still reads.
  out['Laerdal.Response.Airway.Laryngospasm'] ||= { key: 'laryngospasm', values: { true: 'full', false: 'none' } };
  return out;
})();

function importValue(id, raw) {
  const map = REVERSE[id];
  if (!map) return null;
  const kind = manikin.kindOf(map.key);
  if (Object.keys(map.values).length) {
    const v = map.values[raw];
    return v === undefined ? null : { key: map.key, value: v };
  }
  if (kind === 'toggle') return raw === 'true' || raw === 'false' ? { key: map.key, value: raw === 'true' } : null;
  const n = Number(raw);
  const range = manikin.overallRange(map.key);
  if (!Number.isFinite(n) || (range && (n < range.min || n > range.max))) return null;
  return { key: map.key, value: n };
}

function importPhases(node, scenario, notes) {
  if (!node) return;
  const unknown = new Set();
  let suspect = false;
  for (const view of kids(kid(node, 'EventViews'), 'EventView')) {
    for (const frame of kids(kid(view, 'Frames'), 'ExecutionElement')) {
      if (scenario.progression.length >= 20) { notes.push('Only the first 20 frames were imported.'); return; }
      const values = {};
      // LLEAP 9 times a state with one <Trend>; older files time each value.
      let trend = Math.round(Number(at(frame, 'EntryResponse', 'Trend')?.attrs.Duration_Seconds) || 0);
      for (const r of kids(at(frame, 'EntryResponse', 'Responses', 'SingleValueResponses'), 'SingleValueResponse')) {
        const got = importValue(r.attrs.Id, r.attrs.NewValue);
        if (!got) { unknown.add(`${String(r.attrs.Id).replace('Laerdal.Response.', '')} = ${r.attrs.NewValue}`); continue; }
        values[got.key] = got.value;
        if (manikin.kindOf(got.key) === 'number') trend = Math.max(trend, Math.round(Number(r.attrs.SetDuration_Seconds) || 0));
      }
      // iRIS writes the blood temperature into EtCO₂, CVP and ICP; drop those.
      for (const k of ['etco2', 'cvp', 'icp']) {
        if (values[k] !== undefined && values[k] === values.temp) { delete values[k]; suspect = true; }
      }
      const desc = clean(textOf(kid(frame, 'Description')));
      const transition = /^Transition Notes\s*:\s*(.*)$/im.exec(desc);
      const settings = Object.fromEntries(manikin.SETTINGS.filter(p => values[p.key] !== undefined).map(p => [p.key, values[p.key]]));
      if (settings.tempPeri !== undefined && settings.tempPeri === values.temp) delete settings.tempPeri;
      const bp = values.bpSys !== undefined ? `${values.bpSys}${values.bpDia !== undefined ? `/${values.bpDia}` : ''}` : '';
      const num = (k) => values[k] === undefined ? '' : String(values[k]);
      const name = clean(textOf(kid(frame, 'DisplayName'))).replace(/^\d+\.\s+/, '');
      scenario.progression.push({
        phaseName: cut(name || clean(textOf(kid(view, 'DisplayName'))) || `Phase ${scenario.progression.length + 1}`, 500),
        trigger: cut(transition ? transition[1] : '', 20000),
        duration: '',
        vitals: { hr: num('hr'), rr: num('rr'), spo2: num('spo2'), bp, temp: num('temp'), gcs: '' },
        patientPresentation: { appearance: '', mood: '', communication: '', keyLines: '' },
        investigations: [], expectedActions: [], cues: [],
        manikin: { trendSeconds: Math.min(trend, manikin.MAX_TREND_SECONDS), notes: cut(desc.replace(/^Transition Notes\s*:.*$/im, '').trim(), 4000), settings }
      });
    }
  }
  if (suspect) notes.push('EtCO₂, CVP or ICP equal to the temperature were left out: iRIS exports the temperature into those fields by mistake.');
  if (unknown.size) notes.push(`Not imported (SimHub doesn't support these settings or values yet): ${[...unknown].slice(0, 12).join('; ')}${unknown.size > 12 ? '; …' : ''}.`);
}

// Read a .thx into a new scenario. `fileName` (without folders) names it.
// Returns { scenario, attachments: [{ name, data }], notes: [string] }.
function importTheme(buffer, fileName = 'Imported theme.thx') {
  const entries = readZip(buffer);
  const find = (name) => entries.find(e => e.name.toLowerCase() === name.toLowerCase());
  if (!find('Scenario.xml')) throw new Error('This isn\'t an LLEAP theme or scenario: it has no Scenario.xml.');
  const xml = (name) => {
    const e = find(name);
    if (!e) return null;
    try { return parse(e.data); } catch (err) { throw new Error(`${name} couldn't be read: ${err.message}`); }
  };
  const base = clean(path.basename(String(fileName).replace(/\\/g, '/'), path.extname(String(fileName)))) || 'Imported theme';
  const notes = [];
  // Theme names are often "Site - Course - Year - Topic": the code uses the
  // last part, which tells scenarios in one folder apart.
  const topic = base.split(/\s+-\s+/).filter(Boolean).pop() || base;
  const scenario = {
    code: cut(`LLEAP-${topic.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'theme'}`, 500),
    title: cut(base, 500),
    version: '0.1',
    overview: { summary: '', targetLearners: '', prerequisites: '', modality: 'High-fidelity manikin', location: '' },
    learningOutcomes: { technical: [], nonTechnical: [] },
    patientInfo: { demographics: {}, background: { presentingComplaint: '', history: '', pastMedicalHistory: '', currentMedications: '', allergies: '', socialHistory: '', ice: '' } },
    handover: [],
    faculty: { facilitators: [], inScenarioRoles: [] },
    environment: { setup: {}, equipment: [], medications: [] },
    progression: [],
    manikin: { model: manikin.DEFAULT_MODEL }
  };
  importInfo(xml('ScenarioInfo.xml'), scenario, notes);
  importPatient(xml('ScenarioPatient.xml'), scenario, notes);
  importPhases(xml('Scenario.xml'), scenario, notes);
  const attachments = entries
    .filter(e => /^labs\//i.test(e.name) && IMAGE_OR_PDF.test(e.name) && e.data.length)
    .map(e => ({ name: path.posix.basename(e.name), data: e.data }));
  return { scenario, attachments, notes };
}

// Approximate .thx size for a scenario before building it: the template,
// the XML (a few times the scenario's JSON at most) and the lab files, which
// are stored as-is. `labBytes` is the total size of its PDF/PNG/JPEG files.
const TEMPLATE_BYTES = TEMPLATE_FILES.reduce((n, name) => n + fs.statSync(path.join(TEMPLATE_DIR, name)).size, 0);
function estimateThemeBytes(scenario, labBytes = 0) {
  return TEMPLATE_BYTES + 4 * Buffer.byteLength(JSON.stringify(scenario)) + labBytes + 4096;
}

module.exports = { buildTheme, importTheme, themeFileName, safeName, estimateThemeBytes, exportProblems: manikin.exportProblems, LAB_TYPES };
