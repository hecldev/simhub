# Design — SimHub

The locked design system for the SimHub web app. Every UI change reads this
file first. Extend or amend it when the system needs to grow; don't override it
per screen.

Tokens live in [`public/css/tokens.css`](public/css/tokens.css). Component and
layout rules live in [`public/css/style.css`](public/css/style.css). Pages must
reference tokens by name (`var(--color-ink-2)`), never raw colour values.

## Genre

**Modern-minimal, app scope.** SimHub is a working tool for simulation faculty:
they use it to write, organise, review and export scenarios. Function carries
every screen. There's no decoration, glass, gradient, glow or hover lift.

## Light only

There is **no dark mode**. The UI is a single light theme (`color-scheme: light`)
with no dark surfaces.

Vital-sign colours (`--vital-*`) are a recognition key only. They appear as a 3px
top rule on each vital chip in the scenario document and as dots beside the
vital fields in the editor. They're never used for text, because several fail
contrast on light paper.

## Page families

| Family | Screens | Shape |
| --- | --- | --- |
| Workbench | Programme dashboard, programme scenarios, Users, Recycle bin | Page header (title + one-line description left, actions right) over a grid or table |
| Document | Scenario detail | Sticky "On this page" TOC + a single bordered document; numbered sections, each number stacked above its heading |
| Wizard | Scenario editor | Stepper tabs on a tinted bar, form body, sticky Previous/Next footer |

**Navigation model:** Programmes (dashboard) → a programme's scenarios → scenario
document. The dashboard ends with an **All scenarios** card (dashed border) so
scenarios not yet in any programme stay reachable. The document's back button
returns to the list it was opened from.

There is **no live-run screen**. SimHub documents scenarios; it doesn't run them.

## Colour

Anchor hue ~200 (cool, faintly teal). Every neutral carries a trace of chroma
toward it.

| Token | Value | Role |
| --- | --- | --- |
| `--color-paper` | `oklch(98.2% 0.004 200)` | Page background |
| `--color-surface` | `oklch(99.7% 0.002 200)` | Panels, header, inputs |
| `--color-paper-2` / `-3` | `96.2%` / `93.5%` | Inset blocks, table heads, hover / pressed |
| `--color-rule` | `oklch(90.5% 0.007 210)` | Hairlines between regions |
| `--color-rule-strong` | `oklch(66% 0.012 220)` | Input and control borders (3.1:1) |
| `--color-ink` / `-2` / `-3` | `24%` / `42%` / `52%` | Text: primary 15.6:1 · secondary 8.0:1 · muted 5.2:1 |
| `--color-accent` | `oklch(47% 0.085 195)` | **Deep teal** — primary button, focus ring, active nav/step/phase |
| `--color-accent-tint` | `oklch(95.5% 0.022 195)` | Selected rows, active programme, guidance callouts |

**Accent discipline.** The teal marks *the* primary action on a screen, focus,
and "you are here" state. It's never a section-heading colour or a decorative
fill. Keep it to 5% or less of any viewport.

**Status colours** (`--color-success`, `--color-warning`, `--color-danger`, each
with a `-tint`) carry meaning only: met/completed, review due/rescue prompts,
destructive/allergies. Every status ink is ≥ 5.1:1 on its tint. Never use colour
alone. Pair it with an icon or a word ("Met", "Never", "Deleted").

**Roles:** Admin = ink badge, Editor = accent tint, Read-Only = neutral.

## Typography

- **Geist** (400–700) for everything, loaded once in `index.html`.
- **Geist Mono** for scenario codes, timers, vitals, emails and section numbers.
- Tabular numerals on timers, vitals, counts, stats and table cells.
- Headings are roman, 600–700, tracking −0.012 to −0.025em. No italic headings.
- Sentence case for every title, label and button ("New scenario", not "New Scenario").
- Scale: `--text-2xs` 11 · `xs` 12 · `sm` 13 · `base` 15 · `md` 17 · `lg` 20 · `xl` 24 · `2xl` 30 (px).

## Space, radius, elevation

- 4-pt scale: `--space-3xs` 4 · `2xs` 8 · `xs` 12 · `sm` 16 · `md` 24 · `lg` 32 · `xl` 48.
- Radius: 4 (badges, codes) · 6 (buttons, inputs, inset blocks) · 10 (panels, modals).
- Depth comes from 1px borders. Shadows only on floating layers: menus
  (`--shadow-pop`) and modals (`--shadow-modal`).
- Don't nest a bordered card in a bordered card. Inside a panel, use
  `.card-inset` (a tinted fill, no border).

## Components

| Component | Rule |
| --- | --- |
| `.btn-primary` | Solid teal, one per view region. Label names the outcome ("Save scenario", "Run"). |
| `.btn-secondary` | Surface fill + `--color-rule-strong` border. Everything that isn't the primary action. |
| `.btn-ghost` | Back links and low-emphasis actions. |
| `.btn-danger` | Outlined red, filling red on hover. `.btn-danger-solid` only inside a confirm dialog. |
| Sizes | 36px default · `.btn-sm` 30px · `.btn-lg` 44px. Labels never wrap. |
| `.icon-btn` | Icon-only, **always** with `aria-label`. |
| `.panel` | The only bordered surface. |
| Card links | Programme and scenario cards are whole-card targets: the title is a `.card-link` button stretched over the card. The focus ring is drawn on the card. Tools inside a card (edit, delete) sit above the stretched link. |
| `.badge` | 22px, 4px radius, tinted. Not pills. |
| Forms | 38px controls, label above, help text below (`.form-help`). Focus = teal border + 1px teal ring. |
| Modal | `components.modalHeader(title)` + `components.showModal(focusId)`. Escape and backdrop close it unless locked (forced password change). |
| Toasts | Ink background, status-coloured icon. Errors are red. Bottom-right; full-width on mobile. |
| Navigation | Flush top bar: wordmark · text tabs with a 2px teal underline for the active tab · user menu (change password, sign out). |

## Motion

- Easings: `--ease-out` `cubic-bezier(0.16, 1, 0.3, 1)` (enter), `--ease-in` (exit), `--ease-in-out`.
- Durations: 120 / 180 / 240ms. Animate opacity and transform only.
- No hover lift, scale, glow or bounce. Focus rings appear instantly.
- `prefers-reduced-motion: reduce` collapses all motion.

## Microinteractions

- **Silent success** for actions whose effect is visible: the change on screen is
  the confirmation, so don't add a toast.
- Toasts are for failures and for results the user can't see (exports, imports, copied passwords).
- Destructive actions confirm through `app.confirm({ danger: true })`.

## Accessibility floor

- WCAG 2.1 AA contrast on every text/background pair (verified values above).
- Visible `:focus-visible` ring on everything interactive. Use `<button>` for
  anything clickable, never a clickable `<div>` or `<li>`.
- Icon-only buttons carry `aria-label`. Decorative icons carry `aria-hidden="true"`.
- `[hidden]` always wins over component `display` rules.
- Layout holds at 320 / 375 / 414 / 768px with no horizontal page scroll. Wide
  tables scroll inside `.table-wrap` / `.table-scroll`.
