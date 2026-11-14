# Design — SimHub

The locked design system for the SimHub web app. Every UI change reads this
file first. Extend or amend it when the system needs to grow; don't override it
per screen.

Tokens live in [`public/css/tokens.css`](public/css/tokens.css). Component and
layout rules live in [`public/css/style.css`](public/css/style.css). Pages must
reference tokens by name (`var(--color-ink-2)`), never raw colour values.

## Genre

**Modern-minimal, app scope — "Apple-calm clinical precision".** SimHub is a
working tool for simulation faculty: they write, organise, review, brief and
export scenarios. Function carries every screen, but the surfaces have
presence: large confident titles, white cards that rest on soft shadows, pill
controls and generous space. There's no gradient, glow, ornament or bounce.

## Light only

There is **no dark mode**. The UI is a single light theme (`color-scheme: light`).

Vital-sign colours (`--vital-*`) are a recognition key only. They appear as a 3px
top rule on each vital chip and each vitals-trend panel in the scenario
document, and as dots beside the vital fields in the editor. They're never used
for text or for chart lines, because several fail contrast on light paper (chart
lines and dots are ink).

**Section key.** The scenario document groups its sections by the editor's seven
editing steps (same names, from `simRules.SECTIONS`), and each group has a
system-style colour (`--sec-*`, with a `-tint`): Overview & timing (indigo),
Learning outcomes (blue), Patient & SBAR (pink), Faculty & setup (orange),
Progression (green), Prebrief & debrief (purple), Governance & standards (grey).
The editor uses the same key: the ring of each step number and the step
header's tint band and marker. The Review step is
neutral (ink-3 marker on paper-2). It is wayfinding only. The base colour is a small
marker: the square beside a section's number, the dot beside its contents
entry, the ring of an SBAR letter. The tint fills section header bands. Never
text, never behind text (several fail contrast with white), never a side
stripe, and always beside the section or group name.

**Category palette.** Programme categories use eight Admin-chosen colours
(`--cat-blue`, `-green`, `-orange`, `-purple`, `-pink`, `-cyan`, `-amber`, `-red`,
each with a `-tint`). Like the section key, they're wayfinding only. The base
colour is a marker: a tab dot, a heading dot, a programme card's 4px top cap.
The tint fills the selected tab and the group headings. Text on them is always
ink, and a colour is always shown with the category's name.

## Page families

| Family | Screens | Shape |
| --- | --- | --- |
| Entry (Split Studio) | Sign-in | Two halves on the page canvas: wordmark, display headline, one-paragraph lede and the rhythm strip (an ECG trace on monitor-grid paper, drawn once) on the left; the sign-in card on the right. Stacks to one column below 960px, statement first. Enrichment lives in three places only: this rhythm strip, the Insights library pulse (which reuses its trace) and the home hero's picture. |
| Workbench | Programme dashboard, programme scenarios, Users, Recycle bin | Large title (+ one-line description) left, actions right, over a card grid or a table card. **The dashboard** (home) opens with the **welcome hero**, one raised `--radius-xl` sheet in two halves. Left: today's date over "Good morning, <first name>", a one-line lede with the library's own counts ("Your library holds **11 scenarios** in **6 programmes**…"), the **hero search** (a full-width 56px pill, outlined rather than raised because it sits on the sheet; `/` focuses it, ↓ moves into the results and Enter opens the first scenario found), then the Admin's library tools (**New scenario** primary, **New programme** secondary, a ⋯ menu with Import from iRIS, Recycle bin, Export library and Import backup). Right: the **hero picture**, a real capture of a faculty brief resting on the monitor grid and running off the sheet's right and bottom edges (see Home imagery). Along the sheet's foot, above a hairline: the **figures strip** (four figures, each beside a 40px icon square). Under the hero, the **scenarios row**: "Jump back in" (up to four scenario tiles opened in this browser) or, before anything has been opened here, "Latest in the library" (the four written most recently), with **All scenarios →** at the right; then Drafts; then Programmes; then **Explore SimHub**, an icon card per page the viewer can use (see Components). From 1100px down the hero's picture narrows and tiles go two-up (iPad landscape and portrait both keep the picture); below 760px the picture is dropped and everything stacks. While a **search** shows, the figures, scenarios row, Drafts, the Programmes heading and Explore step aside so results sit straight under the hero. The Programmes section has a **category tab bar** (pill tabs with a dot and a count, only for categories that hold a programme; "All" groups programmes under tinted category headings only when there is more than one group) that **wraps** rather than scrolling; New category and Manage categories sit apart at the end for Admins, after a hairline. Programme cards are **covers** (see Components). The grid ends with the **library bar**: a dashed, full-width "All scenarios" row with its count and "Browse ›". **Searching** replaces the grid with results: *Scenarios* (whole library, each scenario once, with the programmes it's in or "Not in a programme"), then *Programmes* (name or description matches; the category tab narrows only these and says so, with "Search all categories"). Matches are marked; an empty result says what was searched. **A programme's page:** back link and actions, the large title, description and a totals line ("N scenarios · run · sessions"), then a toolbar: a wide search, a **Sort** select (Title · Code · Review due first · Longest run first) and a **Cards / List** segmented control, remembered per browser, with the count at the right. Cards: code and modality, title, 3-line summary, then a foot with the learners on one truncated line and timing beside the review chip. List: one raised panel, a 64px row per scenario (mono code · title over learners and modality · timing · review chip · chevron); on phones the row stacks with the chip at the right. Cards and rows arrive with a 30ms staggered rise (first nine only, never while typing a search). |
| Document | Scenario detail | **Brief / Full document** segmented control in the page header. Brief is the default until the reader picks Full themselves (only a click is remembered; an address with `?view=` doesn't change the preference). **Brief:** a one-page faculty sheet — patient card, scenario snapshot, observations (starting vital chips, then the phase track and vitals trend when there are two or more phases), SBAR. **Full:** sticky "On this page" contents + a single raised document; numbered sections, each with a tinted header band carrying its colour marker, number and (on a group's first section) group name above the heading; Progression opens with the phase track (each tile jumps to its phase) and trend. Below 1100px the side contents become a sticky **Contents** menu (a native select) above the document. A **Back to top** pill appears once the page is scrolled. The governance row carries **Status** (Draft / Incomplete / Ready for use) and formatted review dates with Overdue / Due soon / Not a valid date flags. **Download PDF** saves the open view (disabled on Files). **Files:** a third tab with a count; a raised panel holding a file list (left, 320px) and a viewer (right): title bar with open/download, the manager actions for editors, then the stage (image contained, or the browser's PDF viewer). Collapses to list-over-viewer below 960px. **Manikin:** a fourth tab (heart-pulse icon; below 520px the four tabs drop their icons to fit). Two raised cards (`--radius-xl`). The first: "Manikin programming" with the target simulator and phase count, **Edit phases** (editors) and primary **Export for LLEAP** (held back with `aria-disabled` while anything blocks export); then the export check — danger tint "N things to fix before this can be exported" with a plain list, warning tint "Check before running", or success tint "Ready to export"; then a settings × phases table (settings grouped under small uppercase group rows; phases as `P1 Name` column heads; values in tabular figures with muted units; values carried from an earlier phase in ink-3 with a screen-reader note; values SimHub fills in with a small ink-3 reason ("set by rhythm", "follows core"); a problem cell says "Fix in editor" in danger ink with an icon) scrolling sideways inside its own rounded frame on narrow screens; a one-line legend and an info line on where the file goes. The second: **Versions** — Current first (success badge), then each kept version with who replaced it and when, **Compare with current** (a wide dialog of per-phase before/after tables of manikin settings only) and **Export**. Download PDF is disabled on this tab. |
| Review schedule | Reviews | Large title (+ "N of M reviewed in the last 12 months"), **Export CSV** right. Then one raised card of six **status figures** (All · Overdue · Due within 30 days · Due in 31–90 days · No valid date · Current; danger / warning / success ink only when non-zero); each is a filter button (`aria-pressed`, selected = accent tint with a 3px accent underline). Then a table card: toolbar (search, programme and reviewer selects, count), the bulk bar, and the table: checkbox (rows the viewer can edit) · mono code + title link (+ Draft) · programmes · Written · Last reviewed (with "2 years ago") · Reviewed by (with the last outcome) · Next review due (date over a status chip in words) · ⋯ menu. Column headers sort (`aria-sort`); missing dates sort first. Below 1360px Programmes, Written and Reviewed by fold into muted lines under the scenario and last-reviewed date, and a **Sort** select joins the toolbar, so the due status and ⋯ stay on screen. A selection survives filtering: the bulk bar says "N selected · M hidden by filters" (warning ink, eye-slash icon) and offers **View selected** (a list with Remove, Remove hidden ones, Clear selection). Bulk dialogs always list their targets (code + title on a paper-2 block, hidden ones tagged). Overdue rows take `--color-danger-tint`, due-within-90-days rows `--color-warning-tint`; the chip always says which in words. Below 720px the figures go two-up and rows become stacked cards with labelled values. |
| Import (Workbench) | Import from iRIS (`#/import`, Admins) | Large title + one-line description, **Programmes** back link right. A dashed **drop zone** (surface fill, 56px icon circle, "Drop iRIS briefing PDFs here", accent tint while a file is over it; also a button that opens the file picker), then one raised **review table** card: a toolbar ("Check before importing" · a *Programme for every row* select with **Apply to all**), an intro line, and a row per PDF: file name and size · an editable mono **code** (uppercase) · what was read (title, patient, learners, phase count, timings, a **Details** disclosure with facts, the phases and their readings, and a warning-tint list of things to check) · a **programme** select · a status badge (Reading PDF / Checking / Ready / Ready · check N / Possible duplicate / Not read · Try again / Importing / Imported · Open ›). A foot bar with the count at the left, **Clear list** and the primary **Import N scenarios as drafts**. Imported rows take the success tint. Each file is independent; one failure never stops the batch. |
| Guide | Guide (`#/guide`, `#/guide/<article>`) | Help articles from `public/js/guide-content.js`, drawn by `guide.js`; open to every role. **Home:** large title + one line ("N articles"), then the **hero search** (the dashboard's raised pill, 760px) with a polite status line under it ("7 articles found"). With no query: a **Start here** panel (role badge, "A good order to read in:", **Take the one-minute tour** secondary at the right) holding 4–5 numbered steps on `--color-paper-2` tiles (mono number in a white circle, title, "Topic · N min read") chosen for the viewer's role; **Browse by topic**, a grid of topic `.panel`s (40px paper-2 icon square, title, one line, then article rows with a chevron; an article for a narrower audience than its topic carries a small role badge, and a topic for Editors or Admins shows its badge at the foot); then **Common questions**, two columns of question links that open the answering section. Typing replaces all of that with **results**: one raised list, each row the article title, "Topic › Section" and a snippet, query words marked (`mark`). ↓ moves from the search into the results, ↑/↓ between them, Enter opens the first; the query is kept as `?q=`. An empty result names the query and offers **Show every topic**. **Article:** three columns: a sticky 240px topic list (Guide home, a small search that opens results, every topic as an uppercase label over its articles; the current one paper-3, 600 weight, `aria-current="page"`) · the article, a raised `--radius-xl` sheet (breadcrumb, `3xl` title focused when reached from inside the guide, `md` lede, the audience badge and "N min read" over a hairline; a lock note when the reader's role can't do it; body at a 70ch measure; Related tiles and Previous / Next under a hairline) · a sticky **On this page** list (hairline rail, the section being read in ink 600 with a 2px accent edge, `aria-current="location"`). Section links scroll, focus the heading and record `?section=`; each `h2` has a copy-link icon button (shown on hover or focus; always on touch). Below 1240px the right list becomes an **On this page** disclosure at the top of the article; below 900px the topic list folds behind an **All topics** button. **Body conventions:** numbered steps (`.g-steps`: 28px paper-2 circles with mono numbers), callouts (`.g-callout` tip / note on paper-2 with an ink-3 icon, caution on the warning tint, always with a hidden "Tip:" / "Note:" / "Caution:"), tables on a paper-2 inset that scroll inside themselves, a glossary as two columns, `kbd` keys, inline links in accent with an underline, and **take me there** links (`.g-goto`, a secondary pill with an arrow) that open the real page and are left out for roles that can't use it. Opened with **?** from another page, the guide shows **Back to <page>** until you leave it. |
| Insights | Insights (`#/insights`) | Large title + a description naming the scope ("41 scenarios in the library: …"), a **programme select** at the right (All programmes · each programme · Not in a programme; `?programme=`). A five-figure **stats strip** (Scenarios · Ready for use % · Reviews in date % (warning ink when any are overdue) · hours of teaching · changes in 12 months). Then a 12-column grid of `.panel`s, each with a `lg` title and one line on what it shows, a **headline** figure (`2xl` value, muted unit, label) where it has one, then the chart: **Library pulse** (span 12; see Components) · **Readiness** (Ready / Incomplete / Draft stacked bar and legend with counts; "Most often missing" bars) · **Review horizon** (columns: Overdue (danger) and No date (warning), a dashed divider, then 12 months, those starting within 90 days in `--color-warning-line`; links to Reviews filtered to the same programme) · **ASPiH standards** (a 100% stacked bar per standard, short name with the full wording as its tooltip: Met · Needs work · Not applicable · Not reviewed) · **Session shape** (median total, a prebrief / scenario / debrief timeline, the debrief-to-run ratio in words, a session-length histogram) · **Section completeness** (each editor step with its section marker and Required tag; Complete · In progress · Not started) · **Modality** · **Programmes** (category dot, name as a link, count bar, hours; only for All programmes) · **People** (authors by scenarios, reviewers by reviews in 12 months, with avatars). Panels go full width below 1100px; on phones bar rows stack label-and-value over the bar. Every bar sits beside its number and words; quantities are ink and greys, status colours only carry status. |
| Organiser | Programme organiser | Large title, then a toolbar (Board / Matrix segmented control, filter). The description matches the layout: Board explains dragging (⌥/Alt to copy) and the ⋯ menu; Matrix explains the checkboxes; both say changes save straight away, with Undo. **Board:** grey lanes (one per programme, sharing the width, scrolling sideways only when they don't fit) holding white cards; the first lane, "Not in a programme", is a dashed outline instead. **Matrix:** a raised table with a sticky header row and scenario column; included cells take the accent tint. Read-only for non-Admins. |
| Wizard | Scenario editor | Header: title, one-line description, **Cancel** (**Close** once saved) · primary **Review and mark ready** (new / draft; opens the Review step) or **Save and close** (in use). Body: a 264px **step sidebar** (sticky) beside the form. Eight steps: **Overview & timing** (title, code, summary, learners, modality, location, session timing) · Learning outcomes · Patient & SBAR · Faculty & setup · Progression · Prebrief & debrief · **Governance & standards** (version, review dates, authors, sign-off, real-case note, ASPiH, references, version history) · **Review scenario**. Each sidebar entry: number in a ring of its section colour (teal fill when current, `aria-current="step"`), name, a "Required" tag on the two sections readiness needs, and a status line in words and icon: ✓ Complete · ! N needed for use · ◐ In progress · N of M · ○ Not started / Optional · not started · ⚠ N problems to fix. A key under the list says what complete and required mean. Below 960px the sidebar folds behind a "Step 3 of 8 · Patient & SBAR" button. Every step opens with a **step header**: a section-tint band with its colour marker, "Step N of 8 · Required to mark ready / Optional", the step name (`h2`, `tabindex="-1"`), one line of purpose and "Complete when it has:" chips (✓ / ○, each a link to its field). Changing step (sidebar, Previous / Next, links) shows the step, moves focus to its heading and aligns it under the top bar unless it's already in the top third of the screen. Sticky **footer**: **Previous: <step>** · save state ("Not saved yet", "Unsaved changes" warning, "Draft saved at 14:05" success) · **Save draft** (**Save changes** in use; saves and stays) · **Next: <step>** (on Review: **Mark ready for use**, held back with `aria-disabled` while details are missing, or **Save and close**). Phones: footer is two rows; Previous / Next show a small uppercase direction over the step name. Labels: `*` = required to save; a grey **Needed for use** tag = needed before it can be marked ready; a legend says the rest is optional. Widths follow content (`.w-xs` 8rem … `.w-lg` 26rem, `.grow` for narrative); long text uses auto-growing textareas. Lists start empty with a dashed **Add …** prompt; rows have visible, tied labels (in a phase's blocks, only the first row's show while rows sit side by side). **Session timing**: Prebrief + Scenario run + Debrief = parts total; the total session is worked out (read-only) unless **Allow extra time for setup, transitions or breaks** is ticked, when the extra is stated ("Includes 5 min…") and a shorter total is flagged inline with **Use N min**. Timing fields are checked on change. A new scenario starts from **Blank** (typical 10 + 15 + 30 timings, no rows), **Standard structure** (three empty phases, prebrief checklist, Diamond debrief questions, two faculty roles; no clinical content) or **Copy a scenario…** (content kept; code `-COPY`, title "(copy)"; dates, sign-off, ASPiH reviews and files not copied). **Review step**: readiness card (success / warning / danger tint, missing details grouped by section as links), each section's status with "To complete" chips and **Edit**, timing and ASPiH summaries, and a **faculty brief preview** (the scenario page's brief, headings shifted under the editor's, on the paper fill without a shadow). While the editor is open the page has scroll padding for the top bar and footer so focused fields are never hidden, and toasts sit above the footer (at the bottom on phones). |

**Navigation model:** Programmes (dashboard) → a programme's scenarios → scenario
document. The dashboard ends with the **All scenarios** library bar (dashed, not
raised) so scenarios not yet in any programme stay reachable. The document's
back button returns to the list it was opened from.

**Addresses.** Every main view and record has a hash route, so reloading keeps
the page and Back/Forward work: `#/` (`?q=` keeps a search),
`#/programmes/<id|all>` (`?q=`), `#/scenarios/<id>` (`?view=full|files`),
`#/scenarios/<id>/edit`, `#/scenarios/new`, `#/organiser`,
`#/reviews` (`?status=`, `?programme=`, `?q=`), `#/insights` (`?programme=`), `#/guide` (`?q=`), `#/guide/<article>` (`?section=`), `#/users`,
`#/recycle-bin`. Leaving the editor with unsaved changes (by any route, the
tour, sign-out or closing the tab) asks first; unchanged editors leave
silently.

There is **no live-run screen**. SimHub documents scenarios; it doesn't run them.

## Colour

Anchor hue ~250 (calm cool grey). Every neutral carries a trace of chroma.
Contrast below is WCAG 2.1, computed from the tokens.

| Token | Value | Role |
| --- | --- | --- |
| `--color-paper` | `oklch(97.4% 0.003 250)` | Page canvas |
| `--color-surface` | `oklch(99.9% 0.001 250)` | Cards, sheets, inputs |
| `--color-paper-2` / `-3` | `96.1%` / `93.4%` | Fills inside cards, hover / pressed, segmented-control track |
| `--color-rule` | `oklch(91.6% 0.004 250)` | Separators |
| `--color-rule-strong` | `oklch(66% 0.008 255)` | Input and control borders (3.1:1) |
| `--color-ink` / `-2` / `-3` | `21.5%` / `44%` / `51%` | Text: primary 16.3:1 · secondary 7.2:1 · muted 5.3:1 (5.1:1 on paper-2) |
| `--color-accent` | `oklch(49% 0.095 196)` | **Refined teal** — primary button, focus, "you are here" icon. White on teal 5.8:1. |
| `--color-accent-tint` | `oklch(95.6% 0.024 196)` | Selected rows, focus halo, editor badge |

**Accent discipline.** The teal marks *the* primary action in a region, focus,
and the active icon in a nav tab, step or segment. It's never a section colour
or a decorative fill. Keep it to 5% or less of any viewport.

**Status colours** (`--color-success`, `--color-warning`, `--color-danger`, each
with a `-tint`) carry meaning only: met/completed/review current/ready for use,
review due/rescue prompts/draft/incomplete/invalid date, destructive/allergies/
review overdue/field errors. Every status ink is
≥ 5.1:1 on its tint. Never use colour alone. Pair it with an icon or a word
("Met", "Never", "Deleted").

**Roles:** Admin = ink badge, Editor = accent tint, Read-Only = neutral.

**Avatars.** A person's avatar takes a stable colour from six of the category
colours (blue, green, orange, purple, pink, cyan — never red or amber, which
read as status): the `-tint` fill, a 1.5px ring in the base colour, ink
initials (first and last name). Identity only; the name is always beside it.

## Typography

- **Geist** (400–700) for everything, loaded once in `index.html`.
- **Geist Mono** for scenario codes, timers, vitals, emails and section numbers.
- Tabular numerals on timers, vitals, counts, stats and table cells.
- Headings are roman. Large titles 700 at `--text-3xl` (36–44px) with −0.032em
  tracking and 1.08 line height; section and card titles 700 at `lg`/`xl` with
  −0.02 to −0.025em. Body 400 at 16px. No italic headings.
- The sign-in headline alone uses `--text-display` (40–60px, −0.04em).
- Sentence case for every title, label and button ("New scenario", not "New Scenario").
- Scale: `--text-2xs` 11 · `xs` 12 · `sm` 14 · `base` 16 · `md` 18 · `lg` 22 · `xl` 28 · `2xl` 36 (px).

## Space, radius, elevation

- 4-pt scale: `--space-3xs` 4 · `2xs` 8 · `xs` 12 · `sm` 16 · `md` 24 · `lg` 32 · `xl` 48 · `2xl` 64 · `3xl` 96.
- Radius: 6 (badges, codes) · 10 (inputs, inset blocks, contents rows) · 18 (cards,
  panels) · 24 (the document, editor, sheets, sign-in card) · pill (buttons,
  search, segmented controls, nav tabs, toasts).
- **Depth comes from shadow, not outline.** `.panel` is white with
  `--shadow-card` and no border. Hover on a whole-card link deepens it to
  `--shadow-card-hover` (no lift, no scale). Menus use `--shadow-pop` plus a
  hairline; sheets use `--shadow-modal`. One shadow per element, never stacked.
- The top bar and nothing else is frosted: translucent surface with
  `--blur-chrome`, a hairline below, solid fallback where `backdrop-filter`
  isn't supported. The modal backdrop blurs the page behind it.
- Don't put a raised or bordered card inside another. Inside a panel, use
  `.card-inset` / `.fact` (a tinted fill) or a hairline divider (phases).

## Components

| Component | Rule |
| --- | --- |
| `.btn-primary` | Solid teal pill, one per view region. Label names the outcome ("Save scenario", "Sign in"). |
| `.btn-secondary` | White pill, hairline border and hairline shadow. Everything that isn't the primary action. |
| `.btn-ghost` | Back links and low-emphasis actions. |
| `.btn-danger` | White pill with red label, red tint on hover. `.btn-danger-solid` only inside a confirm dialog. |
| Sizes | 40px default · `.btn-sm` 32px · `.btn-lg` 48px. Press scales to 0.97. Labels never wrap. |
| `.icon-btn` | 36px circle, icon-only, **always** with `aria-label`. |
| `.panel` | The raised surface: white, 18px radius, soft shadow, no outline. |
| Programme cover | A programme card opens with a **cover**: the category's tint (`--cat-tint`, paper-2 when uncategorised), 84px tall, holding a typographic **monogram** in ink at `--text-2xl` (first letter + first digit in the name, else the second word's initial: "F1", "U5", "PN") and the category's name beside its dot. Below: name (whole-card link), a 2-line description, "**N** scenarios · run · session", then the first three scenarios (code · title · minutes) and "+ N more". Admin actions are one ⋯ `icon-btn` at the cover's top right (Open · Edit · Delete), above the stretched link. No side stripe, no top cap. |
| Scenario tile | Home, under the hero. One button per scenario (`.scn-tile`, raised, 18px radius): a 44px paper-2 icon square for the modality (manikin, infant, part-task trainer, simulated patient, screen, table-top; decoration beside the words) with the mono code and a Draft badge if so; the title (`md`, 2 lines); the first programme it's in ("+ N more", or "Not in a programme"); a foot with "15 min run · 60 min session" and an arrow. Four across, two below 1100px, one below 560px. The row is "Jump back in" (scenarios opened in this browser, `localStorage` `simhub.recentScenarios`) or "Latest in the library" when there are none; hidden while a search shows and when the library is empty; never lists a scenario that is gone. |
| Feature card | Home, "Explore SimHub". A `.panel` per page the viewer can use, laid out as one row: a 56px `--radius-lg` icon square (paper-2 fill, ink icon at 22px), the page's name (`md`, a stretched `.card-link`) over one line on what it's for, and an arrow at the right. No pictures, so the section reads calmly under the programmes. On hover or keyboard focus the icon square takes the accent tint with an accent icon and the arrow turns accent, as a nav tab's icon does when active; on touch screens it stays neutral. Organiser (table-columns) · Reviews (calendar-check) · Insights (chart-line) · Scenario editor (pen-to-square; people who can create scenarios) · Guide (book-open) · Users (user-gear; Admins). Three across (two when there are exactly four, two below 960px), one below 560px, where the cards tighten and the square is 48px. |
| Home imagery | `public/img/home/brief.webp` (1440 × 900), the hero's picture, made by `scripts/capture-home-art.js` from a demo library (never a real one). A real capture only, never re-drawn interface or stock photography; no browser frame around it. Decoration (`alt=""`, `aria-hidden`), sized with `width`/`height` so nothing shifts as it loads. Re-run the script when the faculty brief changes. The hero is the only picture on the home page. |
| Card links | Programme and scenario cards are whole-card targets: the title is a `.card-link` button stretched over the card. The focus ring is drawn on the card. Tools inside a card (edit, delete) sit above the stretched link. |
| `.badge` | 24px, 6px radius, tinted, 600 weight. Not pills. |
| `.view-switch` | iOS-style segmented control on a pill track (`role="tablist"`, arrow keys move between tabs). Selected segment: white, hairline shadow, teal icon. |
| `.fact-grid` / `.fact` | Labelled facts as tinted tiles: uppercase label above the value. Use instead of a two-column key/value table when the values are short to medium. |
| `.patient-card` | Patient identity (name, age · sex · weight, identifier) with the allergy line: red tint, warning icon and "Allergies: …" when entered; green check "No known allergies" only when that was entered (the editor's **No known allergies (confirmed)** box); a neutral grey "Allergies: not entered" when the field is blank. Blank is never a negative finding. |
| Forms | 44px controls, 10px radius, label above (600), help text below (`.form-help`). Focus = teal border + 4px accent-tint halo. Search fields are pills with a clear (×) button while they hold text. **Errors:** the field gets a red border and `aria-invalid`, the reason sits right under it in red with an icon (linked by `aria-describedby`), and a red-tint summary at the top of the form lists every problem as a link to its field. Saving opens the first problem's step and focuses its field; typed values are kept; editing a field clears its error. Messages are plain language and name the field ("Total session time must be at least 55 minutes…"); never schema or API wording. |
| Modal | `components.modalHeader(title)` + `components.showModal(focusId)`. A 24px-radius sheet over a blurred scrim. Escape and backdrop close it unless locked (forced password change). While open, `#app-shell` is `inert` and Tab / Shift+Tab wrap inside the sheet; closing returns focus to the opener, or its redrawn replacement (found again by id or data attribute), or the page heading. Menu items return focus to their ⋯ button before acting. `app.confirm()` returns focus to whatever opened it; a `danger` question opens on its safe choice (e.g. **Keep editing**), so Enter never discards work. |
| Toasts | Dark ink capsules, status-coloured icon, bottom-right; full-width on mobile. Errors are red. Clicks pass through a toast to what it covers; only its buttons are clickable. A plain message fades with a thin countdown line; one with an action (Undo, Open) has no countdown and a × **Dismiss** beside the action, and stays until used, dismissed (or Escape) or the view changes. |
| Navigation | Frosted top bar: wordmark · pill text tabs (Programmes · Organiser · Reviews · Insights · New scenario · Users; active = grey pill, 600 weight, teal icon) · a **?** `icon-btn` ("Help with this page": opens the guide article for the current page, or the guide home; grey pill with a teal icon while the guide is open) · user chip with menu (take the tour, guide, the / shortcut, change password, two-step sign-in, sign out). Below 1180px the chip drops the name (avatar and role stay) and the tabs tighten (10px padding) so tab labels never clip. |
| File list / viewer | Rows are buttons (60px; thumbnail, name, "PDF · size · date"); the selected row takes the accent tint and is `aria-current`. Up/down arrows move the selection. Actions act on the selected file: Rename, Copy to…, Move to… (secondary), Delete (danger, confirmed). Dragging files over the panel shows one dashed accent drop target. Files load through authenticated blob URLs, never bare links. |
| Organiser card | White, 10px radius, card shadow; checkbox · code + minutes · title (2 lines) · "In N programmes" (hover lists them) · ⋯ menu. Drag moves; ⌥/Alt copies; dropping shows a dashed accent slot labelled with the outcome ("Move here", "Copy here", "Add here", "Drop to remove…"). Selected cards take the accent tint and a 2px accent ring. |
| Popover menu | `components.openMenu(anchor, items)`: anchored below (or above) its button, arrow keys move, Escape returns focus, outside click / scroll / resize close it. Danger items in red after a separator. |
| Bulk bar | A floating capsule that docks under the top bar while scrolling: "N selected in <programme>" then actions. |
| iRIS import | `importers/iris.js` maps an iRIS "All / Technical Briefing" to a scenario; `public/js/iris-import.js` reads the PDF's text in the browser with pdf.js (`public/vendor/pdfjs`, loaded only on this page) as lines with the x position of each run, so iRIS's side-by-side columns can be separated. Imports are drafts (`createdVia: 'import'`, `importedFrom` the file name) intended for the chosen programme, with the PDF attached and an `import.iris` audit entry. The Diamond debrief gets the clinical points as *Technical skills*, the CRM points as *Non-technical skills* and iRIS's "Points for debrief" as prompts. Anything the parser couldn't place is said in the row's notes, never silently dropped. |
| Drafts panel | Dashboard, under the stats, for people who can edit drafts (never Read-Only). Warning-tint panel: "N drafts", one line on what drafts are, then a row per draft (newest first): mono code, title, and "Saved as a draft" or "API key “name”" · by · date · for programme · "N details needed for use" / "Ready to mark ready", with **Open ›** to the draft's page. |
| Draft notice | Warning-tint panel above a draft's document (and in its PDF): icon, "Draft — not ready for use.", who saved it (editor or API key) and for which programme, "Still needed: …" when governance details are missing, and for people who can edit it **Complete in editor** (while details are missing) or **Mark ready for use** / **Approve for use** (primary, confirms first). An in-use scenario missing details gets the grey **Incomplete** panel with **Add the details**. Drafts are hidden from Read-Only users, stay out of programmes until marked ready, carry a "Draft" badge everywhere and are never draggable into programmes. Older records are never assumed ready: they show Incomplete until their details are in. |
| One-time secret | A new API key is shown once in a locked sheet (no backdrop or Escape close) with Copy buttons; the key and its config are tinted mono blocks. |
| Welcome tour | `tour.js`. Offered once per account after first sign-in (the server records it on the user; finishing or dismissing both count), replayable from the user menu (**Take the tour**). Starts with a centred welcome card (brand mark, "Welcome to SimHub, <first name>", the user's role badge with one line on what that role can do, stop count, **Not now** / **Show me around**). Then a scrim (`--color-scrim`) with a cut-out over the real interface, a 2px teal ring around it, and a coach card beside it (below, above, right or left, whichever fits; docked to the bottom on phones): "N of M", title, two short paragraphs naming controls in bold, a dot per stop (current one a teal pill), **Back** / **Next** (**Finish** on the last). Stops are role-aware and any whose element isn't on screen are dropped. The tour opens an example scenario and the organiser itself. The page underneath is `inert`; Escape closes, arrow keys move. Stopping early on the first run toasts where to find it again. |
| Phase editor | **One phase at a time.** Above it, under "Phases, in the order they run" (with the **Simulator** select, LLEAP's model names, inline at the right), a wrapping strip of **phase tabs** (`role="tablist"`; two per row below 720px): each a `--color-paper-2` tile with mono "P1" · duration, the phase name (any "Phase 1 -" prefix dropped, as on the phase track) and its target observations on one truncated line; a danger icon when its manikin settings have something to fix. The selected tab takes the accent tint with an accent-line ring and a 3px accent underline. Arrow keys, Home and End move along the tabs and show each phase. A dashed **Add phase** tile ends the row. Below, the phase is a panel with a strong hairline border: a header (pinned under the top bar while the phase scrolls, from 721px up) with "Phase 2 of 3", the name (`h3`, `tabindex="-1"`) and four icon buttons (Move earlier / Move later, disabled at the ends, focus stays on the moved phase; Duplicate, which shows an open copy, "(copy)"; Delete, immediate, the next phase shown in its place, **Undo** in the toast). The body runs in the order an author thinks: name + duration and entry trigger; **Patient** (six compact target observation fields, patient presentation); **Learners** (investigations, expected actions, rescue prompts); then **Manikin**, folded behind one summary line on `--color-paper-2` ("Sinus Rhythm · 2 more settings · over 1 min", "Follows the observations", or "1 to fix" in danger / "1 to check" in warning ink first). Opening or closing Manikin does the same in every phase. Open, it says what the phase exports to and what the observations will set ("From the observations above: HR 110 · BP 125/80 …", plus the rhythm's heart rate limits), or what can't be used (danger ink) or won't be sent (warning ink); Heart rhythm, EtCO₂ and **Values change** (Immediately · Over 30 s … 15 min); **More settings** (a native disclosure, open when any is set, its summary counting what's set) holding small uppercase group labels (Heart, Breathing, Airway, Eyes and neurology, Bleeding, sweat and secretions, Sounds, Temperature, Invasive monitoring) over wrapping fields; and Operator notes. Every select starts with **Unchanged**; switches are Unchanged / On / Off selects; number fields show the model's range as the placeholder. Only settings the chosen simulator supports appear; a value it lacks stays visible with a dashed border and a warning-ink "Not on SimMan ALS" note. Unused presentation, investigation, action and prompt blocks are just their dashed **Add …** prompts, side by side; once used they become tinted blocks of rows. Side by side, only a block's first row shows its labels (later rows keep them for screen readers); stacked on phones, every row shows them. The panel's foot (`--color-paper-2`) offers **Previous phase: P1 Baseline** and **Next phase: P3 Resolution** (which moves focus to that phase's heading), or **Add another phase** on the last. An empty list offers **Add a phase** or **Start with Baseline, Deterioration and Resolution**. |
| ASPiH standard (editor) | A `fieldset` per standard (legend = the standard): four pill radios with icon and word, **Not reviewed** (default) · **Met** (success) · **Needs work** (warning) · **Not applicable** (neutral), then its own "Evidence or notes" textarea with a standard-specific prompt. Older records keep their answers; a warning-ink note explains a value read from the earlier Met tick box, or the generic text earlier versions filled in. A live summary ("3 of 8 reviewed · 2 met · 1 needs work · 0 not applicable") sits by the heading. On the scenario page each state is a badge with icon and word. |
| Phase track | `vitals.phaseTrack(phases)`. One `--color-paper-2` tile per phase in a row (two columns below 720px): mono "P1", the phase name (with any "Phase 1 -" prefix dropped) and its duration. Buttons that jump to the phase in the full document. |
| Vitals trend | `vitals.trendChart(phases)`, two or more phases. Small multiples, one per vital (HR, RR, SpO₂, systolic BP, temperature; never two units on one axis), each a `--color-paper-2` tile with its vital's 3px top rule. Fixed display ranges like a paper obs chart (widened only if a value falls outside), a white band for the adult normal range, a 2px ink line, 8px ink dots with a 2px ring, and two direct labels only: the most abnormal value and the last. Phase ticks P1…Pn below. Hovering a phase shows a hairline cursor in every panel and one tooltip with all of that phase's observations. Colours are written as sRGB attributes so the SVG is self-contained; Export PDF swaps each chart for an `<img>` of itself while it captures. |
| Review chip | Scenario cards. A badge from `nextReviewDue` (ISO or day-first, read by `simRules`): "Review current" (success, check), "Review due in N days" within 90 days (warning, clock), "Review overdue" (danger), "Review date not valid" (warning), or "No review date" (neutral). The date is in its tooltip. Drafts show their Draft badge instead; incomplete scenarios add an "Incomplete" badge. |
| Review dialogs | Narrow sheet, the scenario named under the title (or "N scenarios" that expands). Choices (outcome, review cycle, rename method and field) are **pill radios**: hairline pill, accent tint and accent border when chosen, a visible focus ring. **Record a review**: date · reviewer (name and role) · outcome · next due (6 months, 1, 2, 3 years, or a date) with the resulting date stated · notes. **Change due date**: date with "In 1 month … 1 year" ghost buttons, optional reason. **Rename** is the wide sheet (780px): method and field pills, the inputs for that method, then a **Preview** of before (struck through, muted) → after (600 weight) on a paper-2 fill, with errors and code warnings under each row; the primary button names the count and waits until something changes. **Copy**: title and code (or suffixes for several), programme, and option cards for files and "Review the copy in its own right". **Review history**: four facts (written, last reviewed + by, next due + chip, cycle) then a timeline, newest first: a round icon (success tint for a review, grey for a moved date), what happened, the outcome or reason, and "Recorded by … · saved in the editor" in muted text. |
| Stat tiles | Value over label; on the home hero each sits beside a 40px paper-2 icon square (ink-2 icon, never status-coloured). Counts are of unique scenarios ("Scenarios in the library"; "Scenario run time, all scenarios", each scenario once, debrief and prebrief excluded). The review tile is warning with a count when anything is due ("· N overdue", "· N without a valid date"); if nothing is due but some dates are missing or invalid it says "Scenario(s) have no valid review date"; only when every date is valid and none is due is it a success "✓ All current". Under it, an accent text link ("See overdue reviews ›", "See reviews ›", "Review schedule ›") opens the Reviews page filtered to match. |
| Table empty state | A short centred block inside the table: 56px icon circle, a title, one sentence, and the action as a secondary button (e.g. API keys). Missing table values are "—" with the reason in a tooltip, never "Unknown". |
| Not found | A centred empty state when an address points at a record that's gone or out of reach: compass icon, "Page not found", why, **Go to programmes** (primary) and **Browse all scenarios**. |
| Timings | Everywhere a duration shows, it says which: "15 min run · 60 min session" on cards and lists (sums count each scenario once); "Scenario run time", "Debrief", "Whole session, incl. prebrief" in documents. |
| Browser tab | `favicon.svg` (the heart-pulse mark on the teal tile) with 32px and Apple touch PNG fallbacks. The tab title is the page's own heading then "· SimHub" ("Users · SimHub", "<scenario title> · SimHub"). |
| Library pulse | Insights only. A year of activity as an ECG trace on monitor paper (the rhythm strip's 28px grid plus a faint 7px grid, inset hairline, 10px radius): a dashed baseline, one PQRST beat per week with work, its R wave proportional to that week's count (flat for quiet weeks), the trace in accent (2.25px, like the rhythm strip), ending in an accent dot at "This week". Month ticks below, the busiest week labelled directly. Below 560px it shows the last 26 weeks. Pointer or ←/→/Home/End (the strip is one tab stop) moves a dashed ink-3 cursor and an ink tooltip ("Week of 2 Nov 2026 · 2 reviews"), announced politely; Escape or leaving closes it. An "Activity by month" disclosure holds the same numbers as a table. |
| Rhythm strip | Sign-in only. A hand-built SVG ECG trace (`pathLength="1"`) on a 28px monitor grid, drawn once over 2.4s, ending in a dot. `aria-hidden`. |

## Motion

- Easings: `--ease-out` `cubic-bezier(0.16, 1, 0.3, 1)` (enter), `--ease-in` (exit), `--ease-in-out`.
- Durations: 120 / 200 / 300 / 440ms (`--dur-fast` / `base` / `slow` / `long`).
  Animate opacity and transform only (the sign-in rhythm strip and the
  Insights library pulse are the only stroke animations, and each draws once).
- Views rise 8px and fade in (440ms). Menus scale from 0.97 at their corner.
  Sheets scale from 0.96. Toasts rise 12px. Buttons press to 0.97.
- **Insights** arrival: the library pulse draws once (2.4s, as the rhythm strip; the busiest-week label and end dot fade in after it), and bars grow from their start (scaleX / scaleY, 440ms, 30ms apart). Changing the programme replays the bars and the draw; resizing redraws without motion.
- The welcome tour's cut-out glides between stops (position and size, 300ms), the one layout animation besides the rhythm-strip draw.
- Scenario tiles and feature cards arrive like programme cards (the 30ms staggered rise) and deepen their shadow on hover; a scenario tile presses to 0.985. Nothing on the home page depends on hover, so it reads the same on touch.
- No hover lift, scale, glow, bounce or infinite loop (skeleton pulse excepted).
  Focus rings appear instantly.
- `prefers-reduced-motion: reduce` collapses all motion; the trace appears drawn.

## Microinteractions

- **Silent success** for actions whose effect is visible: the change on screen is
  the confirmation, so don't add a toast. Signing in shows no toast — the
  dashboard greets the user by name.
- Toasts are for failures and for results the user can't see (exports, imports, copied passwords, a file copied or moved to another scenario). Uploads, renames and deletes are silent: the list shows the change.
- Reversible changes (organiser moves, copies, removals, reorders across programmes) apply at once and offer **Undo** in the toast (`app.showToast(msg, type, ms, { label, onClick })`) instead of asking first. Destructive actions that can't be undone confirm through `app.confirm({ danger: true })`.

## Accessibility floor

The target is **WCAG 2.2 AA**. Each item below is one the app relies on; break
none of them.

- WCAG 2.1 AA contrast on every text/background pair (verified values above).
- Visible `:focus-visible` ring on everything interactive. Text fields show
  focus as a 2px accent edge (border plus a 1px inner ring) inside the soft
  halo, never a colour change alone. Use `<button>` for anything clickable,
  never a clickable `<div>` or `<li>`.
- A **Skip to main content** link is the first Tab stop; it focuses the open
  page's heading.
- Sticky and fixed parts (top bar, editor footer, the pinned phase header)
  never cover the focused control: the page's `scroll-padding` accounts for
  each of them (2.4.11).
- **No time limits on actions.** A toast with an action (Undo, Open) stays
  until it's used, dismissed (its × or Escape) or the view changes; only plain
  messages fade. Two minutes before the 8-hour idle session ends, a notice
  offers **Stay signed in** (2.2.1).
- Single-key shortcuts can be turned off: **Press / to search** in the account
  panel (2.1.4). Add none without the same.
- `role="menu"` only where arrow keys, Home, End and Escape work (the shared
  popover menu). Anything else is a disclosure: a button with
  `aria-expanded` over plain buttons (the account panel).
- Everything dragged has a non-drag way (the organiser's ⋯ **Move to…** /
  **Copy to…**) (2.5.7).
- Errors are said in words beside the field and tied to it with
  `aria-describedby`, including a failed sign-in (3.3.1).
- Sign-in accepts pasting and password managers (`autocomplete` on both
  fields); never add a puzzle or a copy-this-code step (3.3.8).
- A table that scrolls sideways becomes a focusable, named region while it
  overflows (`components.watchScrollRegions`), so the keyboard can scroll
  it. Scroll containers are `position: relative`, so visually hidden labels
  inside them don't widen the page.
- Hover-only content (the vitals tooltip) closes with Escape and stays while
  the pointer is over it (1.4.13).
- Icon-only buttons carry `aria-label`. Decorative icons and art carry `aria-hidden="true"`.
- `[hidden]` always wins over component `display` rules.
- Layout holds at 320 / 375 / 414 / 768px with no horizontal page scroll. Wide
  tables scroll inside `.table-wrap` / `.table-scroll`. Touch targets are 36px
  or larger; form controls and primary buttons 44px or larger.
