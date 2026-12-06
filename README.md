# SimHub

**A free, open-source scenario management system for clinical simulation
teams.**

Write your scenarios once in a structured, ASPiH-aligned format, organise them
into course programmes, and plan each debrief with a built-in Diamond structure —
all from one web app that runs entirely on your own hardware.

It is built for simulation centres, clinical skills departments and education
teams who want the structure of a commercial simulation platform without the
licence fees, per-seat pricing, or handing their scenario library to a
third-party cloud.

| Sign in | Home |
| --- | --- |
| ![The SimHub sign-in screen: the statement and an ECG trace on a dark monitor panel beside the sign-in card](public/screenshots/01_login_screen.png) | ![The home page: a greeting and search on a dark monitor panel, a Needs your attention list of overdue reviews, drafts and unassigned scenarios, and four library figures](public/screenshots/02_dashboard.png) |
| **Programme scenarios** | **Scenario document** |
| ![A programme's scenarios as cards, each with its status pill, code, summary, learners and timing](public/screenshots/03_programme.png) | ![A scenario's faculty brief: status, version and review dates on one line under the title, then the patient, scenario and observations](public/screenshots/04_details.png) |
| **User administration** | **Scenario editor** |
| ![The user administration table with roles and programme access](public/screenshots/05_users.png) | ![The step-by-step scenario editor: a sidebar of sections with progress, and the overview step's fields](public/screenshots/06_editor.png) |

## Why it exists

If you are currently managing scenarios in Word documents and shared drives — or
paying for a commercial platform — here is what SimHub offers:

| | SimHub | Typical paid platform | Word docs + shared drive |
| :--- | :--- | :--- | :--- |
| **Cost** | £0, forever (MIT licence) | Annual licence, often per-seat | "Free", but unstructured |
| **Your data** | Stays on your own machine or server | Vendor's cloud | Scattered, versioning by filename |
| **Users and scenarios** | Unlimited | Often tiered | Unlimited |
| **Structure and governance** | Enforced ASPiH-aligned template, version history, review dates | Varies | Manual, inconsistent |
| **Scenario detail** | Phase-by-phase vitals, cues, expected actions and Diamond debrief plan in one document, exportable to PDF | Usually yes | Printed sheets |
| **If the vendor disappears** | Nothing changes — you have the code and the data | Migration project | — |

Because your entire scenario library lives in plain, human-readable JSON files
on your own hardware, there is **no vendor lock-in**, and SimHub itself sends
nothing elsewhere: the server makes no outbound connections and the web app
loads nothing from third parties. The one exception is optional and under your
control: if you connect an AI assistant through the [MCP server](mcp/README.md),
the scenarios it reads go to that assistant's provider.
[Where SimHub data goes](docs/data-flows.md) sets out every flow for your
information governance team.

### What SimHub is not (yet)

Honesty helps you evaluate. SimHub does not control manikins live, and does
not do audiovisual capture or video-assisted debriefing, learner-facing
accounts or assessment scoring, or LMS integration. SimHub has no live run
screen: it prepares and documents your *scenarios* and their debriefs, and
exports them as files your manikin software runs (Laerdal LLEAP themes today).
Its session checklists are prompts to talk through on the day, not a record:
nothing is ticked or stored per session.
It does not replace your AV system or your manikin software.

## What it does

**Plan and write** — A guided scenario builder covering everything the
[ASPiH](https://aspih.org.uk/) standards expect: an overview and session timing
first, then learning outcomes (technical and non-technical), patient
demographics and clinical background, SBAR handovers, faculty and
simulated-participant roles with scripts, equipment and medication checklists,
environment setup, multi-phase clinical progression with target vitals, the
prebrief and Diamond debrief, and finally governance, sign-off and an explicit
review of each ASPiH standard. Each step says what "complete" means; drafts
save at any time, and a final Review step lists what's still needed and
previews the faculty brief before the scenario is marked ready for use. Start
blank, from a setup-only structure, or from a copy of an existing scenario.

**Categorise** — Admins can group programmes into colour-coded categories (for
example *Undergraduate*, *Foundation*, *Nursing & Midwifery*). The programmes
page then shows them as coloured tabs: pick one to see just its programmes, or
**All** to see every programme grouped by category. Categories can be renamed,
recoloured, reordered and deleted; deleting one never deletes its programmes.

**Organise** — The dashboard opens on your curriculum programmes (for example
*Year 5 Undergraduate Medicine*, *FY1 Induction*); open one to see its
scenarios, or browse the full library. Search across programmes and scenarios
instantly, and track review-due dates so nothing quietly goes out of date.

**Review** — The **Reviews** page is the library's review schedule: when each
scenario was written, when it was last reviewed and by whom, and when it's next
due. Overdue and due-soon scenarios are highlighted, and the figures at the top
(overdue, due within 30 days, due in 31–90 days, no valid date, current) filter
the list, alongside search, programme and reviewer filters and sortable
columns. Editors and Admins can record a review (date, reviewer, outcome,
notes, next due date from a 6-month to 3-year cycle) for one scenario or many
at once, move due dates with a reason, bulk-rename titles or codes (find and
replace, prefix or suffix, or one by one, with a preview and Undo), and copy
scenarios with their own name and programme, optionally starting the copy's
review afresh. Every review and change of due date is kept in the scenario's
review history, shown in its full document, and the schedule exports to CSV.

**Brief** — Every scenario opens on a one-page faculty brief: the patient
(demographics, allergies, presenting complaint), the scenario summary and
timings, starting observations and the SBAR handover. Switch to the full,
colour-coded document for everything else.

**On the day** — **Checklists** holds the questions for the technician and
the educator to work through before and after a simulation session: is
everything in the AV room working, has the defib trolley been checked, is the
moulage set up as per iRIS, who will end the scenario at 15 minutes. Each
question is grouped by when it applies and numbered, with the things it covers
listed underneath, at a size that reads on a tablet; **Print** gives each
checklist its own A4 page. They're prompts, not forms: nothing is ticked or
recorded. Admins can reword, reorder, add and remove questions, add sections
and checklists, or restore the original wording.

**Organise** — The Organiser shows every programme (course) side by side, with the
scenarios in each and a column for scenarios not yet in any. Admins drag
scenarios to move them, hold Option/Alt to copy, drop them on "Not in a
programme" to remove them, or reorder them within a programme. Every change can
be undone. A matrix view lays scenarios against programmes with one checkbox
per cell, so overlaps are obvious at a glance. Copying can share one scenario
between programmes or make an independent duplicate (attached files included).

**Get started** — New faculty are offered a one-minute welcome tour the first
time they sign in. It spotlights where things live (programmes, search,
categories, a scenario's brief and full document, the organiser), with extra
stops for what Editors and Admins can do. Anyone can replay it from the menu
under their name. For more than the tour, the built-in **Guide** has
step-by-step articles on every main feature, searchable and written for each
role; the **?** button in the top bar opens the article for the page you're
on.

**Draft with AI** — Admins can issue API keys so scripts and AI assistants can
work with the library. The bundled MCP server ([`mcp/`](mcp/README.md)) lets
Claude Desktop, Claude Code or any MCP-capable assistant draft a scenario from a
plain request. Everything it creates is validated against the template and
arrives as a **draft**, hidden from Read-Only faculty and kept out of programmes
until a clinician reviews it and chooses **Approve for use**.

**Files** — Attach PDFs and images (handouts, ECGs, X-rays, photos of the set-up)
to each scenario and view them in place. Editors can upload by drag and drop,
rename, copy or move files to another scenario, and delete them.

**Program the manikin** — Each phase of a scenario is also a patient state for
the manikin. Choose the simulator (SimMan 3G, 3G Mystic, 3G Trauma, Essential,
Essential Bleeding, SimMan ALS, SimJunior, SimBaby, SimNewB, SimMom or
MamaAnne, as LLEAP names them). Heart rate, respiratory rate, SpO₂, BP and
temperature come from the phase's observations (entered once); a **Manikin**
panel in each phase adds everything else that simulator supports, with LLEAP's
own option names: all its heart rhythms, extrasystoles and PEA; EtCO₂ and
cyanosis; lung compliance, airway resistance and pneumothorax; tongue oedema,
tongue fallback, pharyngeal swelling, laryngospasm, trismus and neck
movement; pupils, light reaction, eyelids, blinking and convulsions; bleeding
ports, sweating, secretions and urine; heart, lung and bowel sounds;
peripheral temperature, CVP, ICP, PAP, wedge pressure and cardiac output;
how long the manikin takes to reach the values (at once, or over 30 s to 15
min); and notes for the operator. Values are checked as LLEAP checks them,
including limits that depend on the rhythm (complete heart block 10–50 bpm;
in VF the heart rate is set to 0). Anything left blank carries over from the
previous phase, so each state is complete and the operator can jump to any
phase. The scenario page's **Manikin** tab shows every phase side by side, says
plainly what needs fixing before export ("Phase 2: BP “low” isn't a reading the
manikin can use"), and **exports a Laerdal LLEAP theme** (`.thx`) for Manual
mode, laid out like LLEAP's own themes: one frame per phase (the first starts
the manikin from its defaults), the patient and learner brief, objectives,
equipment, and the scenario's PDFs and images as learner documents. Files are
named `<code> - <title>.thx`, so a newer export replaces the old one in the
LLEAP themes folder.

**Versions and bulk export** — Changing a scenario's version number keeps a
read-only copy of the version before it. The Manikin tab lists earlier
versions, compares their manikin settings with the current one, and exports any
of them. **Export for LLEAP** on a programme (or the whole library), or for a
selection on the Reviews page, downloads one ZIP of themes with a
`manifest.csv` of files, versions and anything skipped (with the reason).

**Import from LLEAP** — **Import LLEAP themes** turns existing `.thx` files
(including those made with iRIS) into draft scenarios: patient, learner brief,
objectives, equipment, phases with their observations and manikin settings, and
the learner documents as attached files, ready for review. Settings SimHub
doesn't support yet are listed rather than silently dropped.

**Import from iRIS** — Administrators can migrate scenarios authored in iRIS:
drop any number of its "All / Technical Briefing" PDFs onto **Import from
iRIS**, check what was read (patient, learners, phases and readings, SBAR,
faculty, equipment, debrief points), pick a programme for each, and import
them as drafts with the original PDF attached. PDFs are read in the browser
with pdf.js served by SimHub; nothing leaves your server.

**Debrief** — Each scenario carries a debrief plan based on the Diamond
structure (Jaye, Thomas & Reedy, 2015): description, a transition that
acknowledges how it felt, analysis points on technical and non-technical
skills, and application to practice with take-home messages.

**Govern** — Role-based access (Admin / programme-scoped Editor / Read-Only),
full user administration with bulk operations, forced password rotation for
provisioned accounts, scenario version history, a recycle bin for accidental
deletions, one-click JSON backup and restore, and PDF export of any scenario for
printing or sharing.

## Run it

You do not need to be a developer for either route. If you can install a program
and copy a few commands into a terminal, you can run SimHub. There is no
database server to set up and no build step.

### With Docker (recommended)

The published image is the easiest way to run SimHub reliably on a departmental
server, a NAS, or even a Raspberry Pi — it is built for both x86 and ARM. It is
small (~60 MB), runs as an unprivileged user, reports its own health, and shuts
down gracefully so no data is lost on restarts.

```bash
curl -fsSL -o compose.yaml \
  https://raw.githubusercontent.com/authorTom/simhub/main/compose.yaml
curl -fsSL -o .env.example \
  https://raw.githubusercontent.com/authorTom/simhub/main/.env.example
cp .env.example .env    # then edit if you need TRUST_PROXY, a different port, etc.

docker compose up -d                     # start (pulls the image)
docker compose ps                        # confirm STATUS shows "(healthy)"
docker compose logs simhub               # confirm it started
docker compose exec simhub node seed.js  # optional: load the example scenario
```

Open **`http://<server>:3000`** and sign in as the default administrator — see
[First sign-in](#first-sign-in) below. You do not need the source checked out on
the server.

That serves plain HTTP, which is fine on one trusted machine. For a server
other people reach over a network, use the HTTPS deployment in
[`deploy/`](deploy/compose.https.yaml) instead: see
[Deploying SimHub securely](docs/deployment-hardening.md).

Or without compose, in one command:

```bash
docker run -d --name simhub \
  -p 3000:3000 \
  -v simhub-data:/app/data \
  --restart unless-stopped \
  ghcr.io/authortom/simhub:0.10
```

Updating:

```bash
docker compose pull && docker compose up -d
```

The new container starts against the same data volume, and persisted sessions
mean your faculty are not even signed out. The compose files follow `:0.10`,
so `pull` brings fixes (0.10.1, 0.10.2, …) but a feature release such as 0.11
only when you change the tag, after reading its notes in
[CHANGELOG.md](CHANGELOG.md) or on the
[releases page](https://github.com/authorTom/simhub/releases).

| Tag | Meaning |
| :--- | :--- |
| `ghcr.io/authortom/simhub:0.10` | Newest 0.10.x release (recommended) |
| `ghcr.io/authortom/simhub:0.10.0` | Exactly one release (best for pinning and rollback) |
| `ghcr.io/authortom/simhub:latest` | Current state of `main`, between releases |
| `ghcr.io/authortom/simhub:sha-<commit>` | Immutable build of a specific commit |

The version you're running is at the foot of the menu under your name in
SimHub. A release shows as `v0.10.0`; anything built between releases ends in
`-dev` and its commit, such as `v0.10.0-dev+1a2b3c4`.

To build the image yourself instead — on an air-gapped network, for instance:

```bash
git clone https://github.com/authorTom/simhub.git
cd simhub
docker build -t simhub .
docker run -d --name simhub -p 3000:3000 -v simhub-data:/app/data --restart unless-stopped simhub
```

### From source

The quickest way to try it on your own machine. The only prerequisite is
[Node.js](https://nodejs.org/) (the free LTS version).

```bash
git clone https://github.com/authorTom/simhub.git
cd simhub
npm install
npm run seed     # loads a complete worked example scenario
npm start
```

Open **<http://localhost:3000>** and sign in as the default administrator (see
[First sign-in](#first-sign-in)). The seeded example — a full Acute Pulmonary
Embolism scenario ("Sam Phillips") mapped to an undergraduate curriculum — is a
good way to explore every feature before writing your own.

> No `git`? Download the project as a ZIP from GitHub (green **Code** button →
> *Download ZIP*), unzip it, and run the last three commands inside the folder.

### First sign-in

A new install starts with one administrator:

| Email | Password |
| :--- | :--- |
| `admin@simhub.local` | `admin123@` |

The first sign-in must choose a new password before anything else works, and
the default password then stops working. Until that happens, anyone who can
reach the site and knows the default can take the administrator account, so
**sign in and change it straight after deploying**. The default is only
created when the data folder holds no accounts at all; a restart never resets
an existing password.

To start with your own administrator instead, set `SIMHUB_ADMIN_EMAIL` and
`SIMHUB_ADMIN_PASSWORD_FILE` (a Docker secret) or `SIMHUB_ADMIN_PASSWORD`
before the first start. To have no default account at all, set
`SIMHUB_SEED_DEFAULT_ADMIN=0`: SimHub then prints a one-time **setup code** in
its log (`docker compose logs simhub`, or the terminal running `npm start`).
Open SimHub, enter the code, and choose the first administrator's name, email
and password. Only someone who can read the server's log can do this, and the
code stops working once an administrator exists.

Everyone else is added by an administrator on the **Users** page. Passwords an
administrator sets are **provisional**: the owner must choose their own at
first sign-in before anything else works. Anyone can turn on **two-step
sign-in** (a code from an authenticator app) from the account menu, and
`SIMHUB_REQUIRE_MFA` can make it compulsory.

> **Upgrading from an earlier release?** If the old `admin@simhub.local` or
> `faculty@simhub.local` account still has its published default password and
> was never signed into, it is now locked. Sign in with another administrator
> and set it a new password, or use the setup code SimHub prints when no
> usable administrator is left.

### User roles

| Role | What they can do |
| :--- | :--- |
| **Admin** | Everything: scenarios, programmes, users, backups, recycle bin. |
| **Editor** | Create and edit scenarios, but **only within programmes an Admin has allocated to them**. Read-only everywhere else. Ideal for course leads who own their own content. |
| **Read-Only** | Browse programmes and scenarios, view scenario detail sheets and attached files, and export scenarios to PDF. Cannot change anything. |

## Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on |
| `TRUST_PROXY` | *(unset)* | Set to `1` behind a reverse proxy, so rate-limiting and the audit trail see real client addresses and HTTPS is recognised |
| `SIMHUB_REQUIRE_HTTPS` | *(off)* | `1` refuses plain HTTP (GETs redirect to HTTPS) |
| `SIMHUB_COOKIE_SECURE` | *(automatic)* | `1` always marks the session cookie `Secure` |
| `SIMHUB_REQUIRE_MFA` | `off` | `admins` or `all` makes two-step sign-in compulsory |
| `SIMHUB_SESSION_IDLE_HOURS` | `8` | Sign out after this long without activity |
| `SIMHUB_SESSION_MAX_HOURS` | `12` | Sign out this long after sign-in, however active |
| `SIMHUB_ADMIN_EMAIL`, `SIMHUB_ADMIN_PASSWORD(_FILE)` | *(unset)* | First administrator, instead of the default one |
| `SIMHUB_SEED_DEFAULT_ADMIN` | `1` | `0` starts a new install with a one-time setup code instead of `admin@simhub.local` |
| `SIMHUB_AUDIT_STDOUT` | `1` | `0` keeps audit entries out of stdout |
| `SIMHUB_DATA_DIR` | `./data` | Where all data is kept |
| `SIMHUB_MAX_BULK_EXPORT_MB` | `500` | Largest LLEAP bulk export (ZIP of themes) |
| `SIMHUB_BACKUP_KEY(_FILE)` | *(unset)* | Key for encrypted backups |
| `SIMHUB_UMAMI_URL`, `SIMHUB_UMAMI_WEBSITE_ID` | *(unset)* | Count page views with [Umami](https://umami.is) (off unless both are set; see [data flows](docs/data-flows.md#usage-analytics-umami)) |
| `SIMHUB_UMAMI_API_KEY(_FILE)` or `SIMHUB_UMAMI_USERNAME` + `SIMHUB_UMAMI_PASSWORD(_FILE)` | *(unset)* | Lets the server read the figures for the Admin-only **Analytics** page |

Copy [`.env.example`](.env.example) to `.env` and adjust. Everything else —
scenarios, programmes, users, roles — is managed inside the app.

## Running SimHub for a department

For a single sim suite, the Docker quick start above (or `npm start` on any
spare machine — modest hardware is fine) is genuinely enough. For a shared
departmental installation:

- **Put it behind HTTPS.** [`deploy/compose.https.yaml`](deploy/compose.https.yaml)
  runs SimHub behind Caddy with automatic certificates and a locked-down
  container; [Deploying SimHub securely](docs/deployment-hardening.md) covers
  nginx and other proxies, and has a checklist.
- **Set `TRUST_PROXY=1`** when behind a proxy. Leave it unset when clients
  connect directly.
- **Turn on two-step sign-in** for administrators at least
  (`SIMHUB_REQUIRE_MFA=admins`).
- **Ship the audit trail.** Audit entries are written to `data/audit/` and to
  stdout; send container logs to your central log platform.
- **Protect the `data/` folder.** It holds password hashes, two-step secrets
  and session hashes. It is never served over the web; SimHub writes its
  credential files owner-only. Encrypt the disk it lives on.
- **One organisation per installation.** Programmes organise content; they
  don't separate organisations from each other.
- **Restarts are painless.** Active sign-ins persist across restarts and
  redeploys, so updating SimHub does not sign your faculty out mid-session.
- **Monitoring.** `GET /api/health` is an unauthenticated liveness endpoint for
  uptime checks and container orchestrators.

## How it's built

Node.js + Express backend, flat-file JSON persistence, vanilla HTML/CSS/JS
frontend — no build step, no framework. The only runtime dependency is Express.

```text
simhub/
├── .github/workflows/         # CI: builds and publishes the Docker image
├── data/                      # Flat-file JSON database (git-ignored)
│   ├── scenarios/             # One file per scenario
│   ├── programmes/            # Programme tracks
│   ├── recycle_bin/           # Soft-deleted scenarios
│   ├── files/                 # Attached PDFs and images, one folder per scenario
│   ├── versions/              # Earlier versions of each scenario (read-only)
│   ├── api_keys.json          # API keys (hashed), for scripts and AI assistants
│   ├── categories.json        # Programme categories (name, colour, order)
│   ├── checklists.json        # Session checklists, once an Admin edits them (built-in wording until then)
│   ├── users.json             # Faculty accounts (hashed credentials)
│   └── sessions.json          # Persisted sign-in sessions
├── public/                    # Frontend static files
│   ├── css/tokens.css         # Design tokens (colour, type, space) — see design.md
│   ├── css/style.css          # Component and layout styles
│   ├── js/                    # SPA logic (api / components / app), plus rules.js:
│   │                          #   the date, timing, readiness and search rules
│   │                          #   shared by the editor, the server and the tests,
│   │                          #   manikin.js: brand-neutral manikin rules, and
│   │                          #   manikin-catalog.js: models and settings (generated)
│   └── index.html             # Application shell
├── exporters/                 # Manikin file formats (no dependencies)
│   ├── zip.js, xml.js         #   minimal ZIP and XML readers/writers
│   └── laerdal-lleap/         #   LLEAP theme (.thx) export and import; template/
│                              #   holds Laerdal's standard files, copied unchanged;
│                              #   catalog.json maps settings to Laerdal ids per model;
│                              #   tools/build-catalog.js regenerates it from LLEAP
├── mcp/                       # MCP server for AI assistants (separate package)
├── design.md                  # Design system: tokens, type, components, a11y rules
├── Dockerfile                 # Production container image
├── compose.yaml               # Departmental deployment recipe (pull-based)
├── scenario_template.md       # ASPiH scenario blueprint (reference)
├── scenario-schema.js         # Scenario JSON Schema + validator (API and editor)
├── seed.js                    # Example dataset generator
├── server.js                  # Express application server
├── test-qa.js                 # API integration tests
├── test-unit.js               # Unit tests for public/js/rules.js
├── test-manikin.js            # Unit tests for manikin settings and the LLEAP exporter
├── test-ui-manikin.js         # Puppeteer UI tests: Manikin panel and tab, export, versions
├── test-ui-save.js            # Puppeteer UI test: wizard save flow
├── test-ui-ux.js              # Puppeteer UI tests: search, validation, unsaved changes, routes, layout
└── test-ui-editor.js          # Puppeteer UI tests: editor steps, completion, timing, drafts, review, phases, ASPiH
```

Everything is plain JSON in `data/` — one file per scenario, one per programme.
You can read them, diff them, and back them up like any other files. Attached
files sit beside them in `data/files/<scenario id>/`: a `manifest.json` with
names and details, plus the files themselves.

### Tests

```bash
npm run test:unit     # Unit tests for the shared rules (dates, review status, timings, allergies, readiness, sections, ASPiH states, phases, starting points, search) and manikin export (observations, carry-forward, export checks, ZIP/XML, LLEAP theme export and import); no server needed
npm run test          # API integration suite (auth, roles, CRUD, schema, validation rules, readiness, API keys, drafts, categories, organiser, checklists, files, backups, versions, LLEAP export and import)
npm run test:ui       # Puppeteer end-to-end: full scenario wizard save flow
npm run test:ux       # Puppeteer: library search, field validation, unsaved changes, missing data, routes, layout widths
npm run test:editor   # Puppeteer: editor navigation and focus, completion links, timing, drafts, review, phase cards, ASPiH, older records, phone layout
npm run test:manikin  # Puppeteer: Manikin panel, Manikin tab, LLEAP export downloads, versions, bulk export, import, phone layout
npm run test:reviews  # Puppeteer: Reviews page, filters, bulk review and reschedule, CSV, roles
npm run test:checklists # Puppeteer: Checklists page, tabs, print, Read-Only view, Admin editing and restore, phone layout
npm run test:analytics # Starts its own servers and a fake Umami: config checks, off by default, tracker tag and CSP, Admin-only figures, page views sent as templates
npm run test:security # Starts its own servers: first-time setup, fail-closed accounts, cookie sessions and CSRF, cross-site blocking, session expiry, two-step sign-in, audit trail, CSP (with PDF export)
npm run restore:drill -- --ephemeral-key   # backup, encrypted restore and boot on the restored copy
npm run screenshots   # regenerate the README screenshots
```

The API and browser suites (except `test:security`, which runs its own
servers) expect SimHub running with the test administrator:

```bash
SIMHUB_DATA_DIR=/tmp/simhub-test npm run dev   # admin@simhub.local / admin123, for tests only
```

The UI tests and screenshots need Google Chrome installed in a standard
location. The API and UI suites create and delete their own records, so run
them against a disposable data directory (as above), not a live library. CI
runs all of them, plus dependency, secret and container scans, before any image
is published.

### Manikin catalogue

Which simulators SimHub offers, which settings each supports and their values
and ranges come from Laerdal's own capability data, which LLEAP installs. The
generated files (`public/js/manikin-catalog.js` and
`exporters/laerdal-lleap/catalog.json`) are committed; the current ones come
from LLEAP 9.0.4. After an LLEAP upgrade, regenerate them from the folder that
holds `InstructorApplication.exe` (or a copy of its
`ManikinCapabilitiesHelperCsNet.dll` and `UnifiedTranslation.dll`):

```bash
npm run manikin:catalog -- "/path/to/InstructorApplication"
```

The tool reads those two files without running anything. The mapping from
SimHub settings to Laerdal responses is the short `SPEC` list in
`exporters/laerdal-lleap/tools/build-catalog.js`.

## Security

No default accounts (first-time setup needs a code from the server log),
salted scrypt password hashing, brute-force throttling, optional or enforced
two-step sign-in, HttpOnly cookie sessions with CSRF protection and both idle
and absolute expiry, a strict Content Security Policy with no third-party
assets, server-side role enforcement, a hash-chained audit trail, encrypted
backups, and a server that refuses to start on a damaged accounts file.

See [SECURITY.md](SECURITY.md) for how to report a vulnerability, patch
deadlines and known limitations, and [Deploying SimHub securely](docs/deployment-hardening.md)
for running it in production.

## Backing up

All scenarios, programmes, attached files, users and the audit trail are stored
in the `simhub-data` named volume — **the container itself is disposable**.
You can delete and recreate it, or update the image, without losing anything.

- **Encrypted backups**: `scripts/backup.js` writes the whole data directory
  to one AES-256-GCM encrypted, checksummed file; `scripts/restore.js` checks
  and restores it; `scripts/restore-drill.js` proves a restore works and times
  it. Make a key with `node scripts/backup.js --generate-key` and keep it away
  from the backups.

  ```bash
  docker compose exec simhub node scripts/backup.js --out /backups --keep 30
  ```

  [Backup and recovery](docs/backup-and-recovery.md) covers scheduling,
  off-site copies, restoring, restore drills, recovery objectives and
  encryption at rest.
- **From the app**: Admins get one-click **Export** (downloads the whole
  scenario library as a single JSON file) and **Import** from the dashboard
  sidebar. The export holds scenario text only, not accounts, attached files
  or earlier versions, and isn't encrypted, so it's a way to move scenarios,
  not a backup.

Deleted scenarios go to a recycle bin, where an Admin can restore them (with
their files) or erase them permanently (which also deletes their files and
earlier versions). Any scenario can also be exported as a print-styled PDF.

## Contributing

Contributions from the simulation community are very welcome — clinical
educators reporting what a real sim programme needs are just as valuable as
code. Please read the [Contributing Guide](CONTRIBUTING.md).

The full version history lives in [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT — free for any use, including commercial. See [LICENSE](LICENSE).
