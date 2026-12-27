---
paths:
  - 'web/src/styles.css'
  - 'web/src/index.html'
  - 'web/src/app/theme/**'
  - 'web/src/app/shared/**'
  - 'web/src/app/status-bar/**'
  - 'web/src/app/state/theme-store.ts'
  - 'web/src/app/util/channel-palette.ts'
---

# UI and theme

Read before changing `styles.css` colours, `ThemeStore` and its presets, the panes, sidebar, tabs
or shared controls.

## Colour sets

Styling is Tailwind v4, with the entire theme as CSS variables in `web/src/styles.css` (v4 has no
`tailwind.config.js`). The defaults are dark; a light theme is a preset carrying sets of its own
(below). Two **categorical sets** live there — `--color-seg-*`
for the ARAM bar and `--color-ch-*` for the eight music channels — and neither may be reordered or
re-hued **in that file** without re-validating, since adjacent-pair CVD separation and contrast
against `--color-surface` are the properties measured. The order is the mechanism, not decoration:
it is what the adjacent-pair check runs against.

The ground is part of the validation too:

- **The eight channels** are pastels in FL Studio's manner: the editor's own hues and order at
  FL's brightness and saturation. Validated against Juicy Loops' `--color-surface`, `#31393e`,
  the lightest surface a shipped theme has, they pass contrast (worst 4.69:1) and fail the
  lightness band, the chroma floor and both separation floors, by design. `styles.css` records the
  figures and why each keeps its own lightness offset. A default or a preset with a lighter
  surface re-validates them.
- **The four ARAM segments** are validated against both Juicy Loops' `--color-surface` and its
  `--color-raised`, the lightest chrome a shipped theme draws them on. The top bar's meter sits a
  step darker than `raised`, the inset mixed into it, so `raised` is the harder of the two chrome
  grounds. Every check passes over all pairs but the
  lightness band, which they sit above on purpose; `styles.css` says why, and why the four are
  not at one lightness.

`--color-ch-*` does not clear the adjacent-pair gates either, and no set of eight clears the
all-pairs one, so nothing may leave channel identity to colour alone; `styles.css` says what
carries it instead. The hex dump, each channel's data in its colour, is the one exception, without a
tooltip by the author's choice: the channels lie in order there, and a lit note's tooltip names its own.

**Anything drawn on a channel's colour is in its ink.** That covers a bar's name, glyphs and rings,
a chip's digit and ring, and a mixer plate's digit.

- **Where the ink comes from.** The `channel-<n>` utility sets `--ch` and `--on-ch` on the element,
  through `CHANNEL_SCOPE` in `util/channel-palette.ts`.
- **What it is.** `--on-ch` is derived from the channel's own lightness: a dark shade of it on a
  light channel, a light one on a dark channel. So any colour a porter picks keeps its labels.
- **The opposite.** `--ch` is the opposite of the ink by construction, which is what a glyph on a
  plate of the ink is drawn in.

Those values are **defaults**, and `ThemeStore` lets a porter override any of them — the eight
channels included — from the top bar's picker. That is not a hole in the paragraph above, it is what
the paragraph's last sentence buys: the app never said anything with a channel's colour that it was
not also saying with a number, a tooltip or a strike-through, so a porter putting two channels on
one hue loses a convenience and breaks no claim. What still has to be re-validated is a change to
the defaults themselves, which is the set every porter starts from. A preset in
`theme-presets.ts` is held to the same bar. The six dark ones leave the eight alone; **Praise The
(Happy) Sun**, the light one, carries its own eight and four, since pastels vanish on a light ground. Its
eight are the same hues in the same order, validated in light mode on its darker lane, and each
takes `--on-ch` at 4.5:1 or better; its four are validated on its `raised` and the meter's darker
ground over all pairs. `styles.css` records the figures.

## The theme is one file, and the porter may change it

Every colour the app draws in is a `--color-*` custom property in `src/styles.css`, and every
consumer reaches it through `var()` — the Tailwind utilities, `codemirror/mml-theme.ts`,
`shared/slider/slider-track.ts`, and the roll's SVG through the class-name arrays in
`util/channel-palette.ts`. Nothing anywhere holds a hex literal.

That is what makes the theme changeable at runtime for free. `state/theme-store.ts` puts the
porter's chosen colours on `document.documentElement` as inline custom properties, which outrank the
`:root` rule Tailwind emits, so one write re-tints the whole app including the piano roll. The
picker in the top bar (`theme/theme-picker/`, on the `shared/popover/` the changelog shares) offers
the presets in `theme/theme-presets.ts` and a `shared/color-field/` per token;
`theme/theme-tokens.ts` is the list, and the property name is derived from each token's name rather
than spelled twice. **Slate** is the default and carries no overrides at all — it is the
stylesheet's own values, a dark blue-grey with an orange accent — **Juicy Loops** is FL Studio's
chrome greys sampled from its screen and taken two steps darker, and **Graphite** is the neutral
grey; every other preset names its accent explicitly, so it renders the same whatever the
stylesheet's accent is.

**The piano roll has a ground of its own**: `--color-lane` and `--color-lane-sharp` for a white
and a black key's row, and `--color-lane-rule` for its bar, beat and row lines, which
`roll-lanes` and `roll-grid` draw at strengths rather than in three colours. By default they are
the chrome's own surface, inset and edge, as in every preset but Juicy Loops, whose roll is FL's
blue taken darker with its chrome, so the music reads as a different place from the controls.
The key column has four of its own — `--color-key`, `--color-key-sharp` and a label colour for
each — and the black keys' colour is also the keyboard's body, which shows between the keys.

**A light theme needs nothing but tokens.** Nothing outside the theme assumes the ink is the light
one: the keys have their own tokens, and the controls' material mixes toward `--color-sheen` where
it means lighter. `ThemeStore` sets `color-scheme: light` on `<html>` whenever the surface's
relative luminance is above 0.179 and removes it otherwise, so scrollbars and native lists
follow a porter's own light theme as well as the preset.
`mml-theme.ts` keeps `{ dark: true }`, and `structure` sets from tokens every base rule that flag
picks among what the editor shows: the caret, the gutters, the tooltip, the drawn selection, the
panels and the search matches.

**Juicy Loops' greys are mid-tones**, so the colours the themes share for text — the status
colours and the coloured `--color-syn-*` — sit lighter than a dark theme's would: 6.1:1 or better
on its `--color-surface`, about 4.4:1 on its `--color-raised`, above FL's own toolbar contrast,
and higher on every darker theme. A shared default made more saturated, or a preset's surface made
lighter, re-checks them.

Two families of token are deliberately not shared. The controls have three of their own:
`--color-control`, a blue-grey a step lighter than the chrome (FL's pale display face in Juicy
Loops), for emphasis short of being on — a primary
button's tint, a slider's fill, the open tab's rule; `--color-lit`, FL Studio's amber, which a
toggle that is on glows in; and `--color-led`, FL's lime, for the small
lights — the mixer's channel lights and a kept sample's lock. None of them is `--color-accent`,
which means _this is where the music is_: the playhead, a lit key with no channel to name, the
caret, the focus ring, and the transport's pause glyph while the song runs. One token for both would make a neutral chrome
cost a neutral playhead. By default the accent and `--color-lit` are both warm, so orange alone no
longer says "the music": a lit control is a whole plate and the accent never is, and a porter who
wants them apart moves either one. And `--color-syn-*` is the source view's colouring, one token per tag in
`TOKEN_TAGS`, shared with nothing at all — `codemirror/mml-theme.ts`'s highlight table reads only
those, while its structure block (gutters, tooltips, diagnostic underlines) stays on the app's
palette, being chrome rather than MML.

The fix dialog's diff has three of its own, `--color-diff-add`, `--color-diff-remove` and
`--color-diff-change`, in the picker's Fix preview group. Their defaults are `good`'s, `danger`'s
and `warn`'s values, which every shipped preset already reads as text, so the diff needs no preset
of its own; they are tokens apart so a porter can move them without moving the status colours. A
row is washed in its colour at 15% behind `text-ink` and marked in it in the gutter.

Three things are worth knowing before changing any of it. The defaults are read _off the document_
rather than copied into TypeScript, so `styles.css` stays the only place they are written, and
resetting a token removes the inline property rather than writing a default back. Only the tokens
actually changed are stored, so a porter who moved one colour still follows the app on the rest. And
a colour input reports a drag continuously, so `preview` and `commit` are split the way
`shared/slider/`'s are — only the second is written down. The hex field beside each swatch keeps
the same split: six digits preview as they are typed, Enter or leaving the field commits, three
digits are taken on commit, and text that is not a colour is put back, as is a preview Escape
gives up.

The one thing outside CSS is `<meta name="theme-color">` in `index.html`, which the store keeps in
step; the manifest's copy is baked into an installed app and cannot follow.

## Type

The app is `system-ui` and code is `--font-mono`, the system's own monospace. The one bundled face
is `--font-pattern`, IBM Plex Mono Regular in its latin subset (`@fontsource/ibm-plex-mono`,
imported at the top of `styles.css`): Furnace's pattern font, for the tracker's grid and pattern
list only, falling back to `--font-mono` for a glyph outside the subset.

## The controls' material

Every button and toggle is drawn from `@utility` blocks in `styles.css`, in the mould of FL
Studio's, and nowhere else. **A button is raised and a toggle is sunk**, and that shape is what
tells an action from a state:

- `plate` is a button. It is a shaded face mixed from `--color-raised` toward `--color-ink`, with
  an `--color-inset` rim and a lit top edge. Hover lightens it a step and a press sinks it. A
  primary or danger button tints the face through `--plate-face`.
- `recess` is a toggle. It is set into the chrome, with a shadow inside its rim and a light
  catch on its lower lip.
- `recess-lit` turns the recess on, as FL lights a mode: an amber floor, a pale yellow core, a
  deeper orange toward an orange rim, and a burnt-orange label, so a toggle that is on still
  reads as set in. Every part is derived from one tone, `--lit-tone` (default `--color-lit`),
  which is how an armed Record lights red; `--lit-warmth: 0` keeps a tone's own hue in the core.
  The floor, the shadows and `--recess-glow`, the core's registered colour, all fade, so
  switching is seen rather than jumping. `Toggle` lists them in its transition, which is why it
  builds on `CONTROL_BASE` rather than on a button's `transition-colors`.
- **A toggle never changes width.** A lit label, and a selected segment's, is drawn heavier with
  a hard text shadow 0.35px to the right (`HEAVY` in `toggle.ts`) rather than set in a heavier
  font, which would widen it and push the rest of the toolbar along. The hex dump's bytes
  wear the same shadow, in every theme.
- `well` is the recessed ground of a segment track and of the transport's clock.
- `led` and `led-on` are the round light.

Every colour in them is mixed from tokens, so a preset or a porter's override re-tints the controls
with everything else. Only the shadows are black, being darkness rather than a colour; the light
is `--color-sheen` — a plate's upper half and hover, its lit top edge, a recess's and a well's lip.

- **Who wears what.** `shared/button/` and `shared/toggle/` say which variant wears which.
  `buttonClass()` lends a button's classes to an element that cannot be one: the Add samples
  `<label>`. The command palette wears no plates: it is one dark bar of flat labels. `amk-button-group` joins plates into
  one housing — the transport's Play and Stop, Undo and Redo, the roll's zoom pairs. The
  transport's is FL's: a `pill` group of `dark` plates, the inset's grey rimmed through
  `--plate-rim` in the seam colour. The top bar's two exports are `dark` plates too.
- **Toggles.** A toggle that is on is a lit recess: a mode, a preset that is the one in force, the channel bits of a mask.
  The one of several that decides **which controls are shown** is a `segment` in a `well`, raised and never lit: the
  ADSR or GAIN, Presets or Draw, and the echo filter over the curve it draws. It must not look like
  what it shows.
- **Checks.** `shared/check/` is a tick in a toggle's recess, lit in `--color-led`, for a choice that a button at the
  end acts on: what an Import dialog keeps, and how it writes it. It is quiet, so a list of thirty leaves its rows to be
  read. `shared/setting/` is the row it goes in: the name, the control, and under them what it does.
- **The small lights.** A sample's keep is a bare lock, the toggle's `indicator` variant. The
  mixer's mute is a light, lit while the channel is heard. FL Studio draws both that way.
- **Dialogs.** `shared/modal/` is the one window over the app: a native `<dialog>` opened with
  `showModal()`, in the popover's chrome on a `bg-inset/70` backdrop, in four sizes: `sm` a form, `md` a listing,
  `lg` a table with controls in its rows, and `xl` a list with a column of settings on its right (`[modalAside]`), as the app
  itself is laid out. `subject` is what it is about, a file's name, in its own case beside the heading. It opens once
  the press that asked is drawn, so an `autofocus` in what it shows is found. Every dialog in the app is built on it.

## Decisions already made

Designs built or considered here and moved away from, one line each: the entry's title and the
identifiers it names. The full entries are in `.claude/ledgers/ui-and-theme.md` — read it before
proposing a redesign in this area, or when a title below matches what you are about to do. A new
entry goes there, with its line here, in the same change.

- **Template method calls per row** — `computed`, `eslint.config.js`
- **The channel mixer and the roll's picker naming their channels without tinting them** —
  `CHANNEL_FILL`, `--color-ch-0`, `--color-ch-6`
- **The palette's class names living in `piano-roll/roll-metrics.ts`** — `util/channel-palette.ts`,
  `roll-metrics.ts`
- **The theme's default colours written a second time in TypeScript** — `readDefaults`,
  `getComputedStyle`, `styles.css`, `removeProperty`
- **Storing the whole palette rather than only what was changed** — `ThemeStore.overrides`,
  `styles.css`
- **Re-hueing the eight channels for a preset's chrome** — `--color-surface`
- **The controls painted in `--color-accent`** — `--color-control`, `primary`, `default`, `danger`
- **The source view's colouring drawn from the app's palette** — `TOKEN_TAGS`
- **A preview folded into the stored overrides** — `input`, `localStorage`, `ThemeStore.previewing`,
  `preview`, `commit`, `Slider`, `NumberField`
- **The view tabs in the editor panel's header, with the development notice beside them** —
  `TabDef`, `aside`
- **Hot Reload, Loop and Follow playback as checkboxes**
- **The compile status in the output panel's header** — `status-bar/`
- **The sidebar ordered stats, ARAM, diagnostics, inspector, hex dump**
- **The sidebar's sections as native `<details>`** — `EditorRequests.revealSection`
- **The hex dump's loops uncoloured, or coloured by the channel that wrote them** — `song-regions.ts`
- **The hex dump's channels as a tint behind the bytes** — `CHANNEL_TEXT`, `hex-dump.ts`
- **The two panes stacked below `lg` with no seam between them**
- **`--color-control` a neutral grey** — `--color-accent`
- **The default surface at `#191919`**
- **The mixer's solo `S` lit on `bg-control/25`** — `--color-ch-0`, `--color-ch-6`
- **The theme picker and the changelog each carrying a trigger, a panel, `Escape` and the
  outside-press close of their own**
- **Buttons as flat bordered rectangles told apart by a `--color-control` tint** — `plate`,
  `buttonClass`, `primary`
- **A toggle that is on tinted `bg-control/20`** — `--color-lit`, `recess-lit`, `--color-accent`
- **The one of several that is selected drawn by swapping a button's variant** — `amk-toggle`,
  `envelope-tuner`, `fir-designer`, `echo-config`
- **ADSR or GAIN, Presets or Draw and the echo filter as lit toggles** — `segment`, `well`, `envelope-tuner`,
  `fir-designer`, `echo-config`
- **Checkboxes for a sample's keep, Optimize samples and the channel bits** — `amk-checkbox`,
  `indicator`, `bit-toggles`
- **The mixer's M lit in `--color-danger` while muted** — `--color-led`, `led`
- **An armed Record shown by its dot alone** — `tone`, `--lit-tone`
- **Hand-written copies of a button's classes** — `entryClass`, `ENTRY_CLASS`, `command-chip`,
  `audition-button`, `buttonClass`
- **The ARAM segments inside the dark lightness band, validated on `--color-surface` alone** —
  `--color-seg-*`, `--color-raised`, `aram-meter`
- **Toggles on the same raised plate as buttons** — `recess`, `plate`, `plate-lit`
- **The eight channels as a validated mid-tone set, labelled in `text-ink`** — `--color-ch-*`,
  `--on-ch`, `channel-<n>`, `CHANNEL_SCOPE`, `text-ink`
- **FL Studio's own pastel channel colours as the default eight** — `--color-ch-*`
- **FL Studio's greys as the default theme** — `--color-surface`, `--color-danger`, Slate,
  Juicy Loops, `theme-presets.ts`
- **A lit toggle as a flat `--color-lit` floor labelled in `--color-inset`** — `recess-lit`,
  `--recess-glow`, `--lit-warmth`, `CONTROL_BASE`
- **The ARAM segments at one lightness** — `--color-seg-*`
- **The piano roll's rows drawn in `fill-surface` and `fill-inset`** — `--color-lane`,
  `--color-lane-sharp`, `--color-lane-rule`, `roll-lanes`, `roll-grid`
- **A toggle's label set in `font-medium` when on** — `HEAVY`, `SEGMENT_ON`
- **A toggle's label made heavier with `-webkit-text-stroke`** — `HEAVY`, `text-shadow`
- **Play and Stop as chrome-grey plates with small corners** — `dark`, `pill`, `--plate-rim`
- **The transport in a darker box of its own inside the top bar** — `amk-transport-controls`,
  `amk-top-bar`
- **Juicy Loops' grounds at FL Studio's sampled values** — `--color-surface`, `--color-lane`
- **The piano keys and the controls' light catch borrowing ink, inset and surface** —
  `--color-key`, `--color-key-sharp`, `--color-sheen`, `roll-keys`, `plate`
