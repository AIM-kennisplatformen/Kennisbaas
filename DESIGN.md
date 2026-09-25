---
name: Kennisbaas
description: A wiki and a knowledge graph in one tool — warm paper surfaces, ink-dark type, furniture that stays out of the content's way.
colors:
  warm-paper-50: "#fbf8f3"
  warm-paper-100: "#f7f3ed"
  warm-paper-200: "#f3efe8"
  warm-paper-300: "#efe9df"
  warm-paper-rule: "#e6dfd3"
  warm-paper-edge: "#ddd5c8"
  field-edge: "#d4cdc2"
  field-edge-focus: "#b8ad9e"
  stone-ink-800: "oklch(26.8% 0.007 34.298)"
  stone-ink-700: "oklch(37.4% 0.01 67.558)"
  stone-ink-600: "oklch(44.4% 0.011 73.639)"
  stone-ink-500: "oklch(55.3% 0.013 58.071)"
  stone-ink-400: "oklch(70.9% 0.01 56.259)"
  stone-ink-300: "oklch(86.9% 0.005 56.366)"
  stone-ink-200: "oklch(92.3% 0.003 48.717)"
  stone-ink-50: "oklch(98.5% 0.001 106.423)"
  action-ink: "oklch(21.6% 0.006 56.043)"
  action-ink-foreground: "oklch(98.5% 0.001 106.423)"
  danger: "oklch(0.577 0.245 27.325)"
  state-error-text: "oklch(51.4% 0.222 16.935)"
  state-error-surface: "oklch(96.9% 0.015 12.422)"
  state-error-edge: "oklch(89.2% 0.058 10.001)"
  state-affirm-text: "oklch(50.8% 0.118 165.612)"
  state-affirm-surface: "oklch(97.9% 0.021 166.113)"
  state-affirm-edge: "oklch(90.5% 0.093 164.15)"
  state-affirm-pill: "oklch(95% 0.052 163.051)"
  state-pending-text: "oklch(55.5% 0.163 48.998)"
  state-pending-surface: "oklch(98.7% 0.022 95.277)"
  state-pending-edge: "oklch(92.4% 0.12 95.746)"
  state-pending-pill: "oklch(96.2% 0.059 95.617)"
typography:
  display:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "normal"
  headline:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: "1.75rem"
  title:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  body:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  label:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: "1.25rem"
  micro:
    fontFamily: "Overpass, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1rem"
  content:
    fontFamily: "Source Serif 4, ui-serif, Georgia, Cambria, Times New Roman, Times, serif"
    fontSize: "1rem"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  card: "16px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
  3xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-ink}"
    textColor: "{colors.action-ink-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.action-ink}"
    textColor: "{colors.action-ink-foreground}"
  button-outline:
    backgroundColor: "#ffffff"
    textColor: "{colors.stone-ink-800}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-destructive:
    backgroundColor: "{colors.danger}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-ghost-icon:
    backgroundColor: "transparent"
    textColor: "{colors.stone-ink-600}"
    rounded: "{rounded.md}"
    size: "36px"
  input-field:
    backgroundColor: "rgba(247, 243, 237, 0.88)"
    textColor: "{colors.stone-ink-800}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  card-paper:
    backgroundColor: "{colors.warm-paper-100}"
    textColor: "{colors.stone-ink-800}"
    rounded: "{rounded.xl}"
    padding: "20px"
  card-auth:
    backgroundColor: "{colors.warm-paper-100}"
    textColor: "{colors.stone-ink-800}"
    rounded: "{rounded.card}"
    padding: "32px"
    width: "448px"
  list-row:
    backgroundColor: "transparent"
    textColor: "{colors.stone-ink-800}"
    typography: "{typography.body}"
    padding: "12px 16px"
  list-row-hover:
    backgroundColor: "{colors.warm-paper-300}"
  list-row-selected:
    backgroundColor: "{colors.warm-paper-rule}"
    textColor: "{colors.stone-ink-800}"
  tab-pill:
    backgroundColor: "transparent"
    textColor: "{colors.stone-ink-600}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  tab-pill-active:
    backgroundColor: "{colors.stone-ink-800}"
    textColor: "{colors.stone-ink-50}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  pill-affirm:
    backgroundColor: "{colors.state-affirm-pill}"
    textColor: "{colors.state-affirm-text}"
    typography: "{typography.micro}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  pill-neutral:
    backgroundColor: "{colors.stone-ink-200}"
    textColor: "{colors.stone-ink-600}"
    typography: "{typography.micro}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  pill-pending:
    backgroundColor: "{colors.state-pending-pill}"
    textColor: "{colors.state-pending-text}"
    typography: "{typography.micro}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
  alert-error:
    backgroundColor: "{colors.state-error-surface}"
    textColor: "{colors.state-error-text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
  alert-affirm:
    backgroundColor: "{colors.state-affirm-surface}"
    textColor: "{colors.state-affirm-text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
  alert-pending:
    backgroundColor: "{colors.state-pending-surface}"
    textColor: "{colors.state-pending-text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 12px"
---

# Design System: Kennisbaas

## Overview

**Creative North Star: "The Reading Room"**

Kennisbaas looks like a well-kept reading room: paper-toned surfaces, ink-dark
type, rules instead of boxes, and furniture that never competes with what is on
the table. Every account and workspace surface is built from four steps of warm
paper and one ramp of stone ink. There is no gradient, no glass, no glow, no
icon-led decoration, and no illustration. Emphasis is produced by weight and
tone, never by colour — colour is spent only where something is true, wrong, or
waiting.

The density is deliberately calm rather than compressed. A 448px auth card with
32px of internal padding, a 16px form rhythm, and 12×16px table cells give the
surfaces air, which is what makes the near-absence of ornament read as
composure instead of emptiness. This is a tool people keep open for months, so
it is built to be unremarkable on the hundredth visit: state changes are the
lightest mark that still reads, and a row that is merely doing its job holds
still.

The system used to carry a **palette collision**. The warm paper world was
what every account and workspace screen rendered, but only as hardcoded values,
while the oklch token set in `my-react-flow-app/src/index.css` (`:root`) was
left as the stock shadcn *cool slate* preset. The result was a blue-black
`--primary` button on warm parchment and dialogs on pure white. It is now
resolved by scope, not globally. The `.kb-paper` class in `index.css`
redefines the shadcn tokens to this palette, and every account and workspace
surface sits under it. `:root` stays cool slate on purpose, because the fixed
graph canvas and wiki panel read the same tokens. The frontmatter above is
normative: **warm paper is the system on these surfaces; cool slate belongs to
the editor.**

**Key Characteristics:**

- Four steps of warm paper (`#fbf8f3` → `#efe9df`) carry every surface relationship.
- Stone ink, not black, for all text; five steps from heading to placeholder.
- Rules, not shadows, separate content. Shadow means "floating above the page".
- Small radii (6–12px) on furniture, 16px on the one card that greets you.
- No icons on status. Colour plus a 1px edge is the entire signal.
- Uppercase is reserved for micro-labels, and used sparingly.
- One primary action per view, and it is the only saturated dark element.

## Colors

A four-step warm paper ramp for surfaces, a stone ink ramp for type and rules,
one near-black for action, and three semantic pairs that are the only chromatic
colour in the system.

### Primary

- **Action Ink** (`{colors.action-ink}`): the sole primary action per view —
  Sign in, Send reset link, New team, Add user, Create. Also the active
  knowledgebase rows in the entry chooser. Served as `--primary` inside
  `.kb-paper` (stone-900); see the Warm Migration Rule.
- **Action Ink Foreground** (`{colors.action-ink-foreground}`): type on Action Ink.

### Secondary

- **Stone Ink 800** (`{colors.stone-ink-800}`): headings, selected row labels,
  and the active tab pill's background. The darkest *neutral* in the system,
  and the reason a selected tab reads as ink-on-paper rather than as brand colour.

### Neutral

Surfaces, lightest to most recessed:

- **Warm Paper 50** (`{colors.warm-paper-50}`): nested rows inside a card —
  member rows, invitation rows. One step lighter than the card it sits on.
- **Warm Paper 100** (`{colors.warm-paper-100}`): every card and panel surface,
  and the auth card.
- **Warm Paper 200** (`{colors.warm-paper-200}`): the page and drawer ground.
  Every surface sits on this.
- **Warm Paper 300** (`{colors.warm-paper-300}`): row hover *and* row selected.

Edges and rules:

- **Warm Paper Edge** (`{colors.warm-paper-edge}`): 1px card borders and card
  header rules.
- **Warm Paper Rule** (`{colors.warm-paper-rule}`): 1px dividers between rows
  inside a card. Lighter than the card's own border, so a list reads as one
  object.
- **Stone Ink 300** (`{colors.stone-ink-300}`): chrome borders — the drawer's
  left edge, its header and tab-strip rules, and the Account panel's section
  dividers. The one place a token-adjacent neutral is correct rather than drift:
  chrome is deliberately cooler than paper.

Type, darkest to lightest:

- **Stone Ink 800**: headings and primary row text.
- **Stone Ink 700** (`{colors.stone-ink-700}`): body copy inside cards and pills.
- **Stone Ink 600** (`{colors.stone-ink-600}`): field labels, resting tab labels,
  subtitles, secondary text links, table column headers, micro-labels, email
  sublines, and empty and loading text. The lightest tone that is AA on every
  paper step (6.3:1 on Warm Paper 300, 7.2:1 on Warm Paper 50).
- **Stone Ink 500** (`{colors.stone-ink-500}`): decorative only: placeholder
  text and hover-state hints. It reaches 4.18–4.52:1 on the paper steps, so
  it never carries information a reader must be able to read.
- **Stone Ink 400** (`{colors.stone-ink-400}`): icons that a label also
  names, such as a chip's remove glyph at rest. At about 2.3:1 it is never
  text.
- **Stone Ink 200** (`{colors.stone-ink-200}`): neutral pill backgrounds and tab hover.
- **Stone Ink 50** (`{colors.stone-ink-50}`): type on the active tab pill.

Field edges:

- **Field Edge** (`{colors.field-edge}`) / **Field Edge Focus**
  (`{colors.field-edge-focus}`): input borders at rest (`--input` inside
  `.kb-paper`). On focus a field takes the same 3px ring as every other
  control (see Buttons → Focus). Warmer than the paper edge because a field is
  a hole in the paper, not an object on it.

### Tertiary

The three semantic pairs. Each has a text tone, a surface, an edge, and (for
affirm/pending) a pill tint. They are the only chroma in the system.

- **Error** (`{colors.state-error-text}` on `{colors.state-error-surface}`,
  edge `{colors.state-error-edge}`): every failure band, carrying `role="alert"`.
- **Affirm** (`{colors.state-affirm-text}` on `{colors.state-affirm-surface}`,
  edge `{colors.state-affirm-edge}`, pill `{colors.state-affirm-pill}`): success
  confirmations with `role="status"`, and the Admin / Owner pills.
- **Pending** (`{colors.state-pending-text}` on `{colors.state-pending-surface}`,
  edge `{colors.state-pending-edge}`, pill `{colors.state-pending-pill}`):
  invitations awaiting response, and expired or invalid links.
- **Danger** (`{colors.danger}`): destructive buttons only — Delete, Remove,
  Revoke. Never a text colour, never a border.

### Named Rules

**The Warm Migration Rule.** Warm paper is the system, and it arrives through
tokens in one named scope. Every account and workspace surface is a
descendant of `.kb-paper` (`my-react-flow-app/src/index.css`): the
management drawer's `DialogContent`, the auth shells (`LoginScreen`,
`ForgotPasswordScreen`, `SetPasswordScreen`, `AcceptInvitationScreen`, the
decline screen in `App.jsx`), and **every** `DialogContent` or popover opened
from them. Radix portals mount under `<body>`, outside the drawer, so a
dialog has to carry the class itself. Inside the scope, `bg-background`,
`bg-card`, `border-input`, `ring-ring` and the rest resolve to the ramps above,
so the shared `ui/` primitives render warm without being edited. **Never edit
`:root` to achieve this.** `ui/button`, `ui/input` and `ui/dialog` are shared
with the fixed graph and wiki surfaces (`FloatingButtonBar`,
`DeleteConfirmationDialog`, `GraphContextMenu`, `CustomNode`), and a global
token change would restyle them. A new surface in scope joins the class; a
new warm value goes into the scope as a token, not into a component as hex.

**The Two-Tone Signal Rule.** A state is signalled by a text tone plus a 1px
edge on a tinted surface — never by an icon, never by a shadow, never by motion.
If you reach for an icon to say "error", the band is already doing the work.

**The Spent Colour Rule.** Chroma appears only on the three semantic pairs, the
destructive button, and the single primary action. On a correctly built screen,
everything else is paper and ink. One saturated dark element per view; if a
second appears, one of them is not the primary action.

**The Hover-Is-Not-Selected Rule.** Row hover fills Warm Paper 300; a
selected row steps one tone deeper to Warm Paper Rule (`#e6dfd3`) and takes a
600-weight Stone Ink 800 label and `aria-current`. The tonal step alone is
only 1.2:1, so selection is never signalled by fill without the weight and
the ARIA state.

## Typography

**Display / Body Font:** Overpass (self-hosted variable, weights 100–900, with
`ui-sans-serif, system-ui, sans-serif` fallbacks)
**Content Font:** Source Serif 4 (self-hosted variable, weights 200–900) — for
user-authored wiki content, not for interface chrome
**Label/Mono Font:** `--font-handwritten` maps to `'Courier New', 'Courier', monospace`

Both families are declared in `index.css:7-37` with `font-display: swap` and are
**binding** per PRODUCT.md — the pairing is not a design decision that is open.

**Character:** Overpass is a low-contrast grotesque with slightly squared
terminals: businesslike, legible at 12px, and quiet at 600 weight, which is why
the whole interface can do its hierarchy with two weights and no scale drama.
Source Serif 4 is the deliberate counter-voice — interface is sans, knowledge is
serif, so the reader always knows whether they are looking at the tool or at the
content.

### Hierarchy

- **Display** (600, 1.5rem/2rem): screen and auth-card titles — "Sign in",
  "Teams", "User administration". One per view.
- **Headline** (600, 1.125rem/1.75rem): the drawer's own title and dialog titles.
- **Title** (600, 1rem/1.5rem): section headings inside a panel — "Profile",
  "Teams", "Change password".
- **Body** (400, 0.875rem/1.25rem): all row text, table cells, dialog copy, and
  input values. The workhorse size; the interface is a 14px interface.
- **Label** (500, 0.875rem/1.25rem, sentence case): field labels and tab labels.
  Sentence case, never uppercase, never colon-terminated.
- **Micro** (400, 0.75rem/1rem): pills, chips, schema names beside a
  knowledgebase, and helper-weight metadata.

### Named Rules

**The Two Weight Rule.** 600 for anything structural, 400 for anything read,
500 only for labels that name a control. A third decorative weight, or a 700+
heading, is out of system.

**The Sentence Case Rule.** All labels, buttons, headings, and pills are
sentence case. Uppercase is reserved for micro-labels at 10–12px with generous
tracking (0.12–0.14em), and appears at most once per panel.

**The Serif Is Content Rule.** Source Serif 4 never appears in interface chrome —
no serif headings, no serif buttons, no serif empty states. If a surface renders
a serif, that surface is showing the user's own writing.

## Layout

Desktop-first: the PRD targets ≥1400×900, mouse and keyboard, and graph editing
is never expected on mobile.

**The auth surfaces** are a single centred card on a full-viewport paper ground:
`min-height: 100vh`, flex-centred both axes, 24px viewport gutter, card capped
at 448px with 32px internal padding. One column, no chrome, no navigation.

**The workspace surfaces** live in a right-edge drawer over the application,
full height (`100dvh`), sliding in from the right. Three width tiers, chosen per
panel: 640px (Account), 832px (Knowledge bases, Users), 1088px (Teams). Width
animates at 300ms `ease-out` and respects `prefers-reduced-motion`. Inside, the
drawer is three vertical zones — a 64px header, a tab strip, then the only
scrolling region.

**Content rhythm** inside a panel: 24px padding, 24px between sections. Cards
use 20px padding; rows use 12×16px cells; forms use a 16px row rhythm with 8px
between a label and its field. The spacing scale is a 4px grid, and the values
actually in use are 4, 8, 12, 16, 20, 24, 32.

**Master/detail** is the Teams pattern: a `16rem` list column beside a `1fr`
detail column, collapsing to stacked at the `md` breakpoint. It is the only
two-column layout in the system.

**Responsive behaviour** below `sm`: the drawer takes full viewport width, and
dialog footers reverse to a vertical stack (primary ends up on top — an
inherited shadcn behaviour worth verifying rather than assuming).

### Named Rules

**The One Scroll Region Rule.** A panel has exactly one scrolling area, and it
is the content zone. Headers and tab strips never scroll away, and nested
scrollers inside a card are a smell.

**The Content Ceiling Rule.** Content inside a drawer gets an explicit max-width
so a 1088px tier does not produce 1088px-wide table rows. Today this is
inconsistent (768px, 1024px, and unset across the three panels) — pick one per
tier and apply it.

## Elevation & Depth

**Surfaces are flat. Shadow means "floating above the page".**

Depth within a panel is tonal, not cast: the paper ramp does the work, so a
nested row (`warm-paper-50`) on a card (`warm-paper-100`) on the ground
(`warm-paper-200`) is legible with nothing but a 1px rule between the steps.
Cards carry a 1px `warm-paper-edge` border and no shadow at all.

Shadow is reserved for the three things that genuinely overlay the page: the
auth card, the drawer, and dialogs/popovers. That is the entire vocabulary.

### Shadow Vocabulary

- **Page card** (`box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`):
  the centred auth card. Lifts a single object off a flat ground.
- **Drawer** (`box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25)`): the right-edge
  workspace drawer. The deepest shadow in the system, because it overlays a live
  application.
- **Dialog** (`box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`):
  centred modals, including dialogs opened from within the drawer.
- **Popover** (`box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)`):
  transient menus and choosers.
- **Field** (`box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05)`): the one exception —
  a hairline shadow on inputs and outline buttons that reads as a pressed edge,
  not as elevation.

Overlay behind any floating layer is `rgb(0 0 0 / 0.5)`.

### Named Rules

**The Flat Card Rule.** If it is part of the page, it is flat and bounded by a
1px rule. If it floats over the page, it casts one of the four shadows above.
There is no third category, and a card never gets a hover shadow.

## Shapes

Rectangles with small, consistent radii. No circles except pills and avatars,
no cut corners, no asymmetric rounding, no clipping.

The radius scale derives from `--radius: 0.625rem` (10px) in `index.css:100`:
6px (`sm`), 8px (`md`), 10px (`lg`), 14px (`xl` token). In practice the surfaces
use four values:

- **6px** — status bands, nested rows, small internal blocks.
- **8px** — every control: buttons, inputs, tab pills. The most-used radius.
- **12px** — cards and lists inside a panel.
- **16px** — the auth card only. Its larger radius is what makes a single
  centred card feel like an object rather than a panel.
- **Full round** — pills and chips, always with 2px vertical padding.

Borders are always exactly 1px. The only dashed border in the system is the
empty-state panel; the only 2px stroke is a focus ring. Lists clip their rows to
the parent radius (`overflow: hidden`) so a hovered first or last row does not
square off the corner.

### Named Rules

**The 1px Rule.** Every border in the system is 1px. Weight is expressed by
tone — `warm-paper-rule` for a divider, `warm-paper-edge` for an object
boundary, `stone-ink-300` for chrome — never by thickness.

**The Radius Ladder Rule.** Controls 8px, containers 12px, the greeting card
16px, bands 6px. A control never shares a container's radius; that mismatch is
what keeps a button legible as a button inside a card.

## Components

Character across the board: **refined and restrained.** Small radii, quiet
borders, no gloss, and state changes that are the lightest mark that still
reads. Nothing in this system needs to look clickable at a glance — the layout
already says where the controls are.

### Buttons

- **Shape:** 8px radius (`{rounded.md}`), 14px/500 label, sentence case,
  `gap: 8px` to any icon, 150ms `cubic-bezier(0.4, 0, 0.2, 1)` transition.
- **Primary:** Action Ink on Action Ink Foreground, 36px tall, `8px 16px`
  padding. One per view. Hover darkens to 90% opacity of the same ink.
- **Outline:** white surface, 1px border, hairline field shadow, 32px tall,
  `0 12px` padding. The default for row actions and secondary exits.
- **Destructive:** Danger surface, white type, same 32px geometry as outline.
  Always last in an action cluster.
- **Ghost icon:** transparent, 36px square hit target, used for the drawer close.
- **Focus:** 3px ring of `--ring` at 50% opacity plus a border shift. Inside
  `.kb-paper`, `--ring` is stone-900, so the ring measures ≥3.1:1 on every
  paper step, including a selected row. Destructive buttons get the same ring
  (the primitive's `destructive/20` ring is overridden in the scope, because
  it is invisible on paper). A control inside a clipped list uses an *inset*
  ring. Never removed, never replaced with an outline-none.
- **Disabled:** 50% opacity and `pointer-events: none`. Disabled is *not* a
  substitute for telling the user why. A form's submit button is never
  disabled for incomplete input: it stays in the tab order, and using it early
  sets `aria-invalid` on the field plus a one-line reason linked with
  `aria-describedby` ("Enter an email address to invite."). While a request
  runs, the button is `aria-disabled` (same look, still focusable) so focus is
  never dropped to the page.

### Chips / Pills

- **Style:** fully round, `2px 8px` padding, 12px/400 type, no border.
- **Affirm** (Admin, Owner): affirm pill tint with affirm text.
- **Neutral** (Member): Stone Ink 200 with Stone Ink 600.
- **Pending** (invitation awaiting response): pending pill tint with pending text.
- Pills state a fact; they are never interactive. A clickable tag is a button
  with a pill radius, and must show a hover state.

### Cards / Containers

- **Corner style:** 12px in a panel; 16px for the auth card.
- **Background:** Warm Paper 100 on the Warm Paper 200 ground.
- **Shadow strategy:** none in-page. See Elevation & Depth.
- **Border:** 1px Warm Paper Edge.
- **Internal padding:** 20px for a panel card, 32px for the auth card. A card
  containing only a list uses zero padding and lets rows own their 12×16px cells.

### Lists / Rows

- 12×16px cells, 1px Warm Paper Rule divider, no divider after the last row.
- Hover fills Warm Paper 300; selection steps to Warm Paper Rule with a
  600-weight Stone Ink 800 label and `aria-current`. Row actions are a
  right-aligned cluster of 32px buttons with 8px gaps, outline before
  destructive, each with an accessible name that includes the row's subject
  (`Remove: Bob de Vries`), so a list of identical buttons stays
  distinguishable to a screen reader.
- A row that also holds action buttons is never itself clickable. Its
  selection lives in one real control inside it: the Users table's email is a
  `Select user: <email>` button carrying `aria-current`. Otherwise a click on
  Delete bubbles up and also selects the row, which the old `<tr onClick>` and
  `<li onClick>` rows did.
- A list the user moves through to pick one item (the Teams master list) is a
  single tab stop on the open item. Arrow keys move and select, and Home/End
  jump to the ends, the same model as the drawer's tab strip. Detail loaded for
  a selection is stored with the id it was fetched for, so arrowing faster
  than the network never shows one team's members under another's heading.
- Every inline form (rename, add member, invite, create, subset value, change
  password) is a real `<form noValidate>`, so Enter submits it and the app,
  not the browser, explains what is missing.

### Inputs / Fields

- **Style:** 36px tall, 8px radius, `4px 12px` padding, 14px value type, 1px
  Field Edge, `rgba(247, 243, 237, 0.88)` warm translucent fill — the same
  surface the wiki editor uses for content fields, which is what ties the
  account screens to the editor.
- **Label:** above the field, 8px gap, 14px/500 Stone Ink 600, sentence case.
- **Focus:** border shifts to Field Edge Focus plus a 3px
  `rgba(107, 94, 84, 0.18)` ring; `transition: color, box-shadow` at 150ms.
- **Error:** the field itself carries `aria-invalid` (border and ring shift to
  Danger), *and* the failure is stated in a band. Today only the band exists —
  no callsite sets `aria-invalid`, which is a gap, not a style.
- **Disabled:** 50% opacity, `cursor: not-allowed`.

### Status Bands

The house component, and the most-repeated pattern in the system: 6px radius,
1px border, `8px 12px` padding, 14px type, no icon. Three tints — error,
affirm, pending — with `role="alert"` on failure and `role="status"` on success.
Always full-width at the top of the form or panel it belongs to.

### Navigation

- **Tab strip** (inside the drawer): pill tabs, 8px radius, `8px 12px` padding,
  14px/500. Resting is Stone Ink 600 on transparent; hover fills Stone Ink 200;
  active is a Stone Ink 800 pill with Stone Ink 50 type. Focus is a 2px Stone
  Ink 500 ring with a 1px offset. Roving tabindex with Arrow/Home/End keys.
- **Root chrome** (entry screen): a top-right cluster of small outline buttons —
  Teams, Knowledge bases, Admin, Sign out — with the two middle items
  admin-gated.
- There is no global nav bar, no sidebar, and no breadcrumb. The drawer *is* the
  navigation for workspace management.

### The Management Drawer (signature component)

The defining component of the workspace surfaces, and worth preserving as a
pattern rather than a class string. A Radix Dialog re-aimed at the right edge:
full height, single `border-l` in Stone Ink 300, Warm Paper 200 ground, deepest
shadow in the system, sliding in from the right at 300ms `ease-out`. Three
zones — a 64px header carrying the panel title and an in-flow ghost close
button, a bordered tab strip, and one scrolling content region. Its exit is
double-gated: CSS animation plus a matching 300ms JS timer so React unmounts
only after the slide completes, and focus returns deliberately to the element
that opened it.

One flaw to fix rather than reproduce: it currently slides *and* fades *and*
zooms 95→100 simultaneously (the inherited shadcn `zoom`/`fade` classes were
never removed). The drawer owns the panel title (`h2`), so a panel never
renders its own title heading. Panel section headings start at `h3`.

## Do's and Don'ts

### Do:

- **Do** take every surface, border, and neutral from the warm paper and stone
  ink ramps in the frontmatter.
- **Do** keep one primary action per view, and make it the only saturated dark
  element on the screen.
- **Do** state status in a band: 6px radius, 1px edge, tinted surface, 14px
  text, `role="alert"` or `role="status"`, no icon.
- **Do** pair a label-swap with a spinner for every async action —
  "Signing in…", "Creating…", "Deleting…" beside a spinning indicator — and
  disable the control while it runs. No spinner primitive exists yet; building
  one is in scope for the next component pass.
- **Do** give every interactive element a visible focus state: 3px ring on
  controls, 2px ring with offset on tabs. PRODUCT.md makes keyboard operability
  and visible focus a hard floor.
- **Do** keep type to two weights (600 structural, 400 read) plus 500 for
  control labels.
- **Do** separate a divider (`warm-paper-rule`), an object boundary
  (`warm-paper-edge`), and chrome (`stone-ink-300`) by tone at a constant 1px.
- **Do** use sentence case everywhere, reserving uppercase for a 10–12px
  tracked micro-label at most once per panel.
- **Do** clip list rows to the container radius so hover never squares a corner.
- **Do** preserve the `data-testid` contracts on these screens, and the
  `aria-label` strings plus `role="status"` in the Account panel — the E2E suite
  addresses those fields by label, so they are as load-bearing as a testid.

### Don't:

- **Don't** reach for cool slate. Outside `.kb-paper`, `--background`,
  `--card`, `--border`, `--muted`, `--secondary`, and `--accent` are the
  editor's palette; a surface in scope that renders them has left the scope.
  Fix the scope, not the component.
- **Don't** edit `:root` tokens to restyle these surfaces. They are shared
  with the fixed graph and wiki surfaces.
- **Don't** put a shadow on an in-page card, or a hover shadow on anything.
  Shadow means floating.
- **Don't** add an icon to a status band, or use an icon as the only carrier of
  meaning anywhere.
- **Don't** signal selection with a background alone — hover and selected
  currently share `warm-paper-300`, so selection needs weight or an ink-dark
  label too.
- **Don't** introduce a new grey. There are already four strays in the codebase
  (`#6b7280`, `#dc2626`, `#d1d5db`, `#f1f5f9`) that belong to no ramp; the
  correct move is to delete them, not to add a fifth.
- **Don't** write inline `style={{}}` on these surfaces. The entry chooser and
  the knowledgebases panel are the two screens still doing it, and they are the
  two that look least like the system.
- **Don't** let a disabled control be the only explanation. The 8-character
  password rule, required fields, and "waiting for the invitation preview" are
  all currently invisible until failure.
- **Don't** use Source Serif 4 in interface chrome — it belongs to the user's
  content.
- **Don't** render a serif, a gradient, an emoji, or a glass effect on these
  screens. The collaboration startup screen currently ships a cool-slate
  gradient with emoji and is the clearest anti-reference in the codebase.
- **Don't** duplicate a shell by copy-paste. Five auth screens share one
  character-for-character card string and have already begun to drift.
- **Don't** rely on `dark:` variants. No `.dark` class is ever applied, so every
  dark variant baked into the primitives is dead code.
