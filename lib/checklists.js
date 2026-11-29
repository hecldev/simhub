// Session checklists: prompting questions for faculty on the day of a
// simulation session. They're a reference, not a record: nothing is ticked or
// stored per session. Admins can reword, reorder, add and remove questions.
//
// Shape (data/checklists.json, or the defaults below until an Admin edits):
//   { lists: [ { id, title, intro, groups: [ { id, heading, items: [
//       { id, text, details: [string] } ] } ] } ],
//     updatedAt, updatedBy }
//
// The defaults are the UHB technician and educator checklists, rewritten as
// one question per item with grouped things as short lists underneath.

const crypto = require('crypto');

const LIMITS = {
  lists: 6,
  title: 60,
  intro: 200,
  groups: 8,
  heading: 80,
  items: 40,
  text: 240,
  details: 12,
  detail: 160
};

const DEFAULT_CHECKLISTS = {
  lists: [
    {
      id: 'technician',
      title: 'Technician',
      intro: 'For the allocated technician, at the start and end of every simulation session.',
      groups: [
        {
          id: 'tech-start',
          heading: 'Before the first scenario',
          items: [
            { id: 'tech-simman', text: 'Is Sim Man switched on and free of faults?', details: [] },
            { id: 'tech-av', text: 'Is everything in the AV room working?', details: ['Cameras', 'Microphone', 'Telephone', 'Earpieces'] },
            { id: 'tech-sound', text: 'Can you hear Sim Man clearly in the sim room?', details: [] },
            { id: 'tech-tablets', text: 'Are the tablets charged, with today’s scenarios loaded?', details: [] },
            { id: 'tech-mics', text: 'Are the candidate microphones working?', details: [] },
            { id: 'tech-allocation', text: 'Is the completed allocation sheet in the room?', details: [] },
            { id: 'tech-laptop', text: 'Are today’s scenarios loaded on the technician laptop?', details: [] },
            { id: 'tech-defib', text: 'Has the defib trolley been checked?', details: ['Defib self-check passed (green tick showing)', 'Drug boxes stocked', 'Airway equipment stocked'] }
          ]
        },
        {
          id: 'tech-end',
          heading: 'At the end of the day',
          items: [
            { id: 'tech-clean', text: 'Has Sim Man been cleaned?', details: [] },
            { id: 'tech-tablets-away', text: 'Have the tablets been put away?', details: [] },
            { id: 'tech-room', text: 'Is the sim room clean and tidy, with the sheets changed?', details: [] }
          ]
        }
      ]
    },
    {
      id: 'educator',
      title: 'Educator',
      intro: 'For the educator leading the pre-brief meeting with faculty.',
      groups: [
        {
          id: 'edu-start',
          heading: 'Before the first scenario',
          items: [
            { id: 'edu-debrief-room', text: 'Is the debrief room ready?', details: ['Confidentiality sheets', 'Debrief folder', 'OSAD folder', 'PowerPoint loaded on the laptop', 'Flipchart ready'] },
            { id: 'edu-channels', text: 'Do all staff know how to switch channels?', details: [] },
            { id: 'edu-register', text: 'Are the register and name labels out?', details: [] },
            { id: 'edu-faculty', text: 'Are all expected faculty here?', details: [] },
            { id: 'edu-moulage', text: 'Is the moulage set up as per iRIS, including the patient?', details: ['Door signs', 'Wristbands', 'Notes', 'Supporting documents'] },
            { id: 'edu-roles', text: 'Does every faculty member understand their role?', details: [] },
            { id: 'edu-cues', text: 'Have the technician and faculty agreed the cues?', details: [] },
            { id: 'edu-plant', text: 'Does the plant have their earpiece in?', details: [] },
            { id: 'edu-end-time', text: 'Who in the tech room will end the scenario at 15 minutes?', details: ['Unless agreed otherwise'] }
          ]
        },
        {
          id: 'edu-end',
          heading: 'At the end of each scenario',
          items: [
            { id: 'edu-moulage-back', text: 'Has all the moulage been put back, including Sim Man’s props?', details: [] }
          ]
        }
      ]
    }
  ]
};

const ID_RE = /^[a-z0-9-]{1,64}$/;

function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

// One line of plain text: control characters out, runs of space collapsed.
function cleanLine(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Keep a well-formed id that hasn't been used yet; otherwise make one.
function keepId(raw, prefix, used) {
  const id = typeof raw === 'string' && ID_RE.test(raw) && !used.has(raw) ? raw : newId(prefix);
  used.add(id);
  return id;
}

// Check and tidy an edited set of checklists. Returns { value } or { error }.
// Empty questions, sub-points and sections are dropped rather than refused,
// so a half-finished row in the editor doesn't block a save.
function normaliseChecklists(input) {
  const lists = input && Array.isArray(input.lists) ? input.lists : null;
  if (!lists) return { error: 'Checklists must be a list.' };
  if (lists.length === 0) return { error: 'Keep at least one checklist.' };
  if (lists.length > LIMITS.lists) return { error: `There can be at most ${LIMITS.lists} checklists.` };

  const used = new Set();
  const out = [];
  for (const list of lists) {
    const title = cleanLine(list && list.title, LIMITS.title);
    if (!title) return { error: 'Every checklist needs a title.' };
    const rawGroups = Array.isArray(list.groups) ? list.groups : [];
    if (rawGroups.length > LIMITS.groups) return { error: `“${title}” can have at most ${LIMITS.groups} sections.` };

    const groups = [];
    for (const group of rawGroups) {
      const rawItems = Array.isArray(group && group.items) ? group.items : [];
      if (rawItems.length > LIMITS.items) return { error: `A section of “${title}” can have at most ${LIMITS.items} questions.` };
      const items = [];
      for (const item of rawItems) {
        const text = cleanLine(item && item.text, LIMITS.text);
        if (!text) continue;
        const rawDetails = Array.isArray(item.details) ? item.details : [];
        if (rawDetails.length > LIMITS.details) return { error: `“${text}” can have at most ${LIMITS.details} sub-points.` };
        const details = rawDetails.map(d => cleanLine(d, LIMITS.detail)).filter(Boolean);
        items.push({ id: keepId(item.id, 'q', used), text, details });
      }
      const heading = cleanLine(group && group.heading, LIMITS.heading);
      if (!items.length && !heading) continue;
      if (!heading) return { error: `Every section of “${title}” needs a heading.` };
      groups.push({ id: keepId(group.id, 'g', used), heading, items });
    }
    if (!groups.some(g => g.items.length)) return { error: `“${title}” needs at least one question.` };

    out.push({ id: keepId(list.id, 'list', used), title, intro: cleanLine(list.intro, LIMITS.intro), groups });
  }
  return { value: { lists: out } };
}

function defaultChecklists() {
  return structuredClone(DEFAULT_CHECKLISTS);
}

module.exports = { LIMITS, defaultChecklists, normaliseChecklists };
