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
presence: large confident titles, white cards that rest on a hairline ring and
a soft drop, pill controls, mono figures and generous space. Calm, light and
precise, with **one moment of drama**: the dark monitor panel (below). Outside
that panel there's no gradient, glow, ornament or bounce.

## Light, with one dark panel

There is **no dark mode**. The UI is a single light theme (`color-scheme: light`)
on a cool canvas (`--color-canvas`).

**The dark panel** (`--color-night`) is the one exception, and it appears in
exactly three places: the **home hero**, the **sign-in statement** (the left
half of the sign-in page) and the scenario document's **patient monitor** (the
starting observations beside the document header). Nowhere else, however
tempting: workbench pages, the rest of the document, dialogs and the editor
stay light. The panel is:

- `--color-night` fill, `--radius-hero` (32px), `--shadow-night` (a soft drop
  plus a 1px inset edge in `--color-night-edge`).
- The monitor grid: 1px lines in `--color-night-grid` every 28px, both ways
  (two `linear-gradient`s), the same 28px as the rhythm strip.
- **One** soft radial glow, `--color-night-glow` fading to transparent, about
  560px across, centred off the top-right corner. Never more than one, never
  behind the headline.
- An **ECG trace** in `--color-trace` (2px, round joins, `vector-effect:
  non-scaling-stroke`): the rhythm strip on sign-in; a full-width repeating
  PQRST strip (72px tall) across the home hero above its figures.
- Text in `--color-on-night` (headline, figures, strong words) and
  `--color-on-night-2` (lede, labels, units); links and the focus ring in
  `--color-on-night-accent`. Never `--color-ink-*` or `--color-accent` on night.
- **Glass on dark** for anything grouped on the panel: `--glass-fill` (white at
  7%), a 1px `--glass-rule` border (white at 12%), `backdrop-filter:
  var(--glass-blur)`, `--radius-xl`. Glass sits only on night, never on the
  light canvas. Where `backdrop-filter` isn't supported the fill alone still
  passes contrast (checked without blur below).
- White things on night (the hero search, the most urgent attention row) are
  solid `--color-surface` with ink text, so they read as the light UI showing
  through, and take `--shadow-lift`.

Print and PDF never show the panel: the sign-in page and home hero aren't
printed, and the patient monitor prints on paper in ink (hairline frame, each
numeric under a 3px rule in its vital colour, the trace in ink).

Vital-sign colours (`--vital-*`) are a recognition key only. They appear as a 6px
dot beside each target reading and each vitals-trend name in the scenario
document, and as dots beside the vital fields in the editor. They're never used
for text or for chart lines on light paper, because several fail contrast there
(chart lines and dots are ink). The one exception is the **patient monitor** on
night, where, as on a bedside monitor, each numeric and its label are in its
vital colour (all six are ≥ 4.5:1 on `--color-night`) and the ECG trace is in
`--vital-hr`.

**Section key.** The scenario document groups its sections by the editor's seven
editing steps (same names, from `simRules.SECTIONS`), and each group has a
system-style colour (`--sec-*`, with a `-tint`): Overview & timing (indigo),
Learning outcomes (blue), Patient & SBAR (pink), Faculty & setup (orange),
Progression (green), Prebrief & debrief (purple), Governance & standards (grey).
The editor uses the same key: the ring of each step number and the step
header's tint band and marker. In the scenario document the key is only the
6px dot beside each section number, contents entry and brief heading. The Review step is
neutral (ink-3 marker on paper-2). It is wayfinding only. The base colour is a small
marker: the dot beside a section's number and its contents entry. The tint
fills the editor's step header bands only. Never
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
| Entry (Split Studio) | Sign-in | Two halves. Left, the **statement on the dark panel** (see Light, with one dark panel): wordmark, display headline in `--color-on-night`, one-paragraph lede in `--color-on-night-2` and the rhythm strip (the ECG trace in `--color-trace` on the panel's own grid, drawn once, ending in its dot), with the glow in the panel's top-right corner. Right, on the light canvas, the white sign-in card, unchanged. Side by side, the panel stretches to the card's height (taller for first-time setup) with its content centred; 52px × 56px padding, 32px × 24px from 960px down, tighter again on phones with `--radius-xl`. Stacks to one column below 960px, statement first (the panel then spans the width). Every sign-in, setup, password-change and two-step state keeps this frame. Enrichment lives in three places only: the sign-in panel's trace, the home hero's trace, and the Insights library pulse (which reuses it on light paper). |
| Workbench | Programme dashboard, programme scenarios, Users, Recycle bin | Large title (+ one-line description) left, actions right, over a card grid or a table card. **The dashboard** (home) opens with the **home hero**, the dark panel (see Light, with one dark panel), 56px apart from the sections below it. Top, in two columns (wrapping to one below 1100px): **left**, a glass date chip (mono, uppercase, `xs`, a 7px `--color-trace` dot) over "Good evening, <first name>." (`--text-display`, 700, `--tracking-display`, line height 1), a lede in `--color-on-night-2` with the library's own counts in `--color-on-night` 600 ("Your library holds **24 scenarios** across **6 programmes**. Four things need a look.", counting the attention rows shown, or "Nothing needs a look right now."), the **hero search** (a white 60px pill with `--shadow-lift`, max 580px, a "/ to search" key chip at its right; `/` focuses it, ↓ moves into the results and Enter opens the first scenario found), then the Admin's library tools as **glass buttons** (New programme · Import from iRIS · a ⋯ menu with Recycle bin, Export library and Import backup). New scenario is not here: it lives in the top bar. **Right**, the **Needs your attention** glass panel (max 500px): a 15px 600 heading with **Open reviews →** (`--color-on-night-accent`) at its right, then one row per kind of attention, most urgent first: **Review overdue** · **Reviews due in 30 days** · **No valid review date** · **Drafts awaiting sign-off** · **Not in a programme** (drafts aren't counted in the review or programme rows). Each row is a button to the matching filtered view (Reviews `?status=overdue` / `?status=due30` / `?status=undated`, the Drafts section (scrolled to, its heading focused), `#/organiser?show=unassigned`, which opens the Organiser with **Show only these** on), `--radius-row`, with a mono figure (`--text-figure-lg`, 600, `--tracking-figure`), a 15px 600 label and one muted line naming what's in it ("Sepsis on the ward · due 12 Nov", "Oldest started 6 weeks ago"), and a chevron. The overdue row, when there is one, is solid white with ink text, its figure in `--color-danger` and an **Overdue** status pill; every other row is glass with its figure in `--color-warning-on-night` (due soon) or `--color-on-night`. Rows with nothing in them are hidden; when every row is hidden the panel shows a calm **All clear**: a `--color-success-on-night` check, "All clear" and one line ("Every review is in date and every scenario is in a programme."). Under the columns, the **ECG trace** spans the panel's width; then, above a `--color-night-rule` hairline, the **figures strip**: four mono figures (`--text-figure`, 600, `--tracking-figure`, unit at `md` in `--color-on-night-2`) over a 13px `--color-on-night-2` label, divided by `--color-night-rule` hairlines: Scenarios in the library · Ready for use % (N of M) · Reviews in date % · Scenario run time (h). No icon squares on night. Under the hero, the **scenarios row**: section heading "Jump back in" + "Scenarios you opened recently on this device." (or, before anything has been opened here, "Latest in the library" + "The scenarios written most recently."), with an **All scenarios →** secondary pill at the right; then Drafts; then Programmes. From 1100px down the attention panel moves under the greeting and tiles go two-up; below 760px everything stacks, the figures go two-up and the trace shortens. While a **search** shows, the attention panel, figures, scenarios row, Drafts and the Programmes heading step aside so results sit straight under the search. The Programmes section has a **category tab bar**, a segmented control (paper-3 track, the selected tab white with `--shadow-segment`; each tab a dot, the name and a count; only for categories that hold a programme; "All" groups programmes under tinted category headings only when there is more than one group) that **wraps** rather than scrolling; New category and Manage categories sit apart at the end for Admins, after a hairline. Programme cards are **covers** (see Components). The grid ends with the **library bar**: a dashed, full-width "All scenarios" row with its count and "Browse ›". **Searching** replaces the grid with results: *Scenarios* (whole library, each scenario once, with the programmes it's in or "Not in a programme"), then *Programmes* (name or description matches; the category tab narrows only these and says so, with "Search all categories"). Matches are marked; an empty result says what was searched. **A programme's page:** back link and actions, the large title, description and a totals line ("N scenarios · run · sessions"), then a toolbar: a wide search, a **Sort** select (Title · Code · Review due first · Longest run first) and a **Cards / List** segmented control, remembered per browser, with the count at the right. Cards match the home's scenario tiles: an icon square (the modality, tinted by the programme's category) and the status pill (with detail: "Due in 21 days"; an incomplete scenario shows Incomplete and its review state), the mono code over the title (17px, 650), a 2-line summary, then a foot above a hairline with the learners on one truncated line, and the modality beside "15 min run · 60 min session". The totals line under the title has its figures in mono. List: one raised panel, a 64px row per scenario (plain mono code · title over learners and modality · timing · status pill · chevron); on phones the row stacks with the chip at the right. Cards and rows arrive with a 30ms staggered rise (first nine only, never while typing a search). |
| Document | Scenario detail | **Brief / Full document** segmented control in the page header. Brief is the default until the reader picks Full themselves (only a click is remembered; an address with `?view=` doesn't change the preference). **Document hero:** the header (below) on the left and, when the scenario has a phase, the **patient monitor** on the right (max 380px; stacked under the header below 960px): a night panel (`--radius-xl`, `--shadow-night`, the 28px monitor grid, one corner glow) with "Starting observations" and "P1 · <name>" in small uppercase `--color-on-night-2`, an ECG trace in `--vital-hr` paced by the first phase's heart rate (drawn once, 2.4s), then the numerics in a 3 × 2 grid divided by `--color-night-rule` hairlines: HR, SpO₂ and BP large (mono 28px), RR, Temp and GCS smaller, each label and figure in its vital colour with the unit in `--color-on-night-2`. The title steps down to 28–40px beside it. **Context bar** (above 1100px): once the document header scrolls under the top bar, a frosted pill like the top bar fades in under it, holding the title, the patient's name and age, the allergy pill (danger tint "Allergies: …", success "No known allergies", or grey "Allergies not entered") and, in the full document, the section (and phase) being read; `aria-hidden` because it repeats the page, never printed. Jumps leave room for it. **Scenario flow** (`flow`), in the brief and at the top of Progression: a stepper of phases, side by side (each at least 210px, scrolling sideways past four) and a vertical stepper on phones: a 32px hairline ring (ink-3) with the mono "P1", a hairline on to the next node, the name (`md` 650), the duration, "Starts when" and the trigger, then HR, SpO₂, BP and RR as plain text (ink-3 label, mono figure) with an ↑ / ↓ where the value moved from the phase before (and "(up from 110)" for screen readers). In the full document each node jumps to its phase. **Brief:** a one-page faculty sheet — patient card beside the scenario snapshot (summary, learners, modality, location), **learning outcomes** (technical and non-technical in two numbered columns under sentence-case titles, without the curriculum mappings; left out when none are entered), **Scenario flow** (the starting values are on the monitor), then the vitals trend when there are two or more phases, SBAR. **Full:** sticky "On this page" contents + a single raised document, set as an **editorial clinical record**: no boxes inside the document, no uppercase labels, colour only where it means something (the allergy flag, the monitor, the vital dots, the small section markers). Sections are 96px apart (64px on phones and in print); each opens with a **1px ink rule**, then on one line the section's 6px colour dot, its mono number (ink-3) and the title (`--text-title`, 700). Content is **labelled rows** (`.doc-rows`): a 200px label column in ink-2 (`sm`, sentence case) beside the content in ink (15px, line height 1.6), hairlines between rows, the label stacking over the content on phones. Subheads (`md` 650) group rows within a section; related lists (outcomes, equipment and medications) sit in two columns, each a hairline list (outcomes numbered in mono ink-3 with the curriculum mapping under each; kit items with their category under and the quantity in mono at the right). The contents list numbers each section (mono, ink-3) beside its colour dot, wraps long names rather than truncating them, and nests the **phases** ("P2 · Deterioration", `xs`) on a hairline rail under Scenario progression; scroll-spy highlights the section and the phase being read (`aria-current="location"` on the most specific). Progression opens with the scenario flow and trend (small multiples on a hairline, a vital-colour dot by each name), then the phases hang off a **hairline timeline** (from 721px up): each phase's "P1" is a 40px hairline ring on the line. **Each phase** opens with its short name (any "Phase 1 -" prefix dropped; `lg` 700) and, at the right, "Phase 1 of 3 · duration" in ink-3, then labelled rows: Starts when, Target observations (six readings in a row, each a vital-colour dot and ink-3 label over a mono `lg` figure, no boxes), Patient (appearance, mood, the quoted line on a hairline left rule), Investigations, Expected actions (the role in ink-2 600 beside each action), Cues and rescue prompts ("if …" in ink-2 over the cue in ink 550 behind an ink-3 arrow), Manikin. **Diamond debrief:** a short lead naming the model, then the four stages laid out like rows: the label column holds the mono stage number, the stage name (`md` 650) and "≈ 3 min" in ink-3; the body holds the purpose in ink-2 and the question as a plain quoted line (`md` 500). Analysis lists each point (600) with its focus and question under it; Application adds "Faculty take-home points". Below 1100px the side contents become a sticky **Contents** menu (a native select, phases indented under Scenario progression) above the document. A **Back to top** pill appears once the page is scrolled. **Header actions**, right to left: **Edit scenario** (primary, for people who can edit it), **Download PDF** (secondary; saves the open view, disabled on Files and Manikin), and the ⋯ menu (Review history, Record review, Change due date, Rename, Copy, All reviews, then, after a separator and in danger red, **Move to recycle bin**, which confirms first). The back link names where the page was opened from (Home by default). **Document header:** the mono code, the title, the kicker ("Faculty brief" / "Scenario master document"), then **one governance line** under the title: the status pill (Draft / Incomplete grey, Ready for use green), "Version **1.0**", "Last reviewed **27 May 2026** by …", "Review due **27 May 2029**" with a Review overdue / Due soon / Not a valid date pill, items divided by hairlines, wrapping on narrow screens. Under it, the **At a glance** figures (both views, and in the PDF): four cells straight on the paper under a hairline, divided by hairlines (two-up below 720px) — Scenario run time · Debrief · Whole session, incl. prebrief · Phases — each a sentence-case ink-3 label over a mono figure (`xl`, 500, `--tracking-figure`) with its unit muted. These are the document's only timing figures. Document tables (`.meta-table`) have no header band: ink-3 `xs` 600 headers over a `--color-rule-strong` hairline. On phones key/value tables stack each label over its value; print restores the desktop layouts. **Print** (the browser's own) shows only the open document, as the PDF export does: no top bar, tabs, actions, contents or canvas; the desktop grids are restored (print evaluates media queries at paper width), backgrounds print, and headings stay with what follows. **Files:** a third tab with a count; a raised panel holding a file list (left, 320px) and a viewer (right): title bar with open/download, the manager actions for editors, then the stage (image contained, or the browser's PDF viewer). Collapses to list-over-viewer below 960px. **Manikin:** a fourth tab (heart-pulse icon; below 520px the four tabs drop their icons to fit). Two raised cards (`--radius-xl`). The first: "Manikin programming" with the target simulator and phase count, **Edit phases** (editors) and primary **Export for LLEAP** (held back with `aria-disabled` while anything blocks export); then the export check — danger tint "N things to fix before this can be exported" with a plain list, warning tint "Check before running", or success tint "Ready to export"; then a settings × phases table (settings grouped under small uppercase group rows; phases as `P1 Name` column heads; values in tabular figures with muted units; values carried from an earlier phase in ink-3 with a screen-reader note; values SimHub fills in with a small ink-3 reason ("set by rhythm", "follows core"); a problem cell says "Fix in editor" in danger ink with an icon) scrolling sideways inside its own rounded frame on narrow screens; a one-line legend and an info line on where the file goes. The second: **Versions** — Current first (success badge), then each kept version with who replaced it and when, **Compare with current** (a wide dialog of per-phase before/after tables of manikin settings only) and **Export**. Download PDF is disabled on this tab. |
| Review schedule | Reviews | Large title (+ "N of M reviewed in the last 12 months"), **Export CSV** right. Then one raised card of six **status figures**, each a mono figure (`--text-figure`, 600) over its label: All · Overdue · Due within 30 days · Due in 31–90 days · No valid date · Current. Status labels are dot pills, in their status colour (and the figure in danger / warning ink) only when non-zero, otherwise grey; each is a filter button (`aria-pressed`, selected = accent tint with a 3px accent underline). Then a table card: toolbar (search, programme and reviewer selects, count), the bulk bar, and the table: checkbox (rows the viewer can edit) · plain mono code over the title link (+ Draft pill) · programmes · Written · Last reviewed (with "2 years ago") · Reviewed by (with the last outcome) · Next review due (date over a dot pill in words: "Overdue by 18 days", "Due in 12 days") · ⋯ menu. Column headers sort (`aria-sort`); missing dates sort first. Below 1360px Programmes, Written and Reviewed by fold into muted lines under the scenario and last-reviewed date, and a **Sort** select joins the toolbar, so the due status and ⋯ stay on screen. A selection survives filtering: the bulk bar says "N selected · M hidden by filters" (warning ink, eye-slash icon) and offers **View selected** (a list with Remove, Remove hidden ones, Clear selection). Bulk dialogs always list their targets (code + title on a paper-2 block, hidden ones tagged). Overdue rows take `--color-danger-tint`, due-within-90-days rows `--color-warning-tint`; the chip always says which in words. Below 720px the figures go two-up and rows become stacked cards with labelled values. |
| Import (Workbench) | Import from iRIS (`#/import`, Admins) | Large title + one-line description, **Programmes** back link right. A dashed **drop zone** (surface fill, 56px icon circle, "Drop iRIS briefing PDFs here", accent tint while a file is over it; also a button that opens the file picker), then one raised **review table** card: a toolbar ("Check before importing" · a *Programme for every row* select with **Apply to all**), an intro line, and a row per PDF: file name and size · an editable mono **code** (uppercase) · what was read (title, patient, learners, phase count, timings, a **Details** disclosure with facts, the phases and their readings, and a warning-tint list of things to check) · a **programme** select · a status badge (Reading PDF / Checking / Ready / Ready · check N / Possible duplicate / Not read · Try again / Importing / Imported · Open ›). A foot bar with the count at the left, **Clear list** and the primary **Import N scenarios as drafts**. Imported rows take the success tint. Each file is independent; one failure never stops the batch. |
| Reference | Checklists (`#/checklists`) | Large title + one-line description, **Print** (and **Edit** for Admins) right. A bar: a pill segmented control, one tab per checklist with a `.tab-count` (44px tall, `base` text, arrow keys move between tabs; `?list=` holds the choice and the last one is remembered per browser) beside an ink-3 info line ("Prompts to talk through together. Nothing is ticked or recorded."); on phones the tabs go full width above the line. Then one raised **sheet** (`.panel`, max 880px): an uppercase ink-3 kicker "Session checklist", the checklist's name (`xl`, 700) and a one-line intro, then each section under an accent uppercase heading ruled out to the right. Questions are numbered straight through: a 32px paper-2 number circle (mono figures, as are the tab counts) beside the question (`md`, 600; `base` below 760px), hairlines between rows. Sub-points sit underneath in ink-2 with small dots, on one wrapping line when there are up to four short ones, otherwise stacked. There's nothing to tick: no checkboxes or inputs, so it never reads as a form. A quiet "Last edited by … on …" line under the sheet once an Admin has changed it. **Print** shows every sheet, each on its own A4 page, without the header, tabs or buttons; numbers become outlined circles. **Edit** swaps the sheet for an editor of the chosen checklist: name and "who it's for" fields, then per section a heading field with up/down/remove icon buttons, and each question as a paper-2 inset row (number · question field · sub-points textarea, one per line · up/down/remove stacked at the right, a row below 760px), **Add question** per section, **Add section** and **Remove checklist** at the foot; a sticky pill bar floats at the bottom with **Restore original wording** (ghost) left and **Cancel** · **Save changes** right. Leaving with unsaved edits asks first. |
| Guide | Guide (`#/guide`, `#/guide/<article>`; section titles "Start here", "Browse by topic" and "Common questions" at `--text-title`; topic icons are 44px icon squares) | Help articles from `public/js/guide-content.js`, drawn by `guide.js`; open to every role. **Home:** large title + one line ("N articles"), then the **hero search** (the dashboard's raised pill, 760px) with a polite status line under it ("7 articles found"). With no query: a **Start here** panel (role badge, "A good order to read in:", **Take the one-minute tour** secondary at the right) holding 4–5 numbered steps on `--color-paper-2` tiles (mono number in a white circle, title, "Topic · N min read") chosen for the viewer's role; **Browse by topic**, a grid of topic `.panel`s (40px paper-2 icon square, title, one line, then article rows with a chevron; an article for a narrower audience than its topic carries a small role badge, and a topic for Editors or Admins shows its badge at the foot); then **Common questions**, two columns of question links that open the answering section. Typing replaces all of that with **results**: one raised list, each row the article title, "Topic › Section" and a snippet, query words marked (`mark`). ↓ moves from the search into the results, ↑/↓ between them, Enter opens the first; the query is kept as `?q=`. An empty result names the query and offers **Show every topic**. **Article:** three columns: a sticky 240px topic list (Guide home, a small search that opens results, every topic as an uppercase label over its articles; the current one paper-3, 600 weight, `aria-current="page"`) · the article, a raised `--radius-xl` sheet (breadcrumb, `3xl` title focused when reached from inside the guide, `md` lede, the audience badge and "N min read" over a hairline; a lock note when the reader's role can't do it; body at a 70ch measure; Related tiles and Previous / Next under a hairline) · a sticky **On this page** list (hairline rail, the section being read in ink 600 with a 2px accent edge, `aria-current="location"`). Section links scroll, focus the heading and record `?section=`; each `h2` has a copy-link icon button (shown on hover or focus; always on touch). Below 1240px the right list becomes an **On this page** disclosure at the top of the article; below 900px the topic list folds behind an **All topics** button. **Body conventions:** numbered steps (`.g-steps`: 28px paper-2 circles with mono numbers), callouts (`.g-callout` tip / note on paper-2 with an ink-3 icon, caution on the warning tint, always with a hidden "Tip:" / "Note:" / "Caution:"), tables on a paper-2 inset that scroll inside themselves, a glossary as two columns, `kbd` keys, inline links in accent with an underline, and **take me there** links (`.g-goto`, a secondary pill with an arrow) that open the real page and are left out for roles that can't use it. Opened with **?** from another page, the guide shows **Back to <page>** until you leave it. |
| Insights | Insights (`#/insights`) | Large title + a description naming the scope ("41 scenarios in the library: …"), a **programme select** at the right (All programmes · each programme · Not in a programme; `?programme=`). A five-figure **stats strip** in mono figures (Scenarios · Ready for use % · Reviews in date % (warning ink when any are overdue) · hours of teaching · changes in 12 months). Then a 12-column grid of `.panel`s, each with a `lg` title and one line on what it shows, a **headline** figure (`2xl` mono value, muted unit, label) where it has one, then the chart: **Library pulse** (span 12; see Components) · **Readiness** (Ready / Incomplete / Draft stacked bar and legend with counts; "Most often missing" bars) · **Review horizon** (columns: Overdue (danger) and No date (warning), a dashed divider, then 12 months, those starting within 90 days in `--color-warning-line`; links to Reviews filtered to the same programme) · **ASPiH standards** (a 100% stacked bar per standard, short name with the full wording as its tooltip: Met · Needs work · Not applicable · Not reviewed) · **Session shape** (median total, a prebrief / scenario / debrief timeline, the debrief-to-run ratio in words, a session-length histogram) · **Section completeness** (each editor step with its section marker and Required tag; Complete · In progress · Not started) · **Modality** · **Programmes** (category dot, name as a link, count bar, hours; only for All programmes) · **People** (authors by scenarios, reviewers by reviews in 12 months, with avatars). Panels go full width below 1100px; on phones bar rows stack label-and-value over the bar. Every bar sits beside its number and words; quantities are ink and greys, status colours only carry status. |
| Organiser | Programme organiser | Large title and a description that matches the layout (Board: drag, ⌥/Alt to copy, the ⋯ menu; on touch screens, the ⋯ menu only; Matrix: the checkboxes; all say every change saves at once and can be undone). Under it, the **summary figures**: white pills with `--shadow-segment` and mono figures ("**14** scenarios", "**5** programmes", "🔗 **3** in more than one", Drafts awaiting approval when there are any) and, when any scenario is in no programme, a warning-tint button "⚠ **5** not in a programme · Show only these" (`aria-pressed`; pressed = white with a 2px warning ring and "Show all") that filters both layouts to those scenarios; otherwise a success "Every scenario is in a programme". Then the toolbar: Board / Matrix segmented control, and at the right "Showing 1–4 of 7 programmes" with ‹ › page buttons (only while lanes overflow; hidden below 720px) beside the filter. **Board:** quiet grey lanes (paper-3 softened toward the canvas, `--radius-xl`; 264px minimum, sharing the width, scrolling sideways when they don't fit, with a fade at the right edge). Each lane header: an uppercase category kicker with its dot ("No category" only when categories exist; otherwise no kicker) (+ and ⋯ at its right for Admins), the name (`md` 700, two lines at most, never broken mid-word) and "N scenarios · N min run". The first lane, "Not in a programme" (kicker "Unassigned"), is a dashed outline on the page canvas, **pinned at the left** while programmes scroll past it (a soft shadow shows when they're under it; not pinned on phones). An empty programme lane says so with an **Add scenarios** button. **Matrix:** a raised table with a sticky header row and scenario column; each programme header has its category kicker, name (opens the programme) and "N scenarios"; the header lights accent-tint with a 3px accent underline while the pointer is in its column; included cells take the accent tint; the last column, "In how many", flags "⚠ Not in any". Read-only for non-Admins. |
| Wizard | Scenario editor | Header: title, one-line description, **Cancel** (**Close** once saved) · primary **Review and mark ready** (new / draft; opens the Review step) or **Save and close** (in use). Body: two cards, a 272px **step sidebar** card (sticky) beside the form card, 24px apart. The sidebar opens with "N of 7 sections complete" (mono figures) over a full-width progress bar. Eight steps: **Overview & timing** (title, code, summary, learners, modality, location, session timing) · Learning outcomes · Patient & SBAR · Faculty & setup · Progression · Prebrief & debrief · **Governance & standards** (version, review dates, authors, sign-off, real-case note, ASPiH, references, version history) · **Review scenario**. Each sidebar entry: number in a ring of its section colour (teal fill when current, `aria-current="step"`), name, a "Required" tag on the two sections readiness needs, and a short status in words and icon: ✓ Complete · ! N left (details needed to mark ready) · ◐ N left (in progress) · ○ Not started / Optional · ⚠ N to fix; the full wording is in the step's accessible name. A complete step's ring fills with its section tint. Below 960px the sidebar folds behind a "Step 3 of 8 · Patient & SBAR" button. Every step opens with a **step header**: a section-tint band with its colour marker, "Step N of 8 · Required to mark ready / Optional", the step name (`h2`, `tabindex="-1"`), one line of purpose and "Complete when it has:" chips (✓ / ○, each a link to its field). Changing step (sidebar, Previous / Next, links) shows the step, moves focus to its heading and aligns it under the top bar unless it's already in the top third of the screen. Sticky **footer**: **Previous: <step>** · save state ("Not saved yet", "Unsaved changes" warning, "Draft saved at 14:05" success) · **Save draft** (**Save changes** in use; saves and stays) · **Next: <step>** (on Review: **Mark ready for use**, held back with `aria-disabled` while details are missing, or **Save and close**). Phones: footer is two rows; Previous / Next show a small uppercase direction over the step name. Labels carry **one requirement marker**, "needed to mark ready" in muted `xs` text after the label (no asterisk, no tag, no legend); the title and code are also needed to save a draft, which saving without them says on the field. Widths follow content (`.w-xs` 8rem … `.w-lg` 26rem, `.grow` for narrative); long text uses auto-growing textareas. Lists start empty with a dashed **Add …** prompt; rows have visible, tied labels (in a phase's blocks, only the first row's show while rows sit side by side). **Session timing**: Prebrief + Scenario run + Debrief + **Setup and breaks** (a buffer, 0 or more) = **one total**, shown as a mono figure over a proportional bar of the four parts in greys with a key; the extra is stated ("Includes 5 min…"). A saved total longer than its parts loads as the buffer; a shorter or missing one is held as saved and explained, with **Use N min**, until a timing changes (never silently rewritten). Timing fields are checked on change. A new scenario's first step opens with one line, **Start from**: three link-buttons (the chosen one ink and bold with a tick, `aria-pressed`) for **Blank** (typical 10 + 15 + 30 timings, no rows), **Standard structure** (three empty phases, prebrief checklist, Diamond debrief questions, two faculty roles; no clinical content) or **Copy a scenario…** (content kept; code `-COPY`, title "(copy)"; dates, sign-off, ASPiH reviews and files not copied). **Review step**: readiness card (success / warning / danger tint, missing details grouped by section as links), each section's status with "To complete" chips and **Edit**, timing and ASPiH summaries, and a **faculty brief preview** (the scenario page's brief, headings shifted under the editor's, on the paper fill without a shadow). While the editor is open the page has scroll padding for the top bar and footer so focused fields are never hidden, and toasts sit above the footer (at the bottom on phones). |

**Navigation model:** Home (dashboard and its programmes) → a programme's
scenarios → scenario document. **Library** is every scenario in one list. The dashboard ends with the **All scenarios** library bar (dashed, not
raised) so scenarios not yet in any programme stay reachable. The document's
back button returns to the list it was opened from.

**Addresses.** Every main view and record has a hash route, so reloading keeps
the page and Back/Forward work: `#/` (`?q=` keeps a search),
`#/programmes/<id|all>` (`?q=`), `#/scenarios/<id>` (`?view=full|files`),
`#/scenarios/<id>/edit`, `#/scenarios/new`, `#/organiser` (`?show=unassigned`),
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
| `--color-canvas` | `oklch(97.6% 0.004 230)` | Page canvas, a touch cooler than the cards' grey. `--color-paper` is its older name and points at it. |
| `--color-surface` | `oklch(99.9% 0.001 250)` | Cards, sheets, inputs |
| `--color-paper-2` / `-3` | `96.1%` / `93.4%` | Fills inside cards, hover / pressed, segmented-control track |
| `--color-rule` | `oklch(91.6% 0.004 250)` | Separators |
| `--color-rule-strong` | `oklch(66% 0.008 255)` | Input and control borders (3.1:1) |
| `--color-ink` / `-2` / `-3` | `21.5%` / `44%` / `51%` | Text: primary 16.4:1 · secondary 7.3:1 · muted 5.4:1 on the canvas (5.1:1 on paper-2) |
| `--color-ink-hover` | `oklch(30% 0.01 260)` | `.btn-ink` hover. White on it 13.6:1. |
| `--color-chrome` / `--color-chrome-rule` | white at 78% / `oklch(90% 0.006 240)` | Frosted top bar fill and edge. Nav text (ink-2) on it 7.7:1. |
| `--color-accent` | `oklch(49% 0.095 196)` | **Refined teal** — primary button, focus, "you are here" icon. White on teal 5.8:1. |
| `--color-accent-tint` | `oklch(95.6% 0.024 196)` | Selected rows, focus halo, editor badge |

**Night and glass** (the dark panel only; see Light, with one dark panel):

| Token | Value | Role |
| --- | --- | --- |
| `--color-night` | `oklch(22% 0.03 220)` | Dark panel fill |
| `--color-night-grid` | white at 4.5% | 28px monitor grid lines |
| `--color-night-rule` / `--color-night-edge` | white at 10% / `oklch(30% 0.03 220)` | Dividers inside the panel / its 1px inset edge |
| `--color-night-glow` | `oklch(60% 0.12 190 / 0.28)` | The one corner glow, at its core |
| `--color-on-night` | `oklch(97% 0.006 210)` | Headline, figures, strong words |
| `--color-on-night-2` | `oklch(80% 0.015 220)` | Lede, labels, units |
| `--color-on-night-accent` | `oklch(85% 0.08 185)` | Links and the focus ring on night |
| `--color-trace` | `oklch(78% 0.13 182)` | The ECG trace and its end dot |
| `--color-warning-on-night` / `danger-` / `success-` | `oklch(84% 0.13 78)` / `oklch(80% 0.1 25)` / `oklch(82% 0.12 160)` | Status figures and icons on night, always beside a word |
| `--glass-fill` / `--glass-fill-quiet` | white at 7% / 6% | Glass panels and rows / glass buttons |
| `--glass-rule` / `--glass-rule-strong` | white at 12% / 16% | Glass panel border / glass button border |
| `--glass-row` / `--glass-row-hover` | white at 3% / 5% | Rows inside a glass panel. They stack on the panel's own fill, so they stay faint to keep muted text at 4.5:1 over the glow. |

Contrast on night, computed with translucent layers composited in sRGB. "Glow"
is the glow's brightest point, the worst case; "glass" is checked without blur.

| Text | On | Ratio |
| --- | --- | --- |
| on-night | night · grid line · glow · glass · glass over glow | 15.8 · 14.1 · 10.7 · 13.1 · 8.7:1 |
| on-night-2 | night · glow · glass · glass over glow | 9.3 · 6.2 · 7.7 · 5.1:1 |
| on-night-accent | night · glow | 11.2 · 7.6:1 |
| warning- / danger- / success-on-night | glass over glow | 5.7 · 4.9 · 5.7:1 |
| on-night · on-night-2 · warning- · success-on-night | glass row over the glass panel over glow, at rest · on hover | 8.3 · 4.8 · 5.4 · 5.4:1 · 7.8 · 4.6 · 5.1 · 5.1:1 |
| on-night-accent | glass panel over glow | 6.4:1 |
| trace (graphic, 3:1 needed) | night · glow | 9.1 · 6.1:1 |

Contrast on the light side, checked across the redesign (WCAG 2.1):

| Text | On | Ratio |
| --- | --- | --- |
| ink · ink-2 · ink-3 | canvas · surface | 16.4 · 7.3 · 5.4 · 17.5 · 7.7 · 5.7:1 |
| ink · ink-2 | top bar / tab bar over the canvas | 17.3 · 7.7:1 |
| ink-2 | tab bar over the dark hero | 4.9:1 |
| ink (current tab) · ink-2 (Draft pill, segment track) | paper-3 | 14.4 · 6.4:1 |
| surface | ink · ink-hover (`.btn-ink`) | 17.5 · 13.6:1 |
| accent (links, Start from) | surface | 5.9:1 |
| on-ink-2 · surface | ink (tooltips, toasts) | 9.4 · 17.5:1 |
| focus ring · rule-strong input edge (graphics, 3:1) | surface | 4.5 · 3.1:1 |

The pale meter and chart fills (`--meter-due`, `--meter-draft`, `--color-chart-soft`, 1.4–2.3:1 on white) are pictures of numbers and words printed beside them, never the only signal.

**Print, PDF and QR** use `--color-print-paper` (#fff), `--color-print-ink` (#000) and `--color-print-rule` (#999), where a tinted near-white would print grey or confuse a scanner. The Organiser's pinned lane shadow is `--shadow-pin`. `style.css` holds no raw colour values; `color-mix()` only mixes tokens.

**Accent discipline.** The teal marks *the* primary action in a region, focus,
and the active icon in a nav tab, step or segment. It's never a section colour
or a decorative fill. Keep it to 5% or less of any viewport.

**Status colours** (`--color-success`, `--color-warning`, `--color-danger`, each
with a `-tint`) carry meaning only: met/completed/review current/ready for use,
review due/rescue prompts/draft/incomplete/invalid date, destructive/allergies/
review overdue/field errors. Every status ink is
≥ 5.1:1 on its tint (success 5.5, warning 5.1, danger 5.3:1). Never use colour alone. Pair it with an icon or a word
("Met", "Never", "Deleted").

**Charts** (Insights) use tokens only: ink and greys for quantities (`--chart-ink` is ink-2, `--color-chart-soft` the lighter grey for "later" columns, 2.0:1 on white, always beside its number), status colours for status, `--color-chart-grid` for the library pulse's fine grid, and `--color-on-ink-2` for muted text in ink tooltips (9.4:1 on ink).

**Readiness meter** (`--meter-ready`, `-due`, `-overdue`, `-draft` on
`--meter-track`): the segments of a programme's readiness bar. The words under
the bar ("6 ready · 1 due soon · 1 not ready") carry the meaning; the segments are a
picture of them, so the pale draft and due segments needn't reach 3:1.

**Roles:** Admin = ink badge, Editor = accent tint, Read-Only = neutral.

**Avatars.** A person's avatar takes a stable colour from six of the category
colours (blue, green, orange, purple, pink, cyan — never red or amber, which
read as status): the `-tint` fill, a 1.5px ring in the base colour, ink
initials (first and last name). Identity only; the name is always beside it.

## Typography

- **Geist** (400–700) for everything, loaded once in `index.html` from the
  bundled variable fonts in `public/vendor/geist` (never from Google). Card
  titles may use 650.
- **Geist Mono** for scenario codes, timers, vitals, emails and section numbers.
- Tabular numerals on timers, vitals, counts, stats and table cells.
- **Figures** (stat strips, the attention rows, Reviews and Insights status
  figures, counts on cards) are Geist Mono 600 with `--tracking-figure`
  (−0.04em): `--text-figure` (32px) in strips, `--text-figure-lg` (30px) in the
  attention rows. The unit sits right after the number, smaller (`md`) and
  muted ("79<small>%</small>", "7.5<small> h</small>").
- Headings are roman. Large titles 700 at `--text-3xl` (36–44px) with −0.032em
  tracking and 1.08 line height; section and card titles 700 at `lg`/`xl` with
  −0.02 to −0.025em. Body 400 at 16px. No italic headings.
- **Section titles** on workbench pages and the home page: 700 at
  `--text-title` (26px) with `--tracking-title` (−0.03em), always with a
  one-line description under them (`base`, ink-2), action at the right,
  aligned to the bottom.
- The sign-in headline and the home hero greeting alone use `--text-display`
  (40–60px, `--tracking-display`, line height 1), in `--color-on-night`.
- Sentence case for every title, label and button ("New scenario", not "New Scenario").
- Scale: `--text-2xs` 11 · `xs` 12 · `sm` 14 · `base` 16 · `md` 18 · `lg` 22 · `title` 26 · `xl` 28 · `figure-lg` 30 · `figure` 32 · `2xl` 36 (px).

## Space, radius, elevation

- 4-pt scale: `--space-3xs` 4 · `2xs` 8 · `xs` 12 · `sm` 16 · `md` 24 · `lg` 32 · `xl` 48 · `2xl` 64 · `3xl` 96.
- Radius: 6 `sm` (codes) · 10 `md` (inputs, inset blocks, contents rows) ·
  14 `icon` (44px icon squares) · 16 `row` (rows inside glass) · 18 `tile`
  (the monogram tile) · 22 `lg` (cards, panels, scenario tiles) · 24 `xl` (the
  document, editor, sheets, sign-in card, programme cards, glass panel) · 32
  `hero` (the dark panel) · pill (buttons, badges, search, segmented controls,
  nav tabs, the top bar, toasts).
- **Depth is a hairline ring plus a soft drop.** `.panel` and every card are
  white with `--shadow-card`: a 1px `--color-rule` ring and a soft drop below
  (`0 10px 24px -14px`, ink at 25%), one token applied once. No `border` on a
  card; the ring is the edge. Hover on a whole-card link deepens it to
  `--shadow-card-hover` (no lift, no scale). The selected segment of a
  segmented control uses `--shadow-segment`. Menus use `--shadow-pop` plus a
  hairline; sheets use `--shadow-modal`. Don't layer a second shadow on top of
  a token (the shared-card outline in the Organiser is the one exception).
- **The top bar** floats: a frosted pill inset `--chrome-inset` (16px) from the
  top and sides, max 1296px wide, `--color-chrome` with `--blur-chrome`, a 1px
  `--color-chrome-rule` edge and `--shadow-chrome`; solid surface where
  `backdrop-filter` isn't supported. It and glass on night are the only
  blurred surfaces; the modal backdrop blurs the page behind it.
- Page content sits in a 1296px column inside `--page-gutter` (32px; 16px from
  960px down), which the top bar shares.
- Don't put a raised or bordered card inside another. Inside a panel, use
  `.card-inset` / `.fact` (a tinted fill) or a hairline divider (phases).

## Components

| Component | Rule |
| --- | --- |
| `.btn-primary` | Solid teal pill, one per view region. Label names the outcome ("Save scenario", "Sign in"). |
| `.btn-secondary` | White pill, hairline border and hairline shadow. Everything that isn't the primary action. |
| `.btn-ink` | Solid `--color-ink` pill with white label and `--shadow-ink`; `--color-ink-hover` on hover. **One per screen**: the global **New scenario** in the top bar. Never inside a page region (that's `.btn-primary`). |
| `.btn-glass` | Dark panel only. `--glass-fill-quiet` with a 1px `--glass-rule-strong` border, `--color-on-night` label and icon, 44px. Hover raises the fill to `--glass-fill`. Focus ring in `--color-on-night-accent`. The hero's library tools. |
| `.btn-ghost` | Back links and low-emphasis actions. |
| `.btn-danger` | White pill with red label, red tint on hover. `.btn-danger-solid` only inside a confirm dialog. |
| Sizes | 40px default · `.btn-sm` 32px · `.btn-lg` 48px. Press scales to 0.97. Labels never wrap. |
| `.icon-btn` | 36px circle, icon-only, **always** with `aria-label`. |
| `.panel` | The raised surface: white, `--radius-lg` (22px), `--shadow-card` (hairline ring plus soft drop), no border. |
| Programme cover | A programme card (`--radius-xl`, `--shadow-card`, clipped) opens with a 112px **cover**: the category's tint (`--cat-tint`, paper-2 when uncategorised) with a **dotted pattern** (radial dots of the category colour at 22%, every 14px). On the cover, bottom left, a 60px white **monogram tile** (`--radius-tile`, `--shadow-tile`; the monogram in ink, 22px, 700, −0.03em: first letter + first digit in the name, else the second word's initial: "F1", "U5", "PN") that overlaps the card body by 34px; top right, the **category pill** (white at 75%, ink text, 600, `xs`; omitted when uncategorised). The body (40px top padding to clear the tile, 22px sides): name (19px, 700, −0.02em, a whole-card link) over a 2-line description (`sm`, ink-2); the **readiness bar**, an 8px row of rounded segments sized by count in `--meter-ready` · `-due` · `-overdue` · `-draft` order (3px gaps; empty segments left out), with the words under it ("6 ready · 1 due soon · 1 not ready", or "All 5 ready for use"; "not ready" is a draft or incomplete scenario, counted there whatever its review date; "Due soon" is within 90 days); then a foot above a hairline: "N scenarios" left, the run time in mono right ("2.5 h run"). Admin actions are one ⋯ `icon-btn` at the cover's top right (Open · Edit · Delete), above the stretched link, moving the category pill left. No side stripe, no top cap. |
| Scenario tile | Home, under the hero. One whole-card link per scenario (`.scn-tile`, white, `--radius-lg`, `--shadow-card`, 20px padding, 16px gaps): a top row with a 44px **icon square** for the modality (see Icon square; tinted by the scenario's first programme's category, paper-2 when it's in none) and, at the right, its **status pill** (Ready · Due soon · Review overdue · Draft); the mono code (`xs`, ink-2) over the title (17px, 650, −0.015em, 2 lines); a foot above a hairline: the modality left and the run time in mono right ("15 min"). A draft's foot shows "4 of 7 sections" with a mono % and a 5px accent progress bar instead. Four across, two below 1100px, one below 560px. The row is "Jump back in" (scenarios opened in this browser, `localStorage` `simhub.recentScenarios`) or "Latest in the library" when there are none; hidden while a search shows and when the library is empty; never lists a scenario that is gone. |
| Icon square | A 44px square, `--radius-icon` (14px), filled with a category tint (`--cat-*-tint`) or a status tint, holding a 22px stroke icon (1.9 stroke) in the matching base colour mixed 30% toward ink (`color-mix(in oklch, var(--cat-blue) 70%, var(--color-ink))`), or paper-2 with an ink-2 icon when neutral. Decoration beside words (`aria-hidden`); never the only signal. Scenario tiles, Guide topics, Insights panels. Not on night. |
| Card links | Programme and scenario cards are whole-card targets: the title is a `.card-link` button stretched over the card. The focus ring is drawn on the card. Tools inside a card (edit, delete) sit above the stretched link. |
| `.badge` | A **pill** (24px tall, `--radius-pill`, 10px sides, `xs`, 600), tinted. **Status pills** add a 6px `currentColor` dot before the word and always say it: **Ready** (success ink on success tint) · **Due soon** (warning) · **Review overdue** / **Overdue** (danger) · **Draft** (ink-2 on paper-3) · Incomplete (ink-2 on paper-3). A badge that carries its own icon (✓ Ready for use, ⚠ Not a valid date) shows the icon in place of the dot, never both. `.badge-draft` is the grey Draft pill. Never colour alone, never a dot without its word. Role badges (Admin ink, Editor accent tint, Read-Only neutral) and count badges are pills without a dot. |
| `.view-switch` | iOS-style segmented control on a pill track (`--color-paper-3`, 4px padding, 2px gaps; `role="tablist"`, arrow keys move between tabs). Selected segment: white with `--shadow-segment` (hairline ring and a 1px drop), ink 600, teal icon; the others ink-2, 500. The top-bar nav and the home category tabs use the same look. |
| `.fact-grid` / `.fact` | Labelled facts as tinted tiles: uppercase label above the value. Use instead of a two-column key/value table when the values are short to medium. |
| `.patient-card` | Patient identity (name, age · sex · weight, identifier) with the allergy line: red tint, warning icon and "Allergies: …" when entered; green check "No known allergies" only when that was entered (the editor's **No known allergies (confirmed)** box); a neutral grey "Allergies: not entered" when the field is blank. Blank is never a negative finding. |
| Forms | 44px controls, 10px radius, label above (600), help text below (`.form-help`). Focus = teal border + 4px accent-tint halo. Search fields are pills with a clear (×) button while they hold text. **Errors:** the field gets a red border and `aria-invalid`, the reason sits right under it in red with an icon (linked by `aria-describedby`), and a red-tint summary at the top of the form lists every problem as a link to its field. Saving opens the first problem's step and focuses its field; typed values are kept; editing a field clears its error. Messages are plain language and name the field ("Total session time must be at least 55 minutes…"); never schema or API wording. |
| Modal | `components.modalHeader(title)` + `components.showModal(focusId)`. A 24px-radius sheet over a blurred scrim. Escape and backdrop close it unless locked (forced password change). While open, `#app-shell` is `inert` and Tab / Shift+Tab wrap inside the sheet; closing returns focus to the opener, or its redrawn replacement (found again by id or data attribute), or the page heading. Menu items return focus to their ⋯ button before acting. `app.confirm()` returns focus to whatever opened it; a `danger` question opens on its safe choice (e.g. **Keep editing**), so Enter never discards work. |
| Toasts | Dark ink capsules, status-coloured icon, bottom-right; full-width on mobile. Errors are red. Clicks pass through a toast to what it covers; only its buttons are clickable. A plain message fades with a thin countdown line; one with an action (Undo, Open) has no countdown and a × **Dismiss** beside the action, and stays until used, dismissed (or Escape) or the view changes. |
| Navigation | The floating **top bar** (see Space, radius, elevation), 8px padding (16px at the left), three groups: **left**, the brand (32px teal tile, `--radius-md`, with the heart-pulse mark; "SimHub" 17px 700 −0.025em); **centre**, the nav as a **segmented control** on a paper-3 pill track: **Home · Library · Reviews · Insights · Checklists** (`aria-current="page"` on the selected one, which is white with `--shadow-segment`, ink 600; the others ink-2, 500; 14px, 8px × 18px); **right**, the **?** `icon-btn` ("Help with this page": opens the guide article for the current page, or the guide home; paper-3 with a teal icon while the guide is open), the one `.btn-ink` **New scenario** (people who can create scenarios), and the **avatar** (40px, its identity tint, a 2px white gap and a 1.5px `--color-accent-line` ring) opening the account menu (Users for Admins, take the tour, guide, the / shortcut, change password, two-step sign-in, sign out). **Library** opens all scenarios (`#/programmes/all`); the **Organiser** is reached from the Library page and the home attention panel; **Users** moves into the account menu. Below 1100px the nav tightens (12px sides) and the New scenario label shortens to "New" (its `aria-label` keeps the full name); from 820px to 761px, and below 360px, the "SimHub" word hides beside the mark so nothing clips. The bar's sides follow the page gutter (`--page-gutter`: 32px, 16px from 960px down), so it lines up with the content. **Below 760px** the top bar is one row 8px from the top (brand · ? · New · avatar) and the main nav becomes the **tab bar** (see below). |
| Tab bar | Phones only (below 760px). A second `nav` labelled "Main" (the top one is hidden, so only one is ever exposed) floating 8px above the foot of the screen and clear of the home indicator (`env(safe-area-inset-bottom)`): frosted like the top bar (`--color-chrome`, `--blur-chrome`, `--color-chrome-rule`, `--shadow-chrome`), `--radius-xl`, `--tabbar-h` 60px. Five equal tabs, each an icon over its word (`2xs`), at least 44px tall: **Home · Library · Reviews · Checklists · More**. The current one is ink on a paper-3 pill with a teal icon and `aria-current="page"`. **More** opens a popover menu: Insights · Organiser · Guide · (Admins: Users · Recycle bin) · Take the tour; it reads as current on those pages. Everything anchored to the foot (toasts, the Organiser bulk bar, Back to top, the checklist edit bar) sits above it using `--tabbar-space`, and the page has that much padding and `scroll-padding-bottom`. The editor is a focused task with its own sticky footer, so the tab bar steps aside there. Never printed. |
| File list / viewer | Rows are buttons (60px; thumbnail, name, "PDF · size · date"); the selected row takes the accent tint and is `aria-current`. Up/down arrows move the selection. Actions act on the selected file: Rename, Copy to…, Move to… (secondary), Delete (danger, confirmed). Dragging files over the panel shows one dashed accent drop target. Files load through authenticated blob URLs, never bare links. |
| Organiser card | White, `--radius-row`, card shadow; checkbox · code (truncates, never pushes the minutes down) + minutes · title (2 lines) · for a shared scenario, an accent link icon and "Also in <programme>" or "Also in N other programmes" (hover lists them) · ⋯ menu. Pointing at or focusing a shared card outlines its other appearances with a 2px accent-line ring, so it reads as one shared scenario. Drag moves; ⌥/Alt copies; dropping shows a dashed slot with an icon that names the outcome and the programmes involved ("Move here from Year 5", "Copy here, keeping it in Year 5", "Drop to remove it from Year 5" in danger ink over a danger-tint lane). A lane that already holds every dragged scenario refuses the drop: grey slot, "Already in this programme", ring in rule-strong. Selected cards take the accent tint and a 2px accent ring. **Move to… / Copy to…** dialogs disable programmes that already hold the scenarios ("already includes it") and the primary button names the destination ("Move to Paediatric emergencies"). Deleting a programme names it and says how many of its scenarios will then be in no programme. |
| Popover menu | White, `--radius-tile`, a hairline border and `--shadow-pop` (the account menu too). `components.openMenu(anchor, items)`: anchored below (or above) its button, arrow keys move, Escape returns focus, outside click / scroll / resize close it. Danger items in red after a separator. |
| Organiser bulk bar | A floating capsule centred at the foot of the screen (so selecting never shifts the content under the pointer): "N scenarios selected" over "from <programme>", then the actions and a × **Clear selection** (Esc). Toasts lift above it while it shows. On phones it spans the width with full-width actions. |
| iRIS import | `importers/iris.js` maps an iRIS "All / Technical Briefing" to a scenario; `public/js/iris-import.js` reads the PDF's text in the browser with pdf.js (`public/vendor/pdfjs`, loaded only on this page) as lines with the x position of each run, so iRIS's side-by-side columns can be separated. Imports are drafts (`createdVia: 'import'`, `importedFrom` the file name) intended for the chosen programme, with the PDF attached and an `import.iris` audit entry. The Diamond debrief gets the clinical points as *Technical skills*, the CRM points as *Non-technical skills* and iRIS's "Points for debrief" as prompts. Anything the parser couldn't place is said in the row's notes, never silently dropped. |
| Drafts panel | Dashboard, under the stats, for people who can edit drafts (never Read-Only). Warning-tint panel: "N drafts", one line on what drafts are, then a row per draft (newest first): mono code, title, and "Saved as a draft" or "API key “name”" · by · date · for programme · "N details needed for use" / "Ready to mark ready", with **Open ›** to the draft's page. |
| Draft notice | Warning-tint panel above a draft's document (and in its PDF): icon, "Draft — not ready for use.", who saved it (editor or API key) and for which programme, "Still needed: …" when governance details are missing, and for people who can edit it **Complete in editor** (while details are missing) or **Mark ready for use** / **Approve for use** (primary, confirms first). An in-use scenario missing details gets the grey **Incomplete** panel with **Add the details**. Drafts are hidden from Read-Only users, stay out of programmes until marked ready, carry a "Draft" badge everywhere and are never draggable into programmes. Older records are never assumed ready: they show Incomplete until their details are in. |
| One-time secret | A new API key is shown once in a locked sheet (no backdrop or Escape close) with Copy buttons; the key and its config are tinted mono blocks. |
| Welcome tour | `tour.js`. Offered once per account after first sign-in (the server records it on the user; finishing or dismissing both count), replayable from the user menu (**Take the tour**). Starts with a centred welcome card (brand mark, "Welcome to SimHub, <first name>", the user's role badge with one line on what that role can do, stop count, **Not now** / **Show me around**). Then a scrim (`--color-scrim`) with a cut-out over the real interface, a 2px teal ring around it, and a coach card beside it (below, above, right or left, whichever fits; docked to the bottom on phones): "N of M", title, two short paragraphs naming controls in bold, a dot per stop (current one a teal pill), **Back** / **Next** (**Finish** on the last). Stops are role-aware and any whose element isn't on screen are dropped. The tour opens an example scenario and the organiser itself. The page underneath is `inert`; Escape closes, arrow keys move. Stopping early on the first run toasts where to find it again. |
| Phase editor | **One phase at a time.** Above it, under "Phases, in the order they run" (with the **Simulator** select, LLEAP's model names, inline at the right), a wrapping strip of **phase tabs** (`role="tablist"`; two per row below 720px): each a `--color-paper-2` tile with mono "P1" · duration, the phase name (any "Phase 1 -" prefix dropped, as on the phase track) and its target observations on one truncated line; a danger icon when its manikin settings have something to fix. The selected tab takes the accent tint with an accent-line ring and a 3px accent underline. Arrow keys, Home and End move along the tabs and show each phase. A dashed **Add phase** tile ends the row. Below, the phase is a panel with a strong hairline border: a header (pinned under the top bar while the phase scrolls, from 721px up) with "Phase 2 of 3", the name (`h3`, `tabindex="-1"`) and four icon buttons (Move earlier / Move later, disabled at the ends, focus stays on the moved phase; Duplicate, which shows an open copy, "(copy)"; Delete, immediate, the next phase shown in its place, **Undo** in the toast). The body runs in the order an author thinks: name + duration and entry trigger; **Patient** (six compact target observation fields, patient presentation); **Learners** (investigations, expected actions, rescue prompts); then **Manikin**, folded behind one summary line on `--color-paper-2` ("Sinus Rhythm · 2 more settings · over 1 min", "Follows the observations", or "1 to fix" in danger / "1 to check" in warning ink first). Opening or closing Manikin does the same in every phase. Open, it says what the phase exports to and what the observations will set ("From the observations above: HR 110 · BP 125/80 …", plus the rhythm's heart rate limits), or what can't be used (danger ink) or won't be sent (warning ink); Heart rhythm, EtCO₂ and **Values change** (Immediately · Over 30 s … 15 min); **More settings** (a native disclosure, open when any is set, its summary counting what's set) holding small uppercase group labels (Heart, Breathing, Airway, Eyes and neurology, Bleeding, sweat and secretions, Sounds, Temperature, Invasive monitoring) over wrapping fields; and Operator notes. Every select starts with **Unchanged**; switches are Unchanged / On / Off selects; number fields show the model's range as the placeholder. Only settings the chosen simulator supports appear; a value it lacks stays visible with a dashed border and a warning-ink "Not on SimMan ALS" note. Unused presentation, investigation, action and prompt blocks are just their dashed **Add …** prompts, side by side; once used they become tinted blocks of rows. Side by side, only a block's first row shows its labels (later rows keep them for screen readers); stacked on phones, every row shows them. The panel's foot (`--color-paper-2`) offers **Previous phase: P1 Baseline** and **Next phase: P3 Resolution** (which moves focus to that phase's heading), or **Add another phase** on the last. An empty list offers **Add a phase** or **Start with Baseline, Deterioration and Resolution**. |
| ASPiH standard (editor) | A `fieldset` per standard (legend = the standard): four pill radios with icon and word, **Not reviewed** (default) · **Met** (success) · **Needs work** (warning) · **Not applicable** (neutral), then its own "Evidence or notes" textarea with a standard-specific prompt. Older records keep their answers; a warning-ink note explains a value read from the earlier Met tick box, or the generic text earlier versions filled in. A live summary ("3 of 8 reviewed · 2 met · 1 needs work · 0 not applicable") sits by the heading. On the scenario page each state is a badge with icon and word. |
| Phase track | `vitals.phaseTrack(phases)`. One `--color-paper-2` tile per phase in a row (two columns below 720px): mono "P1", the phase name (with any "Phase 1 -" prefix dropped) and its duration. Buttons that jump to the phase in the full document. |
| Vitals trend | `vitals.trendChart(phases)`, two or more phases. Small multiples, one per vital (HR, RR, SpO₂, systolic BP, temperature; never two units on one axis), each a `--color-paper-2` tile with its vital's 3px top rule. Fixed display ranges like a paper obs chart (widened only if a value falls outside), a white band for the adult normal range, a 2px ink line, 8px ink dots with a 2px ring, and two direct labels only: the most abnormal value and the last. Phase ticks P1…Pn below. Hovering a phase shows a hairline cursor in every panel and one tooltip with all of that phase's observations. Colours are written as sRGB attributes so the SVG is self-contained; Export PDF swaps each chart for an `<img>` of itself while it captures. |
| Status pill | `components.statusPill(s)` on tiles, cards, rows and search results; reads `nextReviewDue` (ISO or day-first, through `simRules`): **Ready** (success), **Due soon** on tiles or "Due in N days" / "Due today" with `{ detail: true }` (warning), **Review overdue** (danger), "Date not valid" (warning), "No review date" (neutral); the date is in its tooltip. A draft shows **Draft** (grey) instead; an incomplete scenario shows **Incomplete** (grey, what's missing in its tooltip), plus its review pill when detailed and the review isn't current. |
| Review dialogs | Narrow sheet, the scenario named under the title (or "N scenarios" that expands). Choices (outcome, review cycle, rename method and field) are **pill radios**: hairline pill, accent tint and accent border when chosen, a visible focus ring. **Record a review**: date · reviewer (name and role) · outcome · next due (6 months, 1, 2, 3 years, or a date) with the resulting date stated · notes. **Change due date**: date with "In 1 month … 1 year" ghost buttons, optional reason. **Rename** is the wide sheet (780px): method and field pills, the inputs for that method, then a **Preview** of before (struck through, muted) → after (600 weight) on a paper-2 fill, with errors and code warnings under each row; the primary button names the count and waits until something changes. **Copy**: title and code (or suffixes for several), programme, and option cards for files and "Review the copy in its own right". **Review history**: four facts (written, last reviewed + by, next due + chip, cycle) then a timeline, newest first: a round icon (success tint for a review, grey for a moved date), what happened, the outcome or reason, and "Recorded by … · saved in the editor" in muted text. |
| Stat tiles | Value over label. **On the home hero** the four figures sit on night with no icon squares (see Workbench): Scenarios in the library · Ready for use % with "(N of M)" · Reviews in date % · Scenario run time in hours. Counts are of unique scenarios (run time counts each scenario once, debrief and prebrief excluded). What used to be the review tile's warning ("· N overdue") now lives in the **Needs your attention** panel, which links to Reviews filtered to match. **On light pages** (Reviews, Insights, the Organiser's summary) figures are mono (see Typography) in ink, with status ink only when non-zero. |
| Data table | `.data-table` inside a `.panel`: header cells on white in ink-3 `xs` 600 with a hairline under them (no grey header band), 14px × 24px cells, hairlines between rows, paper-2 on hover, accent tint when selected. Codes and figures in mono. |
| Table empty state | A short centred block inside the table: 56px icon circle, a title, one sentence, and the action as a secondary button (e.g. API keys). Missing table values are "—" with the reason in a tooltip, never "Unknown". |
| Recycle bin card | A scenario card's anatomy: a neutral icon square (trash can) and a **Deleted** pill, the mono code over the title, the summary, then the author and "Deleted 30 Nov 2026, 20:32" above **Restore** (secondary, wide) and **Erase** (danger). The page's back link is a ghost **Home**. |
| Not found | A centred empty state when an address points at a record that's gone or out of reach: compass icon, "Page not found" (`--text-title`), why, **Go to Home** (primary) and **Open the Library**. |
| Timings | Everywhere a duration shows, it says which: "15 min run · 60 min session" on cards and lists (sums count each scenario once); "Scenario run time", "Debrief", "Whole session, incl. prebrief" in documents. |
| Browser tab | `favicon.svg` (the heart-pulse mark on the teal tile) with 32px and Apple touch PNG fallbacks. The tab title is the page's own heading then "· SimHub" ("Users · SimHub", "<scenario title> · SimHub"). |
| Library pulse | Insights only. A year of activity as an ECG trace on monitor paper (the rhythm strip's 28px grid plus a faint 7px grid, inset hairline, 10px radius): a dashed baseline, one PQRST beat per week with work, its R wave proportional to that week's count (flat for quiet weeks), the trace in accent (2.25px, like the rhythm strip), ending in an accent dot at "This week". Month ticks below, the busiest week labelled directly. Below 560px it shows the last 26 weeks. Pointer or ←/→/Home/End (the strip is one tab stop) moves a dashed ink-3 cursor and an ink tooltip ("Week of 2 Nov 2026 · 2 reviews"), announced politely; Escape or leaving closes it. An "Activity by month" disclosure holds the same numbers as a table. |
| Hero trace | Home hero only. A full-width SVG of repeating PQRST beats (one every 200 units on a 1400 × 80 box, `preserveAspectRatio="none"`, `vector-effect: non-scaling-stroke`), 2px `--color-trace` at 85% opacity, 72px tall, `aria-hidden`. Drawn once on arrival, like the rhythm strip. Decoration only: it doesn't encode data. |
| Rhythm strip | Sign-in only, on the dark panel. A hand-built SVG ECG trace (`pathLength="1"`) in `--color-trace` on the panel's 28px monitor grid, drawn once over 2.4s, ending in a `--color-trace` dot. `aria-hidden`. |

## Motion

- Easings: `--ease-out` `cubic-bezier(0.16, 1, 0.3, 1)` (enter), `--ease-in` (exit), `--ease-in-out`.
- Durations: 120 / 200 / 300 / 440ms (`--dur-fast` / `base` / `slow` / `long`).
  Animate opacity and transform only (the sign-in rhythm strip, the home hero
  trace and the Insights library pulse are the only stroke animations, and
  each draws once). The dark panel's glow never moves.
- Views rise 8px and fade in (440ms). Menus scale from 0.97 at their corner.
  Sheets scale from 0.96. Toasts rise 12px. Buttons press to 0.97.
- **Insights** arrival: the library pulse draws once (2.4s, as the rhythm strip; the busiest-week label and end dot fade in after it), and bars grow from their start (scaleX / scaleY, 440ms, 30ms apart). Changing the programme replays the bars and the draw; resizing redraws without motion.
- The welcome tour's cut-out glides between stops (position and size, 300ms), the one layout animation besides the rhythm-strip draw.
- Scenario tiles arrive like programme cards (the 30ms staggered rise) and deepen their shadow on hover; a scenario tile presses to 0.985. Nothing on the home page depends on hover, so it reads the same on touch.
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
  or larger; form controls, primary buttons and tab-bar tabs 44px or larger.
  Text buttons in tables and panels are at least 24px tall, and on touch
  screens checkboxes and radios are 24px (2.5.8). Every page is checked at
  390 and 768px.
