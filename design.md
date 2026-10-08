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
top rule on each vital chip in the scenario document and as dots beside the
vital fields in the editor. They're never used for text, because several fail
contrast on light paper.

**Section key.** The scenario document groups its sections by the editor's seven
steps, and each group has a system-style colour (`--sec-*`, with a `-tint`):
General & governance (indigo), Learning outcomes (blue), Patient & SBAR (pink),
Faculty & setup (orange), Progression (green), Prebrief & debrief (purple),
ASPiH & references (grey). It is wayfinding only. The base colour is a small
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
| Entry (Split Studio) | Sign-in | Two halves on the page canvas: wordmark, display headline, one-paragraph lede and the rhythm strip (an ECG trace on monitor-grid paper, drawn once) on the left; the sign-in card on the right. Stacks to one column below 960px, statement first. The only screen with enrichment. |
| Workbench | Programme dashboard, programme scenarios, Users, Recycle bin | Large title (+ one-line description) left, actions right, over a card grid or a table card. The dashboard opens with a greeting: today's date over "Good morning, <first name>", then the stats card. Its programmes section has a **category tab bar** (pill tabs with a dot and a count; "All" groups programmes under tinted category headings), with New category and Manage categories at the end for Admins. |
| Document | Scenario detail | **Brief / Full document** segmented control in the page header (the last choice is remembered per browser; Brief by default). **Brief:** a one-page faculty sheet — patient card, scenario snapshot, starting observations, SBAR. **Full:** sticky "On this page" contents + a single raised document; numbered sections, each with a tinted header band carrying its colour marker, number and (on a group's first section) group name above the heading. Export PDF exports the open view (it's disabled on Files). **Files:** a third tab with a count; a raised panel holding a file list (left, 320px) and a viewer (right): title bar with open/download, the manager actions for editors, then the stage (image contained, or the browser's PDF viewer). Collapses to list-over-viewer below 960px. |
| Organiser | Programme organiser | Large title, then a toolbar (Board / Matrix segmented control, filter). **Board:** grey lanes (one per programme, sharing the width, scrolling sideways only when they don't fit) holding white cards; the first lane, "Not in a programme", is a dashed outline instead. **Matrix:** a raised table with a sticky header row and scenario column; included cells take the accent tint. Read-only for non-Admins. |
| Wizard | Scenario editor | Pill step tabs on a tinted bar, form body, sticky Previous/Next footer. |

**Navigation model:** Programmes (dashboard) → a programme's scenarios → scenario
document. The dashboard ends with an **All scenarios** card (dashed outline, not
raised) so scenarios not yet in any programme stay reachable. The document's
back button returns to the list it was opened from.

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
with a `-tint`) carry meaning only: met/completed, review due/rescue prompts,
destructive/allergies. Every status ink is ≥ 5.1:1 on its tint. Never use colour
alone. Pair it with an icon or a word ("Met", "Never", "Deleted").

**Roles:** Admin = ink badge, Editor = accent tint, Read-Only = neutral.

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
| Card links | Programme and scenario cards are whole-card targets: the title is a `.card-link` button stretched over the card. The focus ring is drawn on the card. Tools inside a card (edit, delete) sit above the stretched link. |
| `.badge` | 24px, 6px radius, tinted, 600 weight. Not pills. |
| `.view-switch` | iOS-style segmented control on a pill track (`role="tablist"`, arrow keys move between tabs). Selected segment: white, hairline shadow, teal icon. |
| `.fact-grid` / `.fact` | Labelled facts as tinted tiles: uppercase label above the value. Use instead of a two-column key/value table when the values are short to medium. |
| `.patient-card` | Patient identity (name, age · sex · weight, identifier) with the allergy flag: red tint, warning icon and the word "Allergies", or a green "No known allergies". |
| Forms | 44px controls, 10px radius, label above (600), help text below (`.form-help`). Focus = teal border + 4px accent-tint halo. Search fields are pills. |
| Modal | `components.modalHeader(title)` + `components.showModal(focusId)`. A 24px-radius sheet over a blurred scrim. Escape and backdrop close it unless locked (forced password change). |
| Toasts | Dark ink capsules, status-coloured icon, bottom-right; full-width on mobile. Errors are red. |
| Navigation | Frosted top bar: wordmark · pill text tabs (active = grey pill, 600 weight, teal icon) · user chip with menu (change password, sign out). |
| File list / viewer | Rows are buttons (60px; thumbnail, name, "PDF · size · date"); the selected row takes the accent tint and is `aria-current`. Up/down arrows move the selection. Actions act on the selected file: Rename, Copy to…, Move to… (secondary), Delete (danger, confirmed). Dragging files over the panel shows one dashed accent drop target. Files load through authenticated blob URLs, never bare links. |
| Organiser card | White, 10px radius, card shadow; checkbox · code + minutes · title (2 lines) · "In N programmes" (hover lists them) · ⋯ menu. Drag moves; ⌥/Alt copies; dropping shows a dashed accent slot labelled with the outcome ("Move here", "Copy here", "Add here", "Drop to remove…"). Selected cards take the accent tint and a 2px accent ring. |
| Popover menu | `components.openMenu(anchor, items)`: anchored below (or above) its button, arrow keys move, Escape returns focus, outside click / scroll / resize close it. Danger items in red after a separator. |
| Bulk bar | A floating capsule that docks under the top bar while scrolling: "N selected in <programme>" then actions. |
| Draft notice | Warning-tint panel above a draft's document: icon, "Draft — needs clinical review before use.", who created it and with which key, and **Approve for use** (primary) for people who can edit it. Approval confirms first. The dashboard lists drafts in a warning-tint panel under the stats; drafts carry a "Draft" badge everywhere else and are never draggable into programmes. |
| One-time secret | A new API key is shown once in a locked sheet (no backdrop or Escape close) with Copy buttons; the key and its config are tinted mono blocks. |
| Welcome tour | `tour.js`. Offered once per account after first sign-in (the server records it on the user; finishing or dismissing both count), replayable from the user menu (**Take the tour**). Starts with a centred welcome card (brand mark, "Welcome to SimHub, <first name>", the user's role badge with one line on what that role can do, stop count, **Not now** / **Show me around**). Then a scrim (`--color-scrim`) with a cut-out over the real interface, a 2px teal ring around it, and a coach card beside it (below, above, right or left, whichever fits; docked to the bottom on phones): "N of M", title, two short paragraphs naming controls in bold, a dot per stop (current one a teal pill), **Back** / **Next** (**Finish** on the last). Stops are role-aware and any whose element isn't on screen are dropped. The tour opens an example scenario and the organiser itself. The page underneath is `inert`; Escape closes, arrow keys move. Stopping early on the first run toasts where to find it again. |
| Rhythm strip | Sign-in only. A hand-built SVG ECG trace (`pathLength="1"`) on a 28px monitor grid, drawn once over 2.4s, ending in a dot. `aria-hidden`. |

## Motion

- Easings: `--ease-out` `cubic-bezier(0.16, 1, 0.3, 1)` (enter), `--ease-in` (exit), `--ease-in-out`.
- Durations: 120 / 200 / 300 / 440ms (`--dur-fast` / `base` / `slow` / `long`).
  Animate opacity and transform only (the rhythm-strip draw is the one stroke
  animation, and it runs once).
- Views rise 8px and fade in (440ms). Menus scale from 0.97 at their corner.
  Sheets scale from 0.96. Toasts rise 12px. Buttons press to 0.97.
- The welcome tour's cut-out glides between stops (position and size, 300ms), the one layout animation besides the rhythm-strip draw.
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

- WCAG 2.1 AA contrast on every text/background pair (verified values above).
- Visible `:focus-visible` ring on everything interactive. Use `<button>` for
  anything clickable, never a clickable `<div>` or `<li>`.
- Icon-only buttons carry `aria-label`. Decorative icons and art carry `aria-hidden="true"`.
- `[hidden]` always wins over component `display` rules.
- Layout holds at 320 / 375 / 414 / 768px with no horizontal page scroll. Wide
  tables scroll inside `.table-wrap` / `.table-scroll`. Touch targets are 36px
  or larger; form controls and primary buttons 44px or larger.
