#!/usr/bin/env node
// SimHub MCP server: lets an AI assistant (Claude Desktop, Claude Code or any
// MCP client) read the scenario template, browse the library, and create or
// update DRAFT scenarios through the SimHub API.
//
// It is a thin wrapper: every permission and validation rule lives in the
// SimHub server, so this file only translates tool calls into API requests.
//
// Configuration (environment variables):
//   SIMHUB_URL      Base URL of SimHub, e.g. http://localhost:3000
//   SIMHUB_API_KEY  An API key created in SimHub under Users → API keys

import { readFile, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

// Released alongside SimHub with the same version number (scripts/release.js).
const { version: VERSION } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const BASE_URL = (process.env.SIMHUB_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.SIMHUB_API_KEY || '';

if (!BASE_URL || !API_KEY) {
  console.error('SimHub MCP server: set SIMHUB_URL and SIMHUB_API_KEY (see mcp/README.md).');
  process.exit(1);
}

const FILE_TYPES = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_FILE_BYTES = 25 * 1024 * 1024;

// One request to SimHub. Throws an Error whose message includes any
// field-level validation errors, so the model can correct itself.
async function simhub(path, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { 'X-API-Key': API_KEY, ...headers } };
  if (body !== undefined) {
    if (Buffer.isBuffer(body)) init.body = body;
    else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json';
    }
  }
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, init);
  } catch (err) {
    throw new Error(`Couldn't reach SimHub at ${BASE_URL}: ${err.message}`);
  }
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const message = (data && data.error) || `SimHub returned HTTP ${response.status}`;
    const details = data && Array.isArray(data.errors)
      ? '\n' + data.errors.map(e => `- ${e.path}: ${e.message}`).join('\n')
      : '';
    throw new Error(message + details);
  }
  return data;
}

const asText = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const asError = (err) => ({ isError: true, content: [{ type: 'text', text: err.message }] });

// Wrap a tool body so API failures come back as tool errors, not crashes.
const tool = (fn) => async (args) => {
  try { return await fn(args); } catch (err) { return asError(err); }
};

const server = new McpServer(
  { name: 'simhub', version: VERSION },
  {
    instructions: [
      'SimHub stores ASPiH-aligned clinical simulation scenarios for faculty.',
      'To add a scenario: call get_template_schema, write the scenario to match it exactly, call validate_scenario, fix every error, then call create_draft_scenario.',
      'Everything created here is a DRAFT. A clinician must review and approve it in SimHub before it can be used or added to a programme. Say so to the user.',
      'Clinical content must be realistic and internally consistent (vitals across phases, doses for the stated weight, investigation results). Flag anything you are unsure of in the summary you give the user.',
      'Never include identifiable patient information. Use fictional names and identifiers, and anonymise any real case the user describes.'
    ].join(' ')
  }
);

server.registerTool('get_template_schema', {
  title: 'Get the scenario template schema',
  description: 'Returns the JSON Schema for a SimHub scenario, with a description of every field. Read this before drafting a scenario; field names and types must match it exactly (unknown fields are rejected).',
  annotations: { readOnlyHint: true, openWorldHint: false }
}, tool(async () => asText(await simhub('/api/schema/scenario'))));

server.registerTool('list_programmes', {
  title: 'List programmes',
  description: 'Lists the programmes (courses) in SimHub with their ids and the ids of the scenarios in each. Use a programme id to say which programme a new draft is intended for.',
  annotations: { readOnlyHint: true, openWorldHint: false }
}, tool(async () => {
  const programmes = await simhub('/api/programmes');
  return asText(programmes.map(p => ({
    id: p.id,
    name: p.name,
    description: p.description || '',
    scenarioIds: p.scenarioIds || []
  })));
}));

server.registerTool('search_scenarios', {
  title: 'Search scenarios',
  description: 'Lists scenarios in SimHub (summaries, including whether each is a draft or approved). Optionally filter by words in the title, code, summary or target learners. Use this to avoid duplicating an existing scenario.',
  inputSchema: {
    query: z.string().optional().describe('Words to match, e.g. "sepsis" or "FY1". Omit to list everything.')
  },
  annotations: { readOnlyHint: true, openWorldHint: false }
}, tool(async ({ query }) => {
  const all = await simhub('/api/scenarios');
  const q = (query || '').trim().toLowerCase();
  const matches = q
    ? all.filter(s => [s.title, s.code, s.summary, s.targetLearners].some(v => String(v || '').toLowerCase().includes(q)))
    : all;
  return asText(matches.map(s => ({
    id: s.id, code: s.code, title: s.title, status: s.status,
    duration: s.duration, targetLearners: s.targetLearners, summary: s.summary
  })));
}));

server.registerTool('get_scenario', {
  title: 'Get a scenario',
  description: 'Returns one scenario in full, by id. Use before update_draft_scenario: change the returned object and send all of it back.',
  inputSchema: { id: z.string().describe('Scenario id, e.g. "scenario_1728390000000".') },
  annotations: { readOnlyHint: true, openWorldHint: false }
}, tool(async ({ id }) => asText(await simhub(`/api/scenarios/${encodeURIComponent(id)}`))));

server.registerTool('validate_scenario', {
  title: 'Validate a scenario',
  description: 'Checks a scenario against the template without saving it. Returns { valid, errors }, each error with a field path and message. Fix every error before creating the draft.',
  inputSchema: { scenario: z.record(z.string(), z.unknown()).describe('The scenario object, shaped like get_template_schema.') },
  annotations: { readOnlyHint: true, openWorldHint: false }
}, tool(async ({ scenario }) => asText(await simhub('/api/scenarios/validate', { method: 'POST', body: scenario }))));

server.registerTool('create_draft_scenario', {
  title: 'Create a draft scenario',
  description: 'Saves a new scenario in SimHub as a DRAFT. It is not usable, and is hidden from Read-Only faculty, until a clinician reviews and approves it in SimHub; approval adds it to the intended programme. Validate first. Do not include an id; SimHub assigns one.',
  inputSchema: {
    scenario: z.record(z.string(), z.unknown()).describe('The full scenario, shaped like get_template_schema. `code` and `title` are required.'),
    programmeId: z.string().optional().describe('Id of the programme this draft is intended for (from list_programmes). Required when the API key belongs to an Editor.')
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}, tool(async ({ scenario, programmeId }) => {
  const body = { ...scenario };
  delete body.id;
  if (programmeId) body.programmeId = programmeId;
  const created = await simhub('/api/scenarios', { method: 'POST', body });
  return asText([
    `Draft created: "${created.title}" (${created.code}), id ${created.id}.`,
    `It needs clinical review: open ${BASE_URL}, find it under "drafts to review" on the dashboard, check it, then choose "Approve for use".`
  ].join('\n'));
}));

server.registerTool('update_draft_scenario', {
  title: 'Update a draft scenario',
  description: 'Replaces a DRAFT scenario with the object you send (approved scenarios can only be changed in SimHub itself). Fetch it with get_scenario, edit it, and send the whole thing back; fields you leave out are removed.',
  inputSchema: {
    id: z.string().describe('Id of the draft to replace.'),
    scenario: z.record(z.string(), z.unknown()).describe('The complete updated scenario.')
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
}, tool(async ({ id, scenario }) => {
  const updated = await simhub(`/api/scenarios/${encodeURIComponent(id)}`, { method: 'PUT', body: scenario });
  return asText(`Draft updated: "${updated.title}" (${updated.code}). It still needs review and approval in SimHub.`);
}));

server.registerTool('add_to_programme', {
  title: 'Add approved scenarios to a programme',
  description: 'Adds APPROVED scenarios to a programme. Drafts are refused until approved (approval adds a draft to its intended programme automatically). Needs an Admin\'s API key.',
  inputSchema: {
    programmeId: z.string().describe('Programme id from list_programmes.'),
    scenarioIds: z.array(z.string()).min(1).describe('Ids of approved scenarios to add.')
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
}, tool(async ({ programmeId, scenarioIds }) => {
  const result = await simhub('/api/programmes/membership', { method: 'POST', body: { action: 'add', scenarioIds, to: programmeId } });
  const prog = (result.programmes || [])[0];
  return asText(`Added ${scenarioIds.length} scenario${scenarioIds.length === 1 ? '' : 's'} to "${prog ? prog.name : programmeId}".`);
}));

server.registerTool('attach_file', {
  title: 'Attach a file to a draft',
  description: 'Uploads a PDF or image (PNG, JPEG, GIF, WebP; up to 25 MB) from this computer to a DRAFT scenario\'s Files tab, e.g. an ECG, X-ray or handout. Give the absolute path. Make sure it contains no identifiable patient information.',
  inputSchema: {
    scenarioId: z.string().describe('Id of the draft scenario.'),
    path: z.string().describe('Absolute path to the file on this computer.'),
    name: z.string().optional().describe('Name to show in SimHub. Defaults to the file name.')
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}, tool(async ({ scenarioId, path, name }) => {
  if (!isAbsolute(path)) throw new Error('Give an absolute path to the file.');
  const type = FILE_TYPES[extname(path).toLowerCase()];
  if (!type) throw new Error('Only PDF, PNG, JPEG, GIF and WebP files can be attached.');
  const info = await stat(path);
  if (!info.isFile()) throw new Error('That path is not a file.');
  if (info.size > MAX_FILE_BYTES) throw new Error('Files can be up to 25 MB.');
  const bytes = await readFile(path);
  const saved = await simhub(`/api/scenarios/${encodeURIComponent(scenarioId)}/files`, {
    method: 'POST',
    body: bytes,
    headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name || basename(path)) }
  });
  return asText(`Attached "${saved.name}" (${Math.round(saved.size / 1024)} KB) to the draft.`);
}));

await server.connect(new StdioServerTransport());
console.error(`SimHub MCP server connected to ${BASE_URL}`);
