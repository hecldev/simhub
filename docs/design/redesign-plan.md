# SimHub redesign plan

Brings the whole app in line with the new home page design
(`docs/design/simhub-home-reference.html`, screenshot
`docs/design/simhub-home-reference.png`).

Work one phase at a time on the `redesign` branch. Each phase ends with the
tests passing, fresh screenshots and a review before it's committed.

## The design in a sentence

Calm, light and precise, with one moment of drama: a deep teal-ink panel on
the monitor grid with an ECG trace, used **only on the home hero and the
sign-in page**. Every other screen stays light and gets the new top bar,
cards, pills, numbers and shadows.

## Rules for every phase

- Read `design.md` before changing any UI, and keep it the source of truth.
  If a phase changes a rule, update `design.md` in the same phase.
- Use tokens from `public/css/tokens.css` by name. Never put raw colour
  values in `style.css` or the JS.
- The reference HTML is a mockup with inline styles and example data. Copy
  its values (colours, sizes, radii, shadows, spacing), never its markup.
- Keep everything that already works: keyboard support, `aria-*`, focus
  rings, hash routes, the `/` search shortcut, breakpoints, print and PDF
  export. Text contrast stays at 4.5:1 or better, including on the dark
  panel.
- Keep Geist and Geist Mono (already bundled in `public/vendor/geist`). Don't
  load fonts from Google.
- After each phase: run `npm run test:unit`, `npm run test:ux` and the UI
  tests that touch the screens changed, then `npm run screenshots`. Show me
  the screenshots and a short list of what changed. Don't commit until I say
  so.

## The visual language

| Element | New treatment |
| --- | --- |
| Page canvas | `oklch(97.6% 0.004 230)`, a touch cooler than now |
| Cards (`.panel`, tiles, programme cards) | White, radius 22 to 24px, a 1px hairline ring plus a soft drop: `0 0 0 1px <rule>, 0 10px 24px -14px <ink at 25%>` |
| Dark panel (home hero, sign-in only) | `oklch(22% 0.03 220)` with a 28px grid of white lines at 4.5% opacity, one soft teal radial glow in a corner, ECG trace in `oklch(78% 0.13 182)`, radius 32px |
| Glass on dark | White at 6 to 7% fill, white at 12% border, `backdrop-filter: blur(14px)` |
| Top bar (`.app-header`) | Floating, frosted pill inset 16px from the edges; nav as a segmented control (selected item white with hairline ring); one dark ink "New scenario" button; avatar with a ring |
| Buttons | Pills as now. Primary stays teal. Add `.btn-ink` (dark ink) for the one global action in the top bar |
| Status | Pills with a 6px dot and a word: Ready, Due soon, Review overdue, Draft. Never colour alone |
| Numbers | Figures and stats in Geist Mono, 600 weight, tight tracking (-0.04em), unit smaller and muted |
| Headings | Section titles 26px, 700, -0.03em, with a one-line description under them |
| Programme covers | 112px cover in the category tint with a dotted pattern (radial dots, 14px); white monogram tile overlapping the card body by 34px; category pill top right; segmented readiness bar (ready, due, overdue, draft) |
| Icon squares | 44px, radius 14px, category or status tint with a matching stroke icon |

## Phase 0: set up

```
Create a branch called redesign. Copy docs/design/simhub-home-reference.html,
simhub-home-reference.png and redesign-plan.md into docs/design/ if they
aren't there. Run the full test suite and npm run screenshots so we have a
baseline. Report anything already failing. Change no code.
```

## Phase 1: design system (design.md and tokens)

```
Read docs/design/redesign-plan.md and do Phase 1 only.
Update design.md to describe the new visual language in the plan: the
cooler canvas, the new card shadow and radii, the dark panel (home hero and
sign-in only, replacing "light only"), glass on dark, the floating top bar,
.btn-ink, status pills with dots, mono figures, programme covers and icon
squares. Remove the home hero picture and "Explore SimHub" from the spec.
Then add or change the matching tokens in public/css/tokens.css (for
example --color-canvas, --color-night, --color-night-grid,
--color-on-night, --color-on-night-2, --color-trace, --glass-fill,
--glass-rule, an updated --shadow-card, --radius-hero). Check every text
and background pair you add for 4.5:1 contrast and record it in design.md.
Don't touch style.css or the JS yet.
```

## Phase 2: shared components

```
Read docs/design/redesign-plan.md and do Phase 2 only.
Restyle the shared pieces in public/css/style.css so every page picks them
up: .app-header (floating frosted pill), .nav-links and .nav-button (a
segmented control; Home, Library, Reviews, Insights, Checklists; Users
moves into the account menu; New scenario becomes a .btn-ink button at the
right), .panel, .btn-*, new .btn-ink, .badge as status pills with a dot,
.view-switch, inputs and selects, menus (--shadow-pop), modals, toasts and
tables. Update index.html and the JS only where the nav structure changes.
Keep the phone layout working; the nav may scroll for now (Phase 9 fixes it).
```

## Phase 3: home

```
Read docs/design/redesign-plan.md and do Phase 3 only.
Rebuild the home view (view-dashboard) to match
docs/design/simhub-home-reference.png using real library data: the dark
hero (greeting, search, New programme, Import from iRIS, more menu), the
"Needs your attention" glass panel (overdue reviews, reviews due within 30
days, drafts awaiting sign-off, scenarios not in a programme; each links to
the filtered view; hide rows that are zero and show a calm "All clear"
state when everything is), the ECG trace, the four mono figures, the
"Jump back in" tiles and the programme covers. Remove the hero picture and
Explore SimHub. Keep search results, the category tabs, Drafts and the All
scenarios library bar working.
```

## Phase 4: sign-in

```
Read docs/design/redesign-plan.md and do Phase 4 only.
Put the sign-in statement side (.login-hero, .rhythm-strip) on the dark
panel: the grid, the teal glow and the existing ECG trace and blip in
--color-trace, headline and lede in the on-night colours. The sign-in card
stays white. Keep the stacked layout below 960px and every sign-in, setup,
password change and MFA state.
```

## Phase 5: workbench pages

```
Read docs/design/redesign-plan.md and do Phase 5 only.
Bring the programme page (view-programme), Organiser (view-planner), Users
(view-admin-users), Recycle bin (view-recycle-bin) and Import from iRIS
(view-iris-import) into the new language: section headings with a
description line, the new cards and status pills, mono counts, scenario
cards that match the home tiles, Organiser lanes on the new canvas with the
new card shadow. Hide the "No category" kicker when no categories exist.
No dark panels on these pages.
```

## Phase 6: Reviews and Insights

```
Read docs/design/redesign-plan.md and do Phase 6 only.
Reviews (view-reviews): status figures in mono with dot pills, the table in
the new card style, row status as pills with words. Insights
(view-insights): stats strip in mono figures, panels in the new card style,
chart colours from tokens only. Keep filters, sorting, bulk actions, CSV
export and the narrow-screen layouts.
```

## Phase 7: scenario document

```
Read docs/design/redesign-plan.md and do Phase 7 only.
Restyle the scenario page (view-scenario-detail): the header actions (Edit
scenario as the primary button, Download PDF secondary, Delete moved to the
bottom of the more menu as "Move to recycle bin"), status, version and
review dates on one line under the title with a status pill, and the Brief,
Full document, Files and Manikin tabs in the new card and pill style. The
printed and PDF output must look as good as before: check the print styles
and an exported PDF, and show me both.
```

## Phase 8: scenario editor

```
Read docs/design/redesign-plan.md and do Phase 8 only.
Restyle the editor (view-scenario-form): the step sidebar as a card with an
overall progress bar, steps with coloured number rings and a short "N left"
count, one requirement marker ("needed to mark ready") instead of the
asterisk, the "Needed for use" tag and the key, "Start from" as a single
line of links, and session timing as one total with a buffer field and a
proportional bar. Keep autosave, validation, unsaved-change warnings and
every step's fields.
```

## Phase 9: everything else and phones

```
Read docs/design/redesign-plan.md and do Phase 9 only.
Bring Checklists, Guide, the not-found page and the welcome tour into the
new language. Then the phone layout: below 760px, replace the top nav with
a bottom tab bar (Home, Library, Reviews, Checklists, More) with 44px
targets, and check every page at 390px and 768px wide.
```

## Phase 10: final check

```
Read docs/design/redesign-plan.md and do Phase 10 only.
Search style.css and the JS for raw colour values, leftover old shadows and
radii, and any class no longer used, and tidy them. Run every test script
in package.json and npm run screenshots. Update the README screenshots.
Check contrast on every new colour pair, keyboard-only navigation through
each page and the PDF export. List anything you weren't sure about.
```
