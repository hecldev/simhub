# SimHub

**Free, open-source scenario management for clinical simulation teams.**

Write scenarios once in a structured, ASPiH-aligned format, organise them into
course programmes, plan each debrief with the Diamond structure, and export
them straight to Laerdal LLEAP — from one web app that runs on your own
hardware.

| Sign in | Home |
| --- | --- |
| ![The SimHub sign-in screen: the statement and an ECG trace on a dark monitor panel beside the sign-in card](public/screenshots/01_login_screen.png) | ![The home page: a greeting and search on a dark monitor panel, a Needs your attention list of overdue reviews, drafts and unassigned scenarios, and four library figures](public/screenshots/02_dashboard.png) |
| **Programme scenarios** | **Scenario document** |
| ![A programme's scenarios as cards, each with its status pill, code, summary, learners and timing](public/screenshots/03_programme.png) | ![A scenario's faculty brief: status, version and review dates on one line under the title, then the patient, scenario and observations](public/screenshots/04_details.png) |
| **User administration** | **Scenario editor** |
| ![The user administration table with roles and programme access](public/screenshots/05_users.png) | ![The step-by-step scenario editor: a sidebar of sections with progress, and the overview step's fields](public/screenshots/06_editor.png) |

## Why SimHub

- **Free** — MIT licence, unlimited users and scenarios, no per-seat pricing.
- **Your data stays yours** — plain JSON files on your own server. No vendor
  lock-in, and SimHub makes no outbound connections. The only exceptions are
  ones you switch on: an AI assistant connected through the
  [MCP server](mcp/README.md), and optional [Umami](https://umami.is) page
  counts. [Where SimHub data goes](docs/data-flows.md) lists every flow for
  your information governance team.
- **Structure and governance** — an enforced ASPiH-aligned template, review
  dates, version history and role-based access, which Word documents on a
  shared drive can't give you.

**What it isn't:** SimHub prepares and documents scenarios. It doesn't control
manikins live, record AV or run video debriefs, give learners accounts, score
assessments or connect to an LMS. It sits alongside your AV system and manikin
software, not in place of them.

## Features

- **Guided scenario editor** — every section ASPiH expects: learning
  outcomes, patient background, SBAR handovers, faculty and
  simulated-participant scripts, equipment, multi-phase progression with
  target vitals, prebrief and a Diamond debrief (Jaye, Thomas & Reedy, 2015).
  Drafts save at any time, and a Review step lists what's still missing before
  a scenario can be marked ready.
- **Faculty brief and full document** — each scenario opens on a one-page
  brief, with the full colour-coded document a click away. Any scenario can be
  exported as a PDF.
- **Programmes and categories** — group scenarios into courses and courses
  into colour-coded categories. The **Organiser** lets you drag scenarios
  between programmes (with undo), and a matrix view shows which scenarios sit
  in more than one.
- **Reviews and Insights** — a review schedule with overdue and due-soon
  flags, bulk review and rescheduling, a review history for each scenario and
  CSV export. **Insights** shows how ready the library is.
- **Manikin programming and LLEAP** — each phase is also a manikin state, set
  up for the Laerdal simulator you choose and checked against LLEAP's own
  limits. Export a `.thx` theme for one scenario, a programme or the whole
  library, and compare or export earlier versions.
- **Import** — bring in existing LLEAP themes or iRIS "Technical Briefing"
  PDFs as draft scenarios. iRIS PDFs are read in the browser, so they never
  leave your server.
- **Attached files** — handouts, ECGs, X-rays and set-up photos, viewed in
  place.
- **Session checklists** — printable prompts for technicians and educators,
  before and after a session. They're for talking through on the day; nothing
  is ticked or stored.
- **Draft with AI** — API keys and the bundled [MCP server](mcp/README.md) let
  Claude or any MCP-capable assistant draft scenarios. Each draft stays hidden
  until a clinician approves it.
- **Help built in** — a welcome tour for new faculty, and a searchable
  **Guide** with articles for each role. The **?** button opens the article
  for the page you're on.

## Getting started

You don't need to be a developer. There's no database to set up and no build
step.

### Docker (recommended)

A small multi-architecture image (x86 and ARM) that runs on a departmental
server, a NAS or a Raspberry Pi:

```bash
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/hecldev/simhub/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/hecldev/simhub/main/.env.example

docker compose up -d                       # start; `docker compose ps` should show "(healthy)"
docker compose exec simhub node seed.js    # optional: load an example scenario
```

Open `http://<server>:3000`. This serves plain HTTP, which is fine on a single
trusted machine. If other people will reach it over a network, use the HTTPS
setup in [`deploy/`](deploy/compose.https.yaml) — see
[Deploying SimHub securely](docs/deployment-hardening.md).

To update, run `docker compose pull && docker compose up -d`. Your data and
everyone's sign-ins carry over.

| Image tag | Meaning |
| :--- | :--- |
| `ghcr.io/hecldev/simhub:0.10` | Newest 0.10.x (recommended; the compose files use it) |
| `ghcr.io/hecldev/simhub:0.10.0` | One exact release, for pinning and rollback |
| `ghcr.io/hecldev/simhub:latest` | Current `main`, between releases |

Moving to a feature release such as 0.11 means changing the tag yourself, after
reading [CHANGELOG.md](CHANGELOG.md). To build the image yourself, for example
on an air-gapped network, clone the repository and run `docker build -t simhub .`.

### From source

You'll need [Node.js](https://nodejs.org/) 22.12 or later.

```bash
git clone https://github.com/hecldev/simhub.git
cd simhub
npm install
npm run seed      # optional: a complete worked example (acute pulmonary embolism)
npm start
```

Then open <http://localhost:3000>.

### First sign-in

A new install starts with one administrator, `admin@simhub.local`, whose
password is `admin123@`. You must choose a new password at your first sign-in.
**Do this straight after deploying**, because until you do, anyone who can
reach the site can take over the account.

There are two alternatives to the default account:

- Set `SIMHUB_ADMIN_EMAIL` and `SIMHUB_ADMIN_PASSWORD_FILE` before the first
  start to create your own administrator.
- Set `SIMHUB_SEED_DEFAULT_ADMIN=0`. SimHub then prints a one-time setup code
  in its log, and you use it to create the first administrator. The HTTPS
  deployment does this by default.

Administrators add everyone else on the **Users** page. Each person sets their
own password at first sign-in and can turn on two-step sign-in.

| Role | Access |
| :--- | :--- |
| **Admin** | Everything: scenarios, programmes, users, backups, recycle bin |
| **Editor** | Create and edit scenarios in the programmes an Admin assigns to them; read-only elsewhere |
| **Read-Only** | Browse scenarios and files, and export PDFs |

## Configuration

Copy [`.env.example`](.env.example) to `.env`. Every setting is described in
that file. The ones you're most likely to need:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `TRUST_PROXY` | unset | Set to `1` when SimHub runs behind a reverse proxy |
| `SIMHUB_REQUIRE_HTTPS` | off | `1` refuses plain HTTP |
| `SIMHUB_REQUIRE_MFA` | `off` | Set to `admins` or `all` to make two-step sign-in compulsory |
| `SIMHUB_SESSION_IDLE_HOURS` / `_MAX_HOURS` | `8` / `12` | Session timeouts |
| `SIMHUB_DATA_DIR` | `./data` | Where all data is kept |
| `SIMHUB_BACKUP_KEY(_FILE)` | unset | Key for encrypted backups |
| `SIMHUB_UMAMI_URL`, `SIMHUB_UMAMI_WEBSITE_ID` | unset | Optional page-view counts and an Admin **Analytics** page |

### Running it for a department

- Put SimHub behind HTTPS and set `TRUST_PROXY=1`.
  [`deploy/compose.https.yaml`](deploy/compose.https.yaml) runs it behind
  Caddy with automatic certificates.
- Require two-step sign-in, at least for administrators
  (`SIMHUB_REQUIRE_MFA=admins`).
- Send the audit trail to your log platform. It goes to stdout and to
  `data/audit/`.
- Keep the `data/` folder on an encrypted disk. It holds password and session
  hashes.
- Use `GET /api/health` for uptime checks.
- Run one organisation per installation. Programmes organise content; they
  don't keep organisations apart.

## Backups

Everything lives in the data folder (the `simhub-data` volume under Docker).
The container itself is disposable.

```bash
node scripts/backup.js --generate-key          # once; store the key away from the backups
docker compose exec simhub node scripts/backup.js --out /backups --keep 30
```

Backups are a single AES-256-GCM encrypted file each. `scripts/restore.js`
restores one, and `npm run restore:drill` checks that a restore works.
[Backup and recovery](docs/backup-and-recovery.md) covers scheduling,
off-site copies and recovery.

**Export library** in the home page's **⋯** menu downloads the scenario text
as JSON. Use it to move scenarios between installations; it isn't a backup.
Deleted scenarios go to a recycle bin, where an Admin can restore them.

## Security

Passwords are hashed with salted scrypt. SimHub also has:

- brute-force throttling, and optional or enforced two-step sign-in
- HttpOnly cookie sessions with CSRF protection, idle and absolute expiry
- a strict Content Security Policy with no third-party assets
- roles enforced on the server
- a hash-chained audit trail and encrypted backups

See [SECURITY.md](SECURITY.md) to report a vulnerability, and
[Deploying SimHub securely](docs/deployment-hardening.md) before going into
production.

## Development

SimHub is a Node.js + Express server with a vanilla HTML/CSS/JS front end. It
stores data as flat JSON files, has no build step, and Express is its only
runtime dependency.

| Path | Contents |
| --- | --- |
| `server.js`, `lib/` | API server, audit, backup, two-step sign-in, analytics |
| `scenario-schema.js` | Scenario JSON Schema and validator, shared by the API and the editor |
| `public/` | Single-page app; `js/rules.js` holds rules shared with the server and tests |
| `exporters/`, `importers/` | LLEAP `.thx` export and import, iRIS PDF import |
| `mcp/` | MCP server for AI assistants (separate package) |
| `scripts/` | Backup, restore, dev server and release tools |
| `docs/`, `design.md` | Deployment, data-flow and backup guides; design system |

### Tests

```bash
npm run test:unit                        # unit tests, no server needed
npm run test:security                    # starts its own servers
npm run test:analytics                   # starts its own servers and a fake Umami

SIMHUB_DATA_DIR=/tmp/simhub-test npm run dev   # test server (admin@simhub.local / admin123)
npm test                                 # API integration suite
npm run test:ui                          # Puppeteer suites (need Chrome): also test:ux, test:editor,
                                         # test:reviews, test:manikin, test:import, test:guide, test:checklists
```

The API and browser suites create and delete their own records, so always point
them at a throwaway data directory. CI runs every suite, along with dependency,
secret and container scans, before it publishes an image. `npm run screenshots`
regenerates the images in this README.

The manikin catalogue (models, settings and ranges) is generated from LLEAP
9.0.4. After an LLEAP upgrade, regenerate it with
`npm run manikin:catalog -- "/path/to/InstructorApplication"`.

## Contributing

Contributions are welcome. Feedback from clinical educators on what a real sim
programme needs is as valuable as code. See [CONTRIBUTING.md](CONTRIBUTING.md)
and the [CHANGELOG](CHANGELOG.md).

## Licence

MIT — free for any use, including commercial. See [LICENSE](LICENSE).
