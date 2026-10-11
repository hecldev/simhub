# SimHub Change Log

All notable changes to SimHub are documented in this file, newest first.

---

## [2026-10-11] - Scenario Reviews

*   **Reviews Page**: A new **Reviews** tab lists every scenario with when it was written, when it was last reviewed, who reviewed it (and the outcome), and when the next review is due, in words ("Overdue by 3 months", "Due in 10 days"). Overdue rows are tinted red and rows due within 90 days amber. Figures at the top count scenarios that are overdue, due within 30 days, due in 31–90 days, without a valid date, and current; choosing one filters the list. Search by title, code, programme or reviewer, filter by programme or reviewer, and sort by any date, title or reviewer. Filters are kept in the address (`#/reviews?status=overdue`). On a phone each row becomes a card. Everyone can see the schedule; changes need edit rights.
*   **Record a Review**: For one scenario or many: the review date (today by default, never in the future), who reviewed it, the outcome (no changes, minor updates, major revision), notes, and the next due date in 6 months, 1, 2 or 3 years (the scenario's existing cycle is suggested) or a chosen date.
*   **Change Due Dates**: Move one or many due dates (with quick "in 1 / 3 / 6 / 12 months" choices) without recording a review, with an optional reason.
*   **Review History**: Every recorded review and moved due date is kept with who recorded it and when. A new last-reviewed date saved in the editor is added too. See it from a row's ⋯ menu, the scenario page's new ⋯ menu, or the full document's **Supporting materials, versions & reviews** section. The document header now says who last reviewed the scenario.
*   **Bulk Rename**: Select scenarios and rename their titles or codes by find and replace (plain text, optional match case), by adding a prefix or suffix (skipped where it's already there), or one by one. A preview shows each before and after, refuses blanks and warns when a code is already in use. **Undo** is in the confirmation.
*   **Copy**: Copy one or many scenarios with a new title and code, into a programme, with or without attached files, and optionally **reviewed in their own right** (review dates, reviewer and sign-off cleared). Editors can now copy scenarios into their own programmes.
*   **Selections and Filters**: A selection survives filtering, and says so: the bulk bar reads "3 selected · 1 hidden by filters", **View selected** lists every selected scenario (marking hidden ones) with **Remove** and **Clear selection**, and every bulk dialog lists its targets by code and title. Select all picks only the rows on screen.
*   **Fits the Screen**: Below 1360px the table folds Programmes, Written and Reviewed by into the Scenario and Last reviewed cells, so the due status and actions are always visible (no sideways scrolling at 1022px); a **Sort** menu replaces the headers that fold away. The top bar drops your name (keeping your avatar and role) when space is short, so every tab keeps its full label.
*   **Clear Date Checks**: The review dialog checks dates as you type: a missing or future review date, a chosen due date on or before the review date, or a review older than the scenario's last one are flagged on the field, and no due date is worked out until the review date is valid. Cycle choices read "1 year later" and say they count from the review date; a historical review whose due date has already passed saves, and says it will show as overdue. The server applies the same rules, including refusing a review older than the current last review (so the last-reviewed date never goes backwards) and a new due date before a scenario's last review.
*   **CSV Export**: The button says what it exports ("Export CSV" for everything, "Export 3 shown" when filtered; "Export selected" in the bulk bar), the file name says which, and the confirmation gives the row count. The file is UTF-8 with a byte-order mark for Excel, quotes every cell, keeps commas, quotes and line breaks intact, and neutralises values a spreadsheet would run as formulas.
*   **Dialogs and Keyboard**: Every dialog now keeps keyboard focus inside it (Tab and Shift+Tab wrap), the page behind is inert, and closing it (Escape, Cancel or saving) returns focus to the control that opened it, or its redrawn replacement, or the page heading. Choosing an item from a ⋯ menu returns focus to that menu's button. Saves can't be sent twice, and a failed save keeps the dialog open with what you entered.
*   **Elsewhere**: The dashboard's review figure links to the Reviews page, filtered to what needs doing. The editor's governance step has a **Last reviewed by** field. The welcome tour has a Reviews stop. Toasts no longer block clicks on whatever they cover; only their Undo / Open button takes a click.
*   **Data**: Scenarios may carry `lastReviewedBy`. The server adds `createdAt` to new scenarios and keeps `reviewLog` (the review history); both are server-owned, kept on every edit and never taken from a request. Older scenarios without `createdAt` show the date of their earliest version as when they were written. No migration is needed.
*   **API**: `POST /api/scenarios/reviews`, `POST /api/scenarios/reschedule` and `POST /api/scenarios/rename` act on one or many scenarios, all-or-nothing, for signed-in Admins and Editors (within their programmes); API keys can't use them. `POST /api/scenarios/:id/duplicate` accepts `title`, `code`, `includeFiles` and `resetReview`. The scenario list includes `lastReviewedBy`, `written`, `reviewCount` and `lastReview`.
*   **Tests**: New `npm run test:reviews` (browser checks for the page, filters, sorting, selections hidden by filters, dialog focus, date validation and calendar arithmetic, double submits and failed saves, persistence after reload, CSV download contents, recording, rescheduling, rename with Undo, copy, history, the scenario page, Read-Only and Editor access, review-status boundaries on a fixed clock, and layouts at 1022px, 1280px, 1440px and phone width); new unit and API checks for the review rules, permissions and validation.

## [2026-10-10] - Upgrades Load Cleanly; Clearer Drafts Panel

*   **Fresh Files After an Upgrade**: The page now asks for its stylesheets and scripts with a version stamp taken from the running build, and is always rechecked with the server. After updating SimHub (for example `docker compose pull`), browsers and proxies load the new CSS and JavaScript with the new page, instead of mixing in cached copies of the old ones, which could leave the new editor displayed incorrectly until a hard refresh.
*   **Drafts Panel**: The dashboard's drafts panel now covers drafts saved in the editor as well as those created through the API. Each row says where it came from ("Saved as a draft" or the API key), who saved it, when, for which programme, and how many details it still needs for use, with **Open**. The welcome tour describes it the same way.

## [2026-10-10] - A Clearer Scenario Editor

*   **Steps You Can Find Your Way Around**: The editor's steps are listed by name in a sidebar (a "Step 3 of 8 · Patient & SBAR" menu on smaller screens). Each says, in words and an icon, whether it's complete, in progress, not started, needs details for use or has problems to fix; the two sections needed before a scenario can be used are marked **Required**. Changing step (from the list, **Previous** / **Next**, or a link) opens the new step at its heading and moves keyboard focus there. **Previous** and **Next** name where they go ("Next: Patient & SBAR").
*   **What "Complete" Means**: Every step starts with a short header and a "Complete when it has" checklist; each item links to its field. A section is complete when its key content is filled in, never by being visited or by defaults (new scenarios no longer start with pre-filled rows). Fields say what's required: `*` to save, **Needed for use** to mark ready; everything else is optional.
*   **A More Natural Order**: Creation starts with the title, code, summary, learners, modality and session timing. Version, review dates, authors, sign-off, ASPiH and references move to a final **Governance & standards** step. Saved data and field meanings are unchanged. Scenario codes stay manual (each organisation has its own pattern), with guidance and a note when another scenario uses the same code.
*   **Starting Points**: Start blank, from a **Standard structure** (three empty phases, the prebrief safety checklist, the PEARLS opening questions and two faculty roles; no clinical content) or by **copying a scenario** (its content, with "-COPY" / "(copy)" naming; review dates, sign-off, ASPiH reviews and files are not copied).
*   **Drafts and Readiness, Separately**: **Save draft** is always in the footer and keeps you in the editor; the footer shows "Unsaved changes" or "Draft saved at 14:05". A new **Review scenario** step lists what's still needed before the scenario can be marked ready (from the existing readiness rules: governance block and overview), shows every section's status with links to the gaps, summarises timing and ASPiH, and previews the faculty brief. **Mark ready for use** is there, and is held back until the details are in. Unsaved changes are still protected on every way out.
*   **ASPiH Standards Reviewed, Not Assumed**: New scenarios no longer start with every standard marked Met and the same generic text. Each standard has an explicit state (**Not reviewed**, **Met**, **Needs work**, **Not applicable**) and its own evidence or notes with a prompt. Saved assessments are kept exactly: older records (the Met tick box) show as Met or Needs work (formerly "Not met"), with a note, and the old generic text is pointed out rather than removed. Standards added outside the editor are no longer dropped on save. The scenario page shows each state as a badge with a word.
*   **Progression as Phase Cards**: Phases are an ordered list of cards. Collapsed, a card shows the phase name, duration, entry trigger and key observations; open it to edit. Move phases up and down, duplicate them or delete them (with **Undo**) without losing anything typed. Investigations, expected learner actions and rescue prompts have visible labels, longer text fields grow with their content, and empty blocks are compact **Add …** prompts.
*   **Connected Timings**: Prebrief, scenario run and debrief sit together and add up; the total session is worked out from them unless you tick **Allow extra time for setup, transitions or breaks** (the extra is shown, e.g. "Includes 5 min"). New scenarios start at 10 + 15 + 30 = 55 min. Saved totals are kept: a longer one is explained as extra time, a shorter one is flagged with a one-click fix. Timing fields are checked as soon as they change. The debrief step shows how its PEARLS phases fit the debrief time.
*   **Look and Feel**: Smaller, consistent step headings in each section's colour (from the faculty brief), widths that fit their content, and a sticky footer that never hides the field you're on.
*   **Data**: Scenarios may carry `aspihMapping[].assessment` (`not-reviewed`, `met`, `needs-work`, `not-applicable`); the server keeps `status` in step with it. Records without it are read and saved as before. No migration is needed.
*   **Tests**: New `npm run test:editor` (browser checks for navigation and focus, completion links, timing, drafts, review, phase cards, ASPiH, older records and the phone layout); new unit and API checks for sections, ASPiH states and compatibility, timing, phases and starting points.

## [2026-10-10] - Trustworthy Data and Easier Navigation

*   **Search the Whole Library**: The dashboard search now lists matching scenarios from the whole library, including ones in no programme, each shown once with the programmes it belongs to. Programmes match on their own name and description; a category tab narrows only those, and says so. Matches are highlighted, there's a clear (×) button, the search is kept in the address, and **See … in All scenarios** opens the list with the same search. An empty result says what was searched.
*   **Timings That Add Up**: Run time, debrief and prebrief must be whole minutes, none negative, and the whole session must cover them all. The editor shows the sum with a one-click **Use 55 min**, and the server enforces the same rule for every save, including the API.
*   **Clear Field Errors**: Problems are shown on the field itself, in plain language, with a summary at the top of the form; the editor opens the right step, focuses the first field and keeps what you typed. No more "failed validation… see errors" messages.
*   **Review Dates**: Review dates use a date picker and are stored as `YYYY-MM-DD` (older `DD/MM/YYYY` records still work, and either format gives the same status). Impossible dates and a next review before the last one are refused. Missing or unreadable dates are shown as such, and the dashboard no longer says "All current" while any are missing.
*   **Allergies**: A blank allergy field now reads "Allergies: not entered", never "No known allergies". Tick **No known allergies (confirmed)** in the editor to record a confirmed negative.
*   **Drafts and Readiness**: Save work as a **draft** at any time; drafts are hidden from Read-Only users and stay out of programmes. **Save and mark ready** (or **Mark ready for use** on the scenario page) needs the template's governance details: version, review dates, authors, clinical and educational sign-off, summary, target learners and timings. The editor shows what's still needed. In-use scenarios missing those details are marked **Incomplete**, never assumed ready. Approving an API draft needs the same details.
*   **Unsaved Changes**: Cancel leaves straight away when nothing changed; moving between steps no longer counts as a change. Real changes are protected when leaving by any route, and **Keep editing** keeps them.
*   **Editor Steps**: Every step shows its name and whether it's filled in, for keyboard and screen-reader users too. On a phone the steps open from a "Step 3 of 7 · Patient & SBAR" menu. Filled-in sections and readiness for use are shown separately.
*   **Addresses, Back and Reload**: Each page and scenario has its own address, so reloading keeps your place and Back/Forward work. Deleted or inaccessible scenarios show a "Page not found" with a way back.
*   **Navigating Long Documents**: Brief stays the default until you choose Full document. Below 1100px a sticky **Contents** menu replaces the side contents, and a **Back to top** button appears as you scroll.
*   **Other Fixes**: Category filters wrap instead of hiding off-screen. Durations say what they measure ("15 min run · 60 min session"), and library totals count each scenario once. The Organiser's instructions match Board or Matrix. Confirmation dialogs return focus to what opened them, and "discard" questions start on **Keep editing**. Two scenarios created in the same millisecond no longer collide.
*   **PDF Download**: **Download PDF** shows progress, names the file after the scenario and view (e.g. "UHB-UG-PE-01 Acute Pulmonary Embolism - Brief.pdf"), confirms the download, and offers **Try again** if it fails. Page breaks no longer cut through cards, rows, observation tiles or charts, and headings stay with their content. The PDF carries the scenario's status and "Not entered" labels.
*   **Tests**: New `npm run test:unit` (shared rules) and `npm run test:ux` (browser checks for search, validation, unsaved changes, missing data, routes and layout widths); the API suite covers the new rules.

## [2026-10-10] - Observation Charts and Polish

*   **Vitals Trend**: A scenario with two or more phases now charts its observations. The Brief's **Observations** section and the full document's **Scenario progression** show one small chart per vital sign (heart rate, respiratory rate, SpO₂, systolic BP, temperature) across the phases, with the normal range shaded. Hover a phase to see all of its observations at once. The charts are included in PDF exports.
*   **Phase Tiles**: A row of tiles above the charts names each phase and its duration. In the full document, clicking a tile jumps to that phase.
*   **Scenario Cards**: A card's review status is now shown as **Review current**, **Review due in N days** or **Review overdue** in place of the last-reviewed date.
*   **Editor Progress**: A step is ticked once its core content is filled in, and the footer shows "N of 7 steps complete". If you save without a code or title, the General step is flagged until they're filled in. Field labels are now sentence case, and required fields are marked.
*   **Small Touches**: A SimHub favicon and page-specific tab titles ("Users · SimHub"). Users get colour-coded avatars with two-letter initials. The dashboard shows "All current" when no reviews are due. The API keys list has a proper empty state with a **New API key** button, and missing creation dates show "—" in place of "Unknown".

## [2026-10-08] - Welcome Tour

*   **Welcome Tour**: The first time someone signs in (after setting their password), SimHub offers a short tour. A welcome card names their role and what it lets them do. The tour then spotlights the real interface one part at a time: the top bar, search, categories, programmes, drafts to review, the admin tools, an example scenario's Brief / Full document / Files views, the Organiser, the editor, Users, and the account menu. Stops are tailored to the role, and any that don't apply are skipped.
*   **Replay**: **Take the tour** in the menu under your name runs it again. Escape closes it, arrow keys move between stops, and it works on phones (the card docks to the bottom of the screen).
*   **Seen Once**: Finishing or dismissing the tour is recorded on the account, so it isn't offered again on any device. `PUT /api/me/tour` with `{ "seen": true | false }` sets or clears it; API keys can't.

## [2026-10-08] - Programme Categories

*   **Category Tabs**: The programmes page has a row of coloured tabs, one per category, each with a colour dot and a count, plus **All** and, when needed, **Uncategorised**. A category tab shows just its programmes. **All** shows every programme grouped under tinted category headings. Programme cards carry a thin cap in their category's colour, and the chosen tab is remembered. Arrow keys move between tabs.
*   **Managing Categories** (Admins): **New category** sits at the end of the tabs, and **Manage categories** lets Admins rename, recolour, reorder and delete categories. There are eight colours to choose from. Deleting a category keeps its programmes; they become uncategorised. A programme's category is chosen in its edit dialog, and a new programme created while a category tab is open starts in that category.
*   **Organiser**: Lanes and matrix columns follow category order, and each lane shows its category's colour dot.
*   **API**: `GET/POST /api/categories`, `PUT/DELETE /api/categories/:id`, `POST /api/categories/reorder`. Programmes accept a `categoryId`, which is checked against existing categories. API keys can read categories but not change them.

## [2026-10-08] - API Keys, Scenario Schema, Drafts and MCP Server

*   **API Keys**: Admins can create named keys under **Users → API keys**. Each key acts as one user, with their live role and programme access. A key is shown once, stored only as a hash, shows when it was last used, and can be revoked instantly. Keys reach only the scenario, programme and file endpoints. They can never delete anything, and can't reach user administration, backups or the recycle bin. Deleting a user revokes their keys.
*   **Scenario Schema and Validation**: The template is now a JSON Schema (`scenario-schema.js`) with a description of every field. Every create and update, from the editor or the API, is checked against it. Mistakes come back as field-level errors (e.g. `overview.duration: must be a whole number`), and misspelt fields are named along with the expected ones. `GET /api/schema/scenario` publishes the schema, and `POST /api/scenarios/validate` checks a scenario without saving it.
*   **Drafts and Review**: Scenarios created through an API key arrive as drafts, with the key, author and intended programme recorded in the scenario and its version history. Drafts are hidden from Read-Only users and can't join a programme. API keys can revise drafts but not approved scenarios. The dashboard lists drafts to review, and a draft's page shows a notice with **Approve for use**, which records the approver and adds the scenario to its intended programme. Editors can review drafts intended for their programmes.
*   **MCP Server** (`mcp/`): A small separate package that lets Claude Desktop, Claude Code or any MCP client read the template, search the library, and validate, create and revise drafts. It can also attach files and add approved scenarios to programmes. Setup steps, and a ready-made Claude Desktop config shown when a key is created, are in `mcp/README.md`.

## [2026-10-08] - Programme Organiser

*   **Organiser Tab**: A new **Organiser** view shows every programme as a column of scenario cards, with each column's scenario count and total time. A **Not in a programme** column keeps unassigned scenarios visible. Each card shows how many programmes it belongs to; hover to see which.
*   **Drag and Drop** (Admins): Drag a card to another programme to move it, or hold ⌥ Option / Alt as you drop to copy it. Drop it on **Not in a programme** to remove it, or drag within a column to reorder. A dashed slot shows where the card will land and what will happen.
*   **Without Dragging**: Every card has a menu (Open, Move up/down, Move to…, Copy to…, Duplicate, Remove from programme). Every column has **Add scenarios**, a searchable picker that shows where each scenario already sits. Tick several cards to move, copy or remove them together. This works by keyboard and on touch screens.
*   **Matrix View**: Scenarios against programmes, with one checkbox per cell and a tinted cell where a scenario is included. Scenarios in no programme are flagged. One click adds or removes. Column headers show counts and open the programme.
*   **Copy Options**: Copy adds the same scenario to another programme (edits show in both), or **Make independent copies** creates new scenarios, marked "(copy)" and "-COPY", with their own copies of attached files.
*   **Undo, Not Confirmations**: Changes apply instantly and save in one request. The notification offers **Undo**, which restores the programmes' exact previous order.
*   **Fix**: Saving a programme from its edit dialog no longer re-sorts its scenarios.

## [2026-10-08] - Scenario Files

*   **Files Tab**: Each scenario has a **Files** tab next to Brief and Full document, with a count of attached files. It lists PDFs and images on the left, with thumbnails for images, and shows the selected file on the right: images in place, PDFs in the browser's PDF viewer. Every file can be opened in a new tab or downloaded.
*   **File Manager**: Admins, and Editors on scenarios in their programmes, can upload files with the Upload button or by dragging them onto the panel. They can also rename, copy (within the scenario or to another one), move to another scenario, and delete files. Read-Only users can view and download.
*   **Limits and Safety**: PDF, PNG, JPEG, GIF and WebP files up to 25 MB each, up to 200 per scenario. The server checks each file's actual content rather than its name. SVG is not accepted because it can carry scripts. Files are only served to signed-in users, and renames keep the extension that matches the real file type.
*   **Recycle Bin**: Deleting a scenario keeps its files, so a restore brings them back. Erasing it permanently deletes them.
*   **Backups**: The JSON export from the dashboard does not include attached files. Back up the `simhub-data` volume to keep them.

## [2026-10-08] - Visual Polish Pass

*   **Depth and Type**: Cards are now white surfaces on soft shadows with larger rounded corners, instead of outlined boxes. Page titles are larger and bolder. Body text is 16px. The top bar is frosted so content shows faintly through as you scroll.
*   **Controls**: Buttons, search fields, nav tabs and the Brief / Full document switch are pill-shaped. Form fields are 44px tall with a soft teal focus halo. Modals open as rounded sheets over a blurred page. Toasts are dark capsules.
*   **Sign-in**: A split layout pairs a headline and a short description with an ECG trace that draws itself once on arrival. It stacks to one column on phones.
*   **Dashboard**: Opens with today's date and a greeting by first name, above larger stats. Signing in no longer shows a "Welcome back" toast.
*   **Scenario Document**: Section colours now appear as a marker beside each section number and a dot in the contents, instead of a coloured stripe down the edge. Section colours are refreshed. The version and review dates sit in a compact row under the title. Phases are divided by hairlines instead of nested boxes.

## [2026-10-08] - Faculty Brief; Colour-Coded Scenario Document

*   **Faculty Brief**: Scenario pages open on a one-page **Brief**: patient card (demographics, identifier, allergy flag, presenting complaint, past medical history, current medications), scenario summary and timings, starting observations, and the SBAR handover. A **Brief / Full document** switch in the page header moves between the two, and the browser remembers the last choice. Export PDF exports whichever view is open.
*   **Colour-Coded Document**: Sections are grouped by the editor's seven steps, each with its own colour on the section's left rule, header band and "On this page" entry. Short key/value tables are now labelled tiles. The patient appears as a card with allergies flagged. SBAR rows are labelled. Progression opens with a P1 → P2 → P3 outline that jumps to each phase. Authorship and sign-off move from the top of the document into the scenario overview.

## [2026-10-08] - Programme Dashboard; Live Run Removed

*   **Programme Dashboard**: The home screen now shows programme cards (description, first scenarios, total run time) instead of individual scenarios. Opening a card lists that programme's scenarios. An **All scenarios** card keeps unassigned scenarios reachable. Search covers programme names and the scenarios inside them. The separate Programmes tab is merged into the dashboard, and admin edit/delete controls are on each card.
*   **Live Run Removed**: The run HUD (bedside monitor, ECG trace, phase control, run timer, expected-action checklist) and the live PEARLS debrief screen that followed it are gone. Scenario documents keep their progression phases, target vitals, cues and full debrief plan, and the editor still captures all of them.
*   **Navigation**: Scenario cards and programme cards are whole-card links. The back button on a scenario returns to the programme it was opened from.

## [2026-10-08] - Interface Redesign

*   **New Design System**: A single light theme built on documented tokens (`public/css/tokens.css`, described in `design.md`). The new look uses cool near-white surfaces, 1px borders instead of glassmorphism and glows, one deep-teal accent kept for the primary action, focus and active state, and status colours used only for meaning. Text is Geist, with Geist Mono for codes, timers and vitals. Every text/background pairing meets WCAG 2.1 AA.
*   **Dark Mode Removed**: The theme toggle, the saved preference and all `[data-theme]` styles are gone. The bedside patient monitor in the run HUD stays dark on purpose, matching real ward monitors.
*   **Accessibility**: Clickable list items and divs are now real buttons. Icon-only buttons have labels. Search fields have labels. Modals move focus inside, close on Escape or a backdrop click (except the forced password change), and return focus when they close. The run timer, phase timeline, SBAR accordion, action checklist and reference tabs expose their state to assistive technology.
*   **Navigation**: Sign out moved into the user menu next to Change password. "Dashboard" is now "Library".
*   **Run HUD**: Patient dialogue no longer shows HTML entities (e.g. `can&#39;t`). The SBAR handover starts collapsed. Rescue prompts no longer read "If If…". Ticking an expected action no longer raises a toast.
*   **Fixes**: An unclosed `@media` block meant the user-admin table styles only applied below 1600px wide. Wide tables no longer widen the page on phones.
*   **Screenshots**: The light-mode screenshot is replaced by the scenario editor (`06_editor.png`).

## [2026-07-06] - Docker Distribution

*   **Official Container Image**: New `Dockerfile` producing a small (~60 MB) production image on `node:20-alpine` — production dependencies only, runs as the unprivileged `node` user, persistent data isolated in a `/app/data` volume, built-in Docker `HEALTHCHECK`, and `node server.js` as PID 1 so shutdown signals reach the app.
*   **Docker Compose Recipe**: Ready-made `docker-compose.yml` for departmental deployments (named data volume, restart policy, `TRUST_PROXY` toggle, one-line update flow).
*   **Automated Publishing**: GitHub Actions workflow builds and pushes multi-architecture (amd64 + arm64) images to GitHub Container Registry on every push to `main` — tagged `latest`, `sha-<commit>` for pinning/rollback, and semver tags on `v*` releases. Pull requests build the image as a smoke check without publishing.
*   **Health Endpoint**: New unauthenticated `GET /api/health` liveness probe for containers, orchestrators and uptime monitors.
*   **Graceful Shutdown**: On `SIGTERM`/`SIGINT` the server flushes session state, stops accepting connections, and exits once in-flight requests drain (with a 5-second hard-stop safety net) — so container stops and restarts never lose data.
*   **Docs**: README gains a "Deploy with Docker" section (quick start, compose, volume backups, update and rollback guidance, registry/tagging reference).

## [2026-07-05] - Production Hardening

*   **Forced First-Login Password Rotation**: Provisional passwords — the seeded default accounts, admin-created accounts, admin password resets, and bulk-generated temporary passwords — must now be changed at first sign-in. Enforcement is server-side: every API call except the rotation flow itself is rejected until the owner sets their own password, so a known default credential cannot be used to read or change data. The UI presents a dedicated, non-dismissable "Set a New Password" modal and only loads the app once the rotation completes.
*   **Session Hygiene on Admin Resets**: When an administrator resets another account's password, that account's live sessions are revoked immediately, so the old password cannot outlive the reset.
*   **Persistent Sessions**: Active sign-ins are now persisted to `data/sessions.json` (written atomically), so a server restart or redeploy no longer signs everyone out. Expired entries are dropped on load and during the periodic sweep.
*   **Reverse-Proxy Support**: New `TRUST_PROXY` environment variable (`1` or the number of proxy hops) so login rate-limiting sees real client IPs behind nginx/Caddy/etc. Off by default so direct-connect deployments cannot be IP-spoofed.
*   **Login Screen**: Removed the demo-credentials disclosure panel.

## [2026-07-05] - Reliability & Data-Safety Fixes

*   **Corrupt-File Resilience**: A single unreadable JSON file no longer takes down a whole endpoint. The scenario catalog, programme list, recycle bin, and backup export now skip damaged files (logging them server-side) instead of returning a 500 for everything.
*   **Atomic Writes**: `users.json`, scenarios, and programmes are written via temp-file-plus-rename, so a crash mid-write can never leave a half-written file behind — previously a corrupted `users.json` silently reset all accounts to defaults on the next boot.
*   **Consistent Deletion**: Scenario deletion no longer reports failure after already moving the scenario to the recycle bin when a programme file is unreadable; per-programme cleanup failures are logged and skipped.
*   **JSON Error Responses**: Malformed or oversized request bodies now return a JSON error with the correct status instead of Express's default HTML error page (which can leak stack traces outside production).
*   **Session & Throttle Sweep**: Expired sessions and stale login-throttle entries are pruned on a 15-minute timer instead of only when next touched, preventing unbounded memory growth.
*   **Client Robustness**: User emails are URL-encoded in API paths (emails containing `%` previously broke routing); corrupted `localStorage` no longer prevents the app from loading; failures loading the programmes view now surface as an error toast instead of a silently empty page.

## [2026-06-19] - Programme-Scoped Editor Role

*   **New Middle Tier**: Added an **Editor** role between Admin and Read-Only. Editors can create, edit, and delete scenarios **only within the programmes they are allocated to**, and remain read-only everywhere else. Admins keep full access; Read-Only is unchanged.
*   **Server-Side Enforcement**: Authorisation is enforced on the API, not just hidden in the UI. Scenario `PUT`/`DELETE` require the scenario to belong to one of the Editor's allocated programmes; `POST` requires the new scenario to be attached to an allocated programme (it's added to that programme automatically). Allocations are read live so changes take effect immediately, and the last-admin guards are unaffected.
*   **Allocation Management (Admins only)**: The user create/edit modal gains an *Editor* option and an **Allocated Programmes** checklist; allocations are validated against existing programmes server-side. Programme creation and scenario-to-programme membership remain Admin-only.
*   **UI**: Violet *Editor* badge (with allocated-programme count) in the user table and header, an *Editor* option in the role filter and bulk role actions, per-scenario Edit/Delete buttons that appear only when the current user may edit that scenario, the *New Scenario* action enabled for Editors, and a required **Programme** selector when an Editor creates a scenario. `programmeIds` is exposed via the users API and login/session.

## [2026-06-19] - Account Activity Columns

*   **Created & Last Login**: The user administration table now shows when each account was created and when it last signed in, making stale accounts easy to spot and prune. `createdAt` is stamped on user creation (single and bulk) and `lastLogin` is recorded on every successful login (best-effort persistence that never blocks sign-in); both are exposed via the users API and included in the CSV export.
*   **Stale Highlighting**: Accounts that have never logged in, or whose last login is older than 90 days, are flagged with an amber cue. Last-login is shown in friendly relative terms ("Today", "3 days ago") with the full timestamp on hover.
*   **Backwards Compatible**: Accounts created before this change report "Unknown" creation and "Never" login rather than a misleading value, until their next sign-in records real data.

## [2026-06-19] - Self-Service Password Change

*   **Change Your Own Password**: Any signed-in user (not just Admins) can now change their own password via a "Change Password" item in a new dropdown under the user chip. New `POST /api/me/password` endpoint re-authenticates with the current password, enforces a minimum length, and rejects reusing the current password.
*   **Session Hygiene**: On a successful change, every *other* live session for the account is revoked while the caller's own session is preserved, so a leaked or stale session cannot outlive a password rotation.
*   **UI**: The header user chip is now a dropdown (caret, click-outside / Escape to close) hosting the change-password action; the modal offers a one-click strong-password generator and validates match/length client-side before submitting.

## [2026-06-11] - Account Disable / Suspend

*   **Reversible Suspension**: Accounts can now be disabled instead of deleted (rotating faculty, leave of absence). Disabled accounts cannot sign in — the check runs only after password verification so the flag is not enumerable — and their live sessions are revoked immediately. Re-enabling restores access with no data loss.
*   **Bulk Disable/Enable**: New `disable`/`enable` actions on `POST /api/users/bulk` with the same server-side batch guards as delete/set-role: your own account is skipped, and a batch can never leave the system without an active Admin.
*   **Last-Admin Guard Fix**: The "at least one Admin must remain" guards now count only admins who can actually sign in, so a disabled Admin can still be demoted or deleted safely.
*   **UI**: Amber "Disabled" badge with dimmed row styling in the user management table, Disable/Enable buttons in the bulk action bar behind confirmation dialogs, and an Active/Disabled status column in the CSV export.

## [2026-06-10] - User Administration Upgrade

*   **Management Table**: The user-card grid is now a proper management table with live search, a role filter, an account count, and per-row edit/delete actions.
*   **Bulk Operations**: Select accounts via checkboxes (header checkbox selects all visible) and apply bulk role changes or bulk deletion from an action bar. New Admin-only `POST /api/users/bulk` endpoint validates the entire batch server-side — your own account is skipped, and a batch can never remove or demote the last Admin.
*   **Bulk Add**: Paste `email, name, role` lines (role optional, defaults to Read-Only) to create many accounts at once via `POST /api/users/bulk-create`. Secure temporary passwords are generated server-side, shown exactly once, and downloadable as a credentials CSV; invalid rows are reported with per-row reasons.
*   **Password Generator**: The add/edit user modal gains a one-click strong password generator that copies to the clipboard.
*   **CSV Export**: Download the account list (email, name, role — never credentials) as CSV.

## [2026-06-10] - Premium UI Overhaul

*   **Confirmation Dialogs**: Replaced every native browser `confirm()` with a styled in-app dialog (`app.confirm()`) featuring a blurred backdrop, scale-in animation, danger styling for destructive actions, Escape/backdrop-click dismissal, and safe text injection.
*   **Toast System**: Toasts now stack, slide in/out with animation, and carry an auto-dismiss progress bar; rapid successive messages no longer clobber each other.
*   **Dashboard**: New stats strip (scenario/programme counts, total run time, review-due-within-90-days warning), search box with icon + `/` keyboard shortcut + live result count, shimmer skeleton loaders while the catalog fetches, and friendlier empty states with a create CTA.
*   **Scenario Wizard**: The seven flat tabs are now a numbered stepper with completed-step checkmarks and connecting lines, plus a sticky footer so Back/Next/Save never scroll out of reach.
*   **Scenario Detail Sheet**: Content is centered with a sticky "On this page" table of contents featuring scroll-spy highlighting and smooth anchor scrolling.
*   **Run HUD**: Full-width scrolling ECG strip with a synthetic PQRST waveform paced live by the active phase's heart rate, a pulsing LIVE indicator in the monitor header, and a flash animation on vitals when phases transition.
*   **Design Discipline**: Single blue brand accent for section headings (semantic colors reserved for meaning), quieter borderless badge pills, spacing-scale tokens, tabular numerals on timers/vitals, visible `:focus-visible` keyboard rings, thin rounded scrollbars, deeper light-theme shadows, and `prefers-reduced-motion` support.
*   **Login**: Slow drifting aurora background, demo credentials tucked behind a disclosure, password/email/date inputs now styled consistently (fixes the unstyled native password field).

## [2026-06-10] - Security & Reliability Hardening

*   **Session Security**: Tokens are now 256-bit crypto-random values (previously timestamp + `Math.random`), sessions carry an 8-hour sliding expiry, deleting a user revokes their live sessions, and role/name changes propagate into active sessions immediately.
*   **Login Protection**: Added per-IP/email brute-force throttling (10 failures per 15 minutes → `429`), switched password verification to non-blocking async scrypt, and equalised response timing for unknown accounts to prevent email enumeration.
*   **API Input Validation**: User-administration endpoints now enforce an email format check and an `Admin`/`Read-Only` role whitelist; the user store is a null-prototype object (immune to `__proto__`/`constructor` key tricks); the last remaining Admin account can no longer be deleted or demoted.
*   **Stored XSS Hardening**: User emails are no longer interpolated into inline `onclick`/`onsubmit` handler strings (HTML entity escaping is undone by the parser in that context); the admin users grid and user/programme modals now bind events via `data-*` attributes and `addEventListener`.
*   **Toast Notification Fix**: `showToast` destroyed its own text element on first use, silently suppressing every subsequent notification (including save errors). Toasts now render reliably on every call.
*   **Robustness & Hygiene**: Scenario creation returns `409 Conflict` instead of silently overwriting an existing file; unknown `/api/*` routes return a JSON `404` instead of the SPA shell; request body limits are scoped (2 MB default, 50 MB only for backup import); baseline security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) are set on all responses; CDN assets carry Subresource Integrity hashes; admin credentials are no longer pre-filled in the login form; the dashboard no longer crashes when the selected programme was deleted; the debrief view requires an active run; ASPiH mappings match by exact domain; dead (unenforced) `required` attributes were removed from the scenario wizard; `puppeteer-core` moved to `devDependencies`. Verified against the full QA (37/37) and Puppeteer UI suites.

## [2026-06-09] - Critical Security Hardening

*   **Password Hashing**: Migrated credentials from plaintext to salted **scrypt** hashes with constant-time verification. Passwords are no longer returned by the user-administration API, user updates accept a blank password to retain the current one, and existing `users.json` records are automatically re-hashed on startup.
*   **Path-Traversal Protection**: Client-supplied identifiers for scenarios, programmes, recycle-bin items, and backup imports are now validated against a safe character set before any filesystem path is built, blocking directory-escape writes. Scenario creation also now returns a correct `201 Created` status.
*   **Stored XSS Prevention**: All user-authored content is HTML-escaped before rendering across the catalog, programmes, admin users, recycle bin, scenario detail sheet, run HUD, PEARLS debrief, toasts, and every scenario wizard field (form values round-trip safely on save). Verified against the full QA (37/37) and Puppeteer UI suites.
*   **Scenario Edit Fix**: Resolved an out-of-scope variable reference in the scenario wizard that silently aborted population of the dynamic repeaters (learning outcomes, SBAR handovers, faculty, equipment, medications, progression phases, and version history) when editing an existing scenario. Editing now fully reloads all sections and the form view.

## [2026-05-29] - Feature & Security Expansion

*   **Scenario Backup & Restore (Export/Import)**: Added secure, Admin-only JSON scenario database export and import endpoints protected by Bearer token auth, integrated a premium sidebar control widget, and expanded Puppeteer/QA test suites to 37 successful checkpoints.
*   **Clinical Code Base Fixes**: Resolved a leftover conflict marker (`<<<<<<< HEAD`) in `components.js` to restore flawless, instant catalog loading.
*   **User Administration**: Migrated credentials to JSON flat-file storage (`data/users.json`) and added Admin-only CRUD routes protected with lockout guards.
*   **Scenario PDF Export**: Integrated client-side vector PDF downloading using `html2pdf.js` styled with print-contrast clinical layouts.
*   **Scenario Recycle Bin**: Re-routed deletions to a recovery folder (`data/recycle_bin/`) enabling Admin-only file restoration or hard erasure.
