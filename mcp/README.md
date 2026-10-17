# SimHub MCP server

Lets an AI assistant draft scenarios straight into SimHub. It works with
Claude Desktop, Claude Code, or any app that supports the Model Context
Protocol (MCP).

You can then ask, for example:

> Draft an ASPiH scenario on hyperkalaemia for FY1 doctors, about 15 minutes,
> three phases, and add it as a draft for the Foundation Year 1 Induction
> programme.

The assistant reads SimHub's scenario template, writes the scenario, checks it,
and saves it as a **draft**. Nothing an assistant creates is usable until a
clinician reviews it in SimHub and chooses **Approve for use**.

## Where your data goes

When an assistant uses these tools, **the scenarios it reads and writes pass
through the AI provider behind that assistant** (for Claude, Anthropic), under
that provider's terms. Check that the provider and plan meet your
organisation's requirements before connecting one, keep scenarios free of
identifiable patient information, and give the key to the least-privileged
user that will do. See [Where SimHub data goes](../docs/data-flows.md).

## What you need

- Node.js 22 or later on the computer running the assistant.
- A SimHub **API key**. An Admin creates it under **Users → API keys**. The key
  acts as one user, with that user's role:
  - **Admin** keys can draft into any programme.
  - **Editor** keys can only draft for that Editor's programmes.
  - **Read-Only** keys can only read.
- The address of your SimHub server, e.g. `http://localhost:3000`.

## Set up

```bash
cd mcp
npm install
```

### Claude Desktop

Open **Settings → Developer → Edit Config** and add a `simhub` entry. SimHub
shows this snippet, with your key filled in, when you create a key:

```json
{
  "mcpServers": {
    "simhub": {
      "command": "node",
      "args": ["/absolute/path/to/simhub/mcp/simhub-mcp.js"],
      "env": {
        "SIMHUB_URL": "http://localhost:3000",
        "SIMHUB_API_KEY": "shk_…"
      }
    }
  }
}
```

Restart Claude Desktop. **simhub** then appears in its tools.

### Claude Code

```bash
claude mcp add --transport stdio simhub \
  --env SIMHUB_URL=http://localhost:3000 \
  --env SIMHUB_API_KEY=shk_… \
  -- node /absolute/path/to/simhub/mcp/simhub-mcp.js
```

## Tools

| Tool | What it does |
| --- | --- |
| `get_template_schema` | The scenario template, with a description of every field. |
| `list_programmes` | Programmes (courses) and their scenario ids. |
| `search_scenarios` | Scenario summaries, optionally filtered, showing draft or approved. |
| `get_scenario` | One scenario in full. |
| `validate_scenario` | Checks a scenario without saving; returns field-level errors. |
| `create_draft_scenario` | Saves a new draft, optionally for an intended programme. |
| `update_draft_scenario` | Replaces a draft (approved scenarios can only be changed in SimHub). |
| `add_to_programme` | Adds *approved* scenarios to a programme (Admin keys). |
| `attach_file` | Uploads a PDF or image from this computer to a draft's Files tab. |

## Safety

- **Clinical review is required.** Drafts are hidden from Read-Only faculty and
  can't join a programme until someone approves them. Check every dose,
  observation and result. AI models can be confidently wrong.
- **No identifiable patient data.** Don't paste real patient notes into an AI
  assistant unless your organisation's information governance policy allows
  it. Anonymise "based on a real case" scenarios first.
- **Limited keys.** API keys can never delete anything, and can't reach user
  administration, backups or the recycle bin. Revoke a key in
  **Users → API keys** and it stops working immediately.
- **Local files.** `attach_file` reads files from the computer the assistant
  runs on. It only accepts absolute paths to PDF and image files, and SimHub
  checks the file's real content.

## Using the API directly

The MCP server is a thin wrapper around SimHub's HTTP API, which scripts can
call directly. Send the key as `X-API-Key: shk_…`, or as
`Authorization: Bearer shk_…`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/schema/scenario` | The scenario JSON Schema. |
| `POST /api/scenarios/validate` | Validate without saving → `{ valid, errors }`. |
| `POST /api/scenarios` | Create a draft. Optional `programmeId` sets the intended programme. |
| `GET /api/scenarios`, `GET /api/scenarios/:id` | Read scenarios. |
| `PUT /api/scenarios/:id` | Replace a draft. |
| `GET /api/programmes` | List programmes. |
| `POST /api/programmes/membership` | Add approved scenarios to a programme (Admin keys). |
| `GET`/`POST /api/scenarios/:id/files` | List files, or upload one to a draft (raw body, `X-File-Name` header). |

Validation errors come back as `400` with one plain-language message per field,
e.g. `errors: [{ "path": "overview.totalSessionTime", "message": "Total session time must be at least 55 minutes to fit the scenario (15), debrief (30) and prebrief (10)." }]`.
Besides the schema, the server checks that review dates are real dates
(`YYYY-MM-DD`; `DD/MM/YYYY` is accepted and stored as `YYYY-MM-DD`), that the
next review isn't before the last, and that the whole session covers the
scenario, debrief and prebrief. A draft can only be approved once the
template's governance details are in (version, review dates, authors, clinical
and educational sign-off, summary, target learners and timings); until then,
approval returns `409` with a `missing` list. `POST /api/scenarios/validate`
also returns `readiness: { ready, missing }`.
