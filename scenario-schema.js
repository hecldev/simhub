// The SimHub scenario template as a JSON Schema, plus a small validator.
//
// One schema serves three purposes: it is enforced on every scenario create
// and update, it is published at GET /api/schema/scenario so API clients and
// AI agents can see the exact shape (every field carries a description written
// for that reader), and it backs POST /api/scenarios/validate.
//
// Server-owned fields (`review`, `deletedAt`, `createdAt`, `updatedAt`, `reviewLog`) are
// not part of the schema: the server strips them from requests and manages
// them itself.

const manikin = require('./public/js/manikin.js');

const LONG_TEXT = 20000;
const SHORT_TEXT = 500;
const MAX_ITEMS = 100;

const text = (description, maxLength = LONG_TEXT) => ({ type: 'string', maxLength, description });
const shortText = (description) => text(description, SHORT_TEXT);
const minutes = (description) => ({ type: 'integer', minimum: 0, maximum: 1440, description });
const list = (description, items, maxItems = MAX_ITEMS) => ({ type: 'array', maxItems, items, description });
const obj = (description, properties, required = []) => ({
  type: 'object',
  description,
  properties,
  required,
  additionalProperties: false
});

const SCENARIO_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://simhub.local/schema/scenario.json',
  title: 'SimHub clinical simulation scenario',
  description: 'One ASPiH-aligned clinical simulation scenario. Only `code` and `title` are required, but a useful scenario fills every section. All clinical content (doses, vitals, results) must be realistic and will be checked by a clinician before use. Never include real patient identifiers: use a fictional name and identifier.',
  type: 'object',
  additionalProperties: false,
  required: ['code', 'title'],
  properties: {
    id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$', description: 'Server-assigned identifier. Omit when creating; it is ignored on update.' },
    code: shortText('Short local reference code, e.g. "UHB-FY-DKA-03".'),
    title: shortText('Scenario title, e.g. "Diabetic Ketoacidosis (Alex Morgan)".'),
    version: shortText('Version label, e.g. "1.0".'),
    lastReviewed: shortText('Date last reviewed, YYYY-MM-DD (DD/MM/YYYY is also accepted and stored as YYYY-MM-DD). Must be a real date.'),
    lastReviewedBy: shortText('Who carried out the last review (name and role). Set automatically when a review is recorded on the Reviews page.'),
    nextReviewDue: shortText('Date the next review is due, YYYY-MM-DD (DD/MM/YYYY also accepted). Must be on or after lastReviewed.'),
    authors: shortText('Author names and roles.'),
    clinicalReviewer: shortText('Clinical sign-off reviewer and date. Leave empty for drafts; a clinician fills this in.'),
    educationalReviewer: shortText('Educational sign-off reviewer and date. Leave empty for drafts.'),
    basedOnRealCase: { type: 'boolean', description: 'True if the scenario is adapted from a real case. The case must be fully anonymised.' },
    realCaseNotes: text('If based on a real case: anonymised notes on the source. No identifiable details.'),

    overview: obj('At-a-glance summary and timings.', {
      summary: text('Two or three sentences: what happens and what is being tested.'),
      targetLearners: shortText('Who the scenario is for, and typical group size.'),
      prerequisites: text('Pre-reading or prior learning expected.'),
      modality: shortText('e.g. "High-fidelity manikin", "Simulated patient", "Hybrid", "Virtual".'),
      location: shortText('Where it runs, e.g. "Simulation Ward - Bed 2".'),
      duration: minutes('Scenario run time in minutes, at least 1.'),
      debriefDuration: minutes('Debrief time in minutes.'),
      totalSessionTime: minutes('Whole session in minutes. Must be at least duration + debriefDuration + prebrief.duration.')
    }),

    learningOutcomes: obj('Learning outcomes, split technical / non-technical.', {
      technical: list('Technical (clinical) outcomes.', obj('One outcome.', {
        id: { type: 'integer', minimum: 1, description: 'Position, starting at 1.' },
        outcome: text('The outcome, phrased as something the learner will do.'),
        mapping: shortText('Curriculum mapping, e.g. "FY1 CiP 2 - Clinical Care".')
      })),
      nonTechnical: list('Non-technical (behavioural / human factors) outcomes.', obj('One outcome.', {
        id: { type: 'integer', minimum: 1, description: 'Position, starting at 1.' },
        outcome: text('The outcome.'),
        mapping: shortText('Mapping, e.g. "ANTS - Leadership".')
      }))
    }),

    patientInfo: obj('The simulated patient.', {
      demographics: obj('Fictional demographics. Never use real patient details.', {
        name: shortText('Fictional patient name.'),
        age: shortText('e.g. "42 yrs".'),
        sex: shortText('e.g. "Female", or "Male / Female (Flexible)".'),
        weight: shortText('e.g. "87 kg".'),
        identifier: shortText('Fictional MRN or NHS-style identifier, clearly not real.')
      }),
      background: obj('Clinical background given to learners on request.', {
        presentingComplaint: text('Presenting complaint in the patient\'s words.'),
        history: text('History of presenting complaint.'),
        pastMedicalHistory: text('Past medical history.'),
        currentMedications: text('Current medications with doses.'),
        allergies: text('Allergies and reactions, or "No known drug allergies".'),
        socialHistory: text('Social and family history.'),
        ice: text('Ideas, concerns and expectations.')
      })
    }),

    handover: list('SBAR handovers given to learners at the start.', obj('One SBAR handover.', {
      role: shortText('Who receives it, e.g. "FY1 Doctor / Lead Learner".'),
      situation: text('S: the situation.'),
      background: text('B: relevant background.'),
      assessment: text('A: assessment, with observations.'),
      recommendation: text('R: what is being asked of the learner.')
    }), 20),

    faculty: obj('Faculty and in-scenario roles.', {
      facilitators: list('Facilitator team.', obj('One facilitator role.', {
        role: shortText('e.g. "Session Director / Control Room".'),
        responsibilities: text('What they do.'),
        required: { type: 'string', enum: ['Essential', 'Desirable', ''], description: '"Essential" or "Desirable".' }
      }), 30),
      inScenarioRoles: list('Confederates and simulated participants.', obj('One in-scenario role.', {
        role: shortText('e.g. "Bedside Staff Nurse (Confederate)".'),
        purpose: text('Their purpose in the scenario.'),
        script: text('Key lines or behaviours, including rescue prompts.')
      }), 30)
    }),

    environment: obj('Room set-up, equipment and drugs.', {
      setup: obj('State of the room at scenario start.', {
        location: text('Location and setting.'),
        simulator: text('Simulator or manikin, and how it is dressed.'),
        position: text('Patient position.'),
        monitorSetup: text('What the monitor shows at the start.'),
        vascularAccess: text('Cannulas or lines in place.'),
        oxygenAtStart: text('Oxygen running at the start.'),
        fluidsRunning: text('Fluids running at the start.'),
        moulage: text('Moulage and make-up.')
      }),
      equipment: list('Equipment checklist.', obj('One item.', {
        category: shortText('e.g. "Airway / Breathing", "Circulation".'),
        item: shortText('The item.'),
        qty: shortText('Quantity as text, e.g. "2" or "1 pack".')
      }), 200),
      medications: list('Medications available in the room.', obj('One medication.', {
        drug: shortText('Drug name and purpose.'),
        route: shortText('Route, e.g. "IV", "SC", "Inhaled".'),
        strength: shortText('Strength or preparation, e.g. "10mg in 10mL".'),
        notes: text('Notes, e.g. dosing guidance or cautions.')
      }), 100)
    }),

    progression: list('Scenario phases in order, from baseline to resolution.', obj('One phase.', {
      phaseName: shortText('e.g. "Phase 1 - Baseline".'),
      trigger: text('What moves the scenario into this phase.'),
      duration: shortText('Expected length as text, e.g. "3 - 5 minutes".'),
      vitals: obj('Target observations for this phase, as text without units.', {
        hr: shortText('Heart rate in bpm, e.g. "110".'),
        rr: shortText('Respiratory rate per minute, e.g. "24".'),
        spo2: shortText('Oxygen saturation in %, number only, e.g. "91".'),
        bp: shortText('Blood pressure, e.g. "125/80".'),
        temp: shortText('Temperature in °C, number only, e.g. "37.2".'),
        gcs: shortText('GCS or AVPU, e.g. "15" or "A / 15".')
      }),
      patientPresentation: obj('How the patient looks and sounds.', {
        appearance: text('Appearance.'),
        mood: text('Mood and behaviour.'),
        communication: text('How they communicate.'),
        keyLines: text('Key lines the patient says.')
      }),
      investigations: list('Results available in this phase.', obj('One result.', {
        name: shortText('e.g. "Arterial Blood Gas (ABG) on 2L O2".'),
        result: text('The result as given to learners.')
      }), 50),
      expectedActions: list('What learners should do in this phase.', obj('One action.', {
        role: shortText('Who, e.g. "Lead", "Team".'),
        action: text('The expected action.')
      }), 50),
      cues: list('Cues and rescue prompts for faculty.', obj('One cue.', {
        condition: text('When to use it, e.g. "If learners do not apply oxygen by 6 minutes".'),
        cue: text('What faculty or confederates do or say.')
      }), 50),
      manikin: obj('Manikin programming for this phase, exported as one patient state the operator can apply (e.g. a frame in a Laerdal LLEAP theme). HR, RR, SpO2, BP and temperature are read from `vitals`; set the rest here. Anything left out carries forward from the previous phase.', {
        trendSeconds: { type: 'integer', minimum: 0, maximum: manikin.MAX_TREND_SECONDS, description: 'Seconds the manikin takes to move to these values when the phase is applied; 0 changes them at once.' },
        notes: text('Notes for the manikin operator, shown with the state in the manikin software.', 4000),
        settings: obj('Manikin values not covered by `vitals`. Which ones a simulator supports, and its values and ranges, depend on `manikin.model`; values it lacks are reported when exporting.', Object.fromEntries(manikin.SETTINGS.map(p => {
          const kind = manikin.kindOf(p.key);
          if (kind === 'toggle') return [p.key, { type: 'boolean', description: `${p.label}: true for on, false for off.` }];
          if (kind === 'choice') {
            const choices = manikin.allChoices(p.key);
            return [p.key, { type: 'string', enum: choices.map(c => c.value), description: `${p.label}: ${choices.map(c => `"${c.value}" (${c.label})`).join(', ')}.` }];
          }
          const range = manikin.overallRange(p.key) || {};
          return [p.key, { type: 'number', minimum: range.min, maximum: range.max, description: `${p.label}${p.unit ? ` in ${p.unit}` : ''}${p.hint ? ` (${p.hint})` : ''}.` }];
        })))
      })
    }), 20),

    manikin: obj('Which simulator the scenario is programmed for. Used when exporting to manikin software.', {
      model: { type: 'string', enum: manikin.MODELS.map(m => m.key), description: `Target simulator: ${manikin.MODELS.map(m => `"${m.key}" (${m.label})`).join(', ')}.` }
    }),

    prebrief: obj('Prebrief plan.', {
      lead: shortText('Who leads the prebrief.'),
      duration: minutes('Prebrief length in minutes.'),
      notes: text('Local variations or notes.'),
      checklist: list('Safety and orientation checklist items.', text('One item.', 1000), 50)
    }),

    debrief: obj('Diamond debrief plan (Jaye, Thomas & Reedy, 2015): description, transition, analysis, application.', {
      description: obj('Description phase: learners describe what happened, facts before analysis.', {
        question: text('Question that establishes what happened, e.g. "Can you describe what happened?".'),
        duration: minutes('Minutes.')
      }),
      transition: obj('Transition phase: acknowledge how it felt and move from what happened to why.', {
        question: text('Transition question, e.g. "How did that feel?".'),
        duration: minutes('Minutes.')
      }),
      analysis: list('Analysis points, exploring technical and non-technical skills.', obj('One learning point.', {
        point: text('The learning point.'),
        focus: shortText('"Technical skills" or "Non-technical skills".'),
        question: text('Suggested question or script.')
      }), 30),
      application: obj('Application phase: how learners will apply the learning to their practice.', {
        question: text('Closing question, e.g. "What will you take from this into your clinical practice?".'),
        points: list('Faculty take-home points.', text('One point.', 2000), 30),
        duration: minutes('Minutes.')
      })
    }),

    aspihMapping: list('ASPiH Standards 2023 mapping. Leave a standard out, or set it to "not-reviewed", until someone has reviewed it.', obj('One standard domain.', {
      domain: shortText('The ASPiH domain.'),
      coveredBy: text('Evidence or notes specific to this standard: how this scenario covers it, or what still needs work.'),
      assessment: { type: 'string', enum: ['not-reviewed', 'met', 'needs-work', 'not-applicable'], description: 'Review state: "not-reviewed", "met", "needs-work" or "not-applicable". When given, `status` is set to match.' },
      status: { type: 'boolean', description: 'Earlier form of the review state: true if met. Kept in step with `assessment`; when `assessment` is absent, true reads as "met" and false as "needs-work".' }
    }), 30),

    references: obj('Supporting materials.', {
      guidelines: text('Clinical guidelines.'),
      evidenceBase: text('Evidence base and papers.'),
      preLearning: text('Pre-learning links.'),
      relatedScenarios: text('Related scenarios.')
    }),

    versionHistory: list('Version history, oldest first.', obj('One version entry.', {
      version: shortText('Version label.'),
      date: shortText('Date of the change, YYYY-MM-DD.'),
      author: shortText('Who changed it.'),
      change: text('Summary of the change.')
    }), 200)
  }
};

// Fields the server owns. They are stripped from requests before validation
// and never taken from a client.
// createdAt is when the scenario was first saved in SimHub; updatedAt is its
// last save (used to refuse an edit made to an out-of-date copy); reviewLog is its
// review history (reviews recorded and due dates moved), oldest first.
const SERVER_OWNED_FIELDS = ['review', 'deletedAt', 'createdAt', 'updatedAt', 'reviewLog'];

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value; // string, number, boolean, object
}

function matchesType(value, type) {
  const actual = typeOf(value);
  return actual === type || (type === 'number' && actual === 'integer');
}

// Validate against the subset of JSON Schema used above. Returns a list of
// { path, message } errors (empty when valid), capped so a badly malformed
// body can't produce a huge response.
function validateAgainst(schema, value, path, errors) {
  if (errors.length >= 50) return;
  const here = path || '(scenario)';
  if (schema.type && !matchesType(value, schema.type)) {
    errors.push({ path: here, message: `must be ${schema.type === 'integer' ? 'a whole number' : `a${/^[aeiou]/.test(schema.type) ? 'n' : ''} ${schema.type}`}, got ${typeOf(value)}` });
    return;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push({ path: here, message: `must be one of: ${schema.enum.filter(Boolean).map(v => `"${v}"`).join(', ')}` });
  }
  if (typeof value === 'string') {
    if (schema.maxLength && value.length > schema.maxLength) errors.push({ path: here, message: `must be at most ${schema.maxLength} characters` });
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push({ path: here, message: 'has an invalid format' });
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push({ path: here, message: `must be at least ${schema.minimum}` });
    if (schema.maximum !== undefined && value > schema.maximum) errors.push({ path: here, message: `must be at most ${schema.maximum}` });
  }
  if (Array.isArray(value)) {
    if (schema.maxItems && value.length > schema.maxItems) errors.push({ path: here, message: `must have at most ${schema.maxItems} items` });
    if (schema.items) value.forEach((item, i) => validateAgainst(schema.items, item, `${path}[${i}]`, errors));
  }
  if (schema.type === 'object' && value && typeof value === 'object') {
    for (const key of schema.required || []) {
      if (value[key] === undefined || value[key] === '') errors.push({ path: path ? `${path}.${key}` : key, message: 'is required' });
    }
    for (const [key, child] of Object.entries(value)) {
      const childPath = path ? `${path}.${key}` : key;
      const childSchema = schema.properties && schema.properties[key];
      if (!childSchema) {
        if (schema.additionalProperties === false) {
          const known = Object.keys(schema.properties || {});
          errors.push({ path: childPath, message: `is not a known field${known.length ? ` (expected one of: ${known.join(', ')})` : ''}` });
        }
        continue;
      }
      validateAgainst(childSchema, child, childPath, errors);
    }
  }
}

function validateScenario(scenario) {
  const errors = [];
  validateAgainst(SCENARIO_SCHEMA, scenario, '', errors);
  return errors;
}

module.exports = { SCENARIO_SCHEMA, SERVER_OWNED_FIELDS, validateScenario };
