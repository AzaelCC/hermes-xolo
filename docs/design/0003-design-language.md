# Design 0003: Design language

- **Status:** Implemented
- **Feature issue:** [#15](https://github.com/AzaelCC/hermes-xolo/issues/15)
- **PRD:** [0001](../prd/0001-chat.md), requirements R1–R7
- **Decisions:** [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md),
  [ADR 0007](../adr/0007-styling-approach.md)
- **From:** spike [#3](https://github.com/AzaelCC/hermes-xolo/issues/3), second run. The maintainer
  chose the look in three rounds of visual options; its decisions are recorded on #3. The approved
  mockups are in [`0003-design-language/`](0003-design-language/). The throwaway prototype is kept
  at the tag `spike-3-prototype-2`.

Built by later tasks: §6.8 in `apps/app/src/design/` as `ActionSheet`, `Menu` and `Dialog`; §6.9
by the transcript of [design 0005](0005-transcript.md#6-rendering); and the diff colour roles of
§4.2 and §4.3, which [#94](https://github.com/AzaelCC/hermes-xolo/issues/94) built in
`apps/app/src/design/tokens.ts`. §12.1's open question was settled by
[#45](https://github.com/AzaelCC/hermes-xolo/issues/45).

Sections are numbered so tasks can point at them ("implement §6.4"). Once Implemented this document
is frozen. The rules that keep applying to every screen live on in [DESIGN.md](../DESIGN.md).

## 1. Context and goals

Phase 0 left visual design out on purpose
([design 0002 §1](0002-device-data-and-first-app.md#1-context-and-goals)): its screens use
`StyleSheet.create` with hard-coded colours. Phase 1 makes chat pleasant to read
([ROADMAP.md › Phase 1](../ROADMAP.md#phase-1-chat)), and every Phase 1 screen is built on what this
design sets out: what Xolo looks like, the tokens behind it, the components screens are made of, and
how a screen uses them.

**Goals.**

- Screens that match the approved mockups (§2).
- One set of tokens drives the native screens and the DOM transcript (an Expo DOM component styled
  with Tailwind, [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md#spike-results)).
  Changing a token changes both.
- PRD R1–R7:
  - no screen hard-codes a colour, font size or spacing (R1);
  - light and dark follow the system without a restart (R2);
  - WCAG 2.2 AA contrast in both themes (R3);
  - text follows the system text size to at least 200% (R4);
  - every control has a name and a role (R5);
  - keyboard use with a visible focus ring on desktop (R6);
  - reduce motion is honoured (R7).
- A component set that covers the PRD's screens, with each component's states.
- Room for Material You in Phase 4 without restyling screens.

**Non-goals.**

- A theme or accent picker. Phase 1 follows the system's light or dark setting.
- Material You's dynamic colour (Phase 4; §3.5 says where it plugs in).
- Custom fonts. System fonts read as native on every platform (§3.4).
- The app icon and launch screen. They use the mark (§3.3), in a task of their own.

## 2. How the look was chosen

The first run of this spike asked for a direction once, in words, and built one direction straight
into code; it was closed (#29). This run showed the maintainer options before any code, in a private
canvas, one round at a time:

| Round | Options | Chosen |
|---|---|---|
| 1. Style tiles | A jade on warm amate; B turquoise on cool stone; C cochineal on cream with a serif for replies | **B, with A's stepped fret** as the busy indicator |
| 2. Session layout | Conversation (work inline as chips); Document (work folded per turn); Workbench (work in a panel or drawer) | **Conversation**, the more standard layout |
| 3. Tuning | Accent, canvas tone, radius, spacing, text size | **The defaults**, unchanged |

These mockups are the reference for layout, hierarchy and look, and a screen built from this design is
compared with them side by side (§10.5). **Where a mockup's exact value differs from §4 and §6** (a
padding, a size, a radius, a fill), **the tokens and §6 win**: the mockups were drawn before the
tokens were final, and a screen never uses a value that is not a token.

| | Light | Dark |
|---|---|---|
| Phone | <img src="0003-design-language/session-phone-light.png" width="260"> | <img src="0003-design-language/session-phone-dark.png" width="260"> |
| Desktop | <img src="0003-design-language/session-desktop-light.png" width="420"> | <img src="0003-design-language/session-desktop-dark.png" width="420"> |

The HTML next to each PNG is its source.

## 3. Direction

### 3.1 A shared look with platform touches

Xolo has one visual identity on every platform: the same colour roles, type scale, spacing and
components. Where a platform has a strong convention for *how* something behaves, Xolo follows it
(§3.4). Anything not listed there looks the same everywhere.

### 3.2 Cool stone, one stepped line

1. **Content first.** The transcript is the screen. Chrome stays quiet: hairlines, muted meta text,
   no heavy fills.
2. **Ink and stone.** Neutrals are cool greys (stone) in light and blue-black (obsidian) in dark.
3. **One accent, used sparingly.** Turquoise (*xiuhitl*) marks only:
   - the one primary action on a screen (Allow once, a form's submit);
   - the send button;
   - the tint of tool-call chips and their glyphs;
   - links;
   - the focus ring;
   - the connected dot and the fret (§3.3).

   Everything else is ink, stone or a danger or warning state. The selected row is neutral.
4. **Round.** Buttons are pills; chips, cards, bubbles and the composer have generous radii (§4.6).
5. **Flat.** Surfaces are separated by tone and hairlines. Only sheets, dialogs and menus cast a
   shadow (§4.7).
6. **The agent's reply is not boxed.** It is prose on the canvas, across the reading column. The
   user's messages sit in a quiet bubble on the right. The agent's work shows inline as chips
   (§6.9).

### 3.3 The Mexica nod

Xolo is named for the xoloitzcuintli, the dog who guides souls through Mictlān; Hermes guides them in
Greek myth. The nod to that is slight and lives in three places only:

1. **Colour from Mexica materials:** turquoise (*xiuhitl*) as the accent, obsidian (*itztli*) for the
   dark theme.
2. **The mark:** the maintainer's codex-style xolo head with a stepped-fret collar
   ([`mark.jpg`](0003-design-language/mark.jpg)). It appears in the sidebar's host switcher, the app
   icon and empty states, tinted with the text colour. A vector version replaces the bitmap in the
   app-icon task.
3. **One motif, used rarely:** the stepped fret (*xicalcoliuhqui*). It means one thing, "the agent
   is busy or waiting", and appears only in the status line (§6.9). A tool chip's glyph may be a
   single step.

Ruled out: Aztec-style display fonts, the Sun Stone, faux-tribal borders, sacred imagery as
decoration.

### 3.4 Platform touches

| Concern | iOS and iPadOS | Android | Desktop (Windows, macOS, Linux) |
|---|---|---|---|
| Font | SF Pro (system) | Roboto (system) | `system-ui`: SF, Segoe UI, the distribution's UI font |
| Monospace | Menlo | `monospace` | `ui-monospace`: SF Mono, Cascadia Code, Consolas, Liberation Mono |
| Hit target | 44 dp | 48 dp | 32 px, plus hover |
| Bar | Title centred, the host under it | Title centred, the host under it | Title on the left; the host is in the sidebar |
| Back control | A chevron in ink; its label is for screen readers | The same | The same, only when the sidebar is hidden |
| List screen title | Large title under the bar | In the bar | In the bar |
| Pull to refresh | Yes | Yes | No: a Refresh button, plus Mod+R |
| Switch | System `Switch`, track `accentFill` | System `Switch`, track `accentFill` | react-native-web's switch, same colours |
| Hover | n/a | n/a | Rows and quiet buttons fill with `surfacePressed` |
| Focus ring | System (hardware keyboard) | System (hardware keyboard) | §7.4 |
| Composer hint | None | None | "Enter to send · Shift+Enter for a new line" |

A component chooses a touch with `Platform.OS` or `theme.desktop`. A screen never chooses one, and
nothing reads the user agent (AGENTS.md).

### 3.5 Room for Material You

In Phase 4 Material You may take the accent, and perhaps the surfaces, from Android's system palette.
The seam is the colour roles (§4.2): components read roles, never the palette, so Phase 4 swaps the
Android role values for ones derived from the system's dynamic colours. Two constraints follow:
the DOM transcript needs concrete colour strings (a `PlatformColor` cannot cross into the WebView),
and the derived roles must pass the contrast test (§10.1).

## 4. Tokens

### 4.1 Layers and names

Three layers, all in `apps/app/src/design/tokens.ts`:

- **Palette:** raw values with material names (`stone50`, `obsidian950`, `turquoise700`). Nothing
  outside `tokens.ts` reads it.
- **Roles:** what a colour is for (`canvas`, `textTertiary`, `accentFill`), one value per scheme.
  Components and the transcript read roles only.
- **Scales:** type, space, radius, elevation, motion and layout, the same in both schemes.

### 4.2 Colour roles

| Role | For | Light | Dark |
|---|---|---|---|
| `canvas` | The screen behind everything | `#F5F5F2` | `#111415` |
| `surfaceSubtle` | The desktop sidebar | `#EDEEEA` | `#161A1B` |
| `surfaceRaised` | The composer, cards, sheets, dialogs, menus | `#FFFFFF` | `#1A1E1F` |
| `surfacePressed` | A pressed or hovered row or quiet button; the search field | `#E2E3DF` | `#262B2C` |
| `surfaceSelected` | The open session in the sidebar | `#E1E4DF` | `#232A2B` |
| `surfaceBubble` | The user's messages | `#E9ECEA` | `#1F2526` |
| `surfaceCode` | Code blocks and inline code | `#ECEEEC` | `#191D1E` |
| `surfaceTool` | Tool-call chips | `#E1EEEC` | `#1C2E2D` |
| `textPrimary` | Body text, titles, icons | `#1B1D1E` | `#E8ECEC` |
| `textSecondary` | Chip text, secondary icons | `#3F4547` | `#C3C9CA` |
| `textTertiary` | Meta, placeholders, section labels | `#5E6366` | `#99A2A3` |
| `textAccent` | Links, quiet buttons; a step darker than `accentFill` in light, so it passes on pressed surfaces | `#286E6A` | `#7DC4BC` |
| `textOnAccent` | Text and icons on `accentFill` | `#FFFFFF` | `#0B1A19` |
| `borderSubtle` | Hairlines between areas and around cards | `#E2E3DF` | `#262B2C` |
| `borderQuiet` | The outline of a quiet button (Deny, New session) | `#D5D7D2` | `#343A3B` |
| `borderControl` | The edge of a control only its edge identifies (a text field) | `#7C8285` | `#6B7476` |
| `accentFill` | The primary action, send, the connected dot, the fret | `#2B7470` | `#7DC4BC` |
| `accentFillPressed` | `accentFill` pressed or hovered | `#215B58` | `#9AD3CC` |
| `focusRing` | The keyboard focus ring | `#2B7470` | `#7DC4BC` |
| `scrim` | The dimming behind a sheet and a dialog (a menu has none); no text sits on it, so §4.3 has no pair for it | `rgba(0, 0, 0, 0.4)` | `rgba(0, 0, 0, 0.6)` |
| `dangerText`, `dangerSurface` | Errors and destructive actions | `#A3392B`, `#F8EAE7` | `#F0A496`, `#2A1916` |
| `warningText`, `warningSurface` | Warnings | `#7F5600`, `#FBF1DC` | `#E8B75A`, `#2A2110` |
| `diffAddedText`, `diffAddedSurface` | Added lines in a diff ([design 0005 §6.8](0005-transcript.md#68-tool-rows-and-the-fold-r29-r30)) | `#2D6A3A`, `#E3F0E5` | `#8FD19E`, `#16261A` |
| `diffRemovedText`, `diffRemovedSurface` | Removed lines in a diff; the danger values | `#A3392B`, `#F8EAE7` | `#F0A496`, `#2A1916` |

The palette names behind these values are in `tokens.ts`.

### 4.3 Contrast

A unit test (§10.1) computes every pair below with WCAG 2.2's formula, in both schemes:

| Foreground | On | At least |
|---|---|---|
| `textPrimary`, `textSecondary` | `canvas`, `surfaceSubtle`, `surfaceRaised`, `surfacePressed`, `surfaceSelected` | 4.5 |
| `textPrimary` | `surfaceBubble`, `surfaceCode`, `surfaceTool`, `dangerSurface`, `warningSurface`, `diffAddedSurface`, `diffRemovedSurface` | 4.5 |
| `diffAddedText`, `diffRemovedText` | their own surface, `surfaceCode` | 4.5 |
| `textSecondary` | `surfaceTool`, `surfaceCode` | 4.5 |
| `textTertiary` | `canvas`, `surfaceSubtle`, `surfaceRaised`, `surfacePressed`, `surfaceSelected`, `surfaceBubble`, `surfaceCode`, `surfaceTool` | 4.5 |
| `textAccent` | `canvas`, `surfaceSubtle`, `surfaceRaised`, `surfacePressed`, `surfaceSelected`, `surfaceCode`, `dangerSurface`, `warningSurface` | 4.5 |
| `textAccent` (chip glyphs) | `surfaceTool` | 3 |
| `textOnAccent` | `accentFill`, `accentFillPressed` | 4.5 |
| `dangerText`, `warningText` | `canvas`, their own surface, `surfaceRaised` | 4.5 |
| `dangerText` (a failed step's chip glyph) | `surfaceTool` | 3 |
| `borderControl`, `accentFill` | `canvas`, `surfaceSubtle`, `surfaceRaised` | 3 |
| `focusRing` | `canvas`, `surfaceSubtle`, `surfaceRaised`, `surfacePressed`, `surfaceSelected`, `surfaceBubble`, `surfaceCode`, `surfaceTool`, `dangerSurface`, `warningSurface`, `diffAddedSurface` | 3 |

The table lists every surface a foreground sits on in §6, pressed and hovered states included: a pair that is not listed is not allowed until it is added here and to the test. The lowest ratios are 4.72 for `textTertiary` (light, on `surfacePressed`) and 4.62 for `textAccent` (light, on `surfacePressed`).

### 4.4 Type

System fonts only (§3.4). Sizes and line heights in dp at the default text size; React Native scales
both (§7.2).

| Style | Size / line | Weight | Used for |
|---|---|---|---|
| `largeTitle` | 28 / 34 | 600 | iOS list screens |
| `title` | 20 / 26 | 600 | Dialog titles |
| `body` | 16 / 24 | 400 | Replies, fields, the composer |
| `bodyStrong` | 16 / 24 | 600 | Bar titles, row titles |
| `message` | 16 / 22 | 400 | The user's bubbles |
| `label` | 15 / 20 | 500 | Buttons (600 on the primary) |
| `small` | 14 / 20 | 400 | Chips, sidebar rows, card titles (600) |
| `caption` | 12 / 16 | 400 | Meta, section labels (600), the bar's subtitle |
| `code` | 13 / 20 | 400 | Code blocks and commands; inline code at 0.875 em |

### 4.5 Space

A 4 dp grid: `xxs` 2, `xs` 4, `sm` 8, `md` 12, `lg` 16, `xl` 24, `xxl` 32, `xxxl` 48. The
transcript's gutter is 20 and its blocks are 12 apart (14 on desktop); tool chips in a run are 6
apart.

### 4.6 Radius

| Token | Value | Used for |
|---|---|---|
| `sm` | 6 | Inline code, small controls |
| `md` | 10 | Sidebar rows, icon buttons on desktop, a command inside a card |
| `chip` | 14 | Tool chips, code blocks, tables |
| `card` | 18 | Approval and question cards |
| `bubble` | 20 | The user's messages |
| `composer` | 24 | The composer |
| `full` | 999 | Buttons (pills), the send button, round icon buttons, the search field |

### 4.7 Elevation

Flat by default. `overlay` (`0 4px 12px` at 10%, `0 16px 40px` at 14%, black) only for sheets,
dialogs and menus. The composer and cards are separated by tone and a hairline, not a shadow.

### 4.8 Motion

`fast` 100 ms, `base` 200 ms, `slow` 300 ms, easing `cubic-bezier(0.2, 0, 0, 1)`. All are 0 under
reduce motion (§7.5).

### 4.9 Layout

| Token | Value |
|---|---|
| Reading column | at most 720 dp |
| Form column | at most 560 dp |
| Sidebar | 264 dp, at window widths of 768 dp and more (PRD R58) |
| Approval card | at most 520 dp wide |
| Hit target | 44 iOS, 48 Android, 32 desktop |

## 5. Styling approach

[ADR 0007](../adr/0007-styling-approach.md) decides this, from the second run's two-way prototype.

In short: the screens use React Native's `StyleSheet` with a typed theme module; the DOM transcript
uses Tailwind, which reads the same tokens as CSS variables.

### 5.1 The theme

`buildTheme(scheme, fontScale, reduceMotion)` turns the tokens into a `Theme`:

```ts
export interface Theme {
  scheme: 'light' | 'dark'
  colors: ColorRoles                       // §4.2, for this scheme
  type: Record<TypeStyle, TextStyle>       // §4.4, at the default text size (§7.2)
  fontScale: number                        // the system text size; 1 is the default
  space: typeof space                      // §4.5–§4.9, as in tokens.ts
  radius: typeof radius
  elevation: typeof elevation
  layout: typeof layout
  motion: { fast: number; base: number; slow: number; easing: string }  // durations are 0 under reduce motion
  desktop: boolean                         // Platform.OS === 'web': the Electron renderer
  hitTarget: number                        // §4.9, for this platform
  reduceMotion: boolean
}
```

`ThemeProvider` sits once at the root (`app/_layout.tsx`) and memoises the theme on
`useColorScheme()`, the system font scale and the reduce-motion setting, so the app follows all
three without a restart (R2). iOS reads `useWindowDimensions().fontScale`. Android uses a local
Expo module to update the scale in an open activity. Components read `theme.fontScale` for layout
values derived from text. On desktop the provider writes the CSS variables (§5.4) and
`color-scheme` to the document's root before paint. The root sets the native window's background to
`canvas` with `expo-system-ui`, so nothing white shows through in dark mode, and so `userInterfaceStyle:
"automatic"` takes effect on Android.

### 5.2 How components read the theme

```ts
export function SidebarRow(props: Props) {
  const styles = useStyles(makeStyles)          // memoised per theme
  const theme = useTheme()                      // for values a style cannot carry (placeholderTextColor…)
  …
}

const makeStyles = (t: Theme) => StyleSheet.create({   // module level: one function, stable identity
  row: { paddingHorizontal: t.space.sm, borderRadius: t.radius.md },
  title: { ...t.type.small, color: t.colors.textPrimary },
})
```

Pressed, hovered and focused styles are picked from the same sheet, or built in `Pressable`'s style
callback from theme values. Hover is `Pressable`'s `onHoverIn` and `onHoverOut`.

### 5.3 Rules

[DESIGN.md](../DESIGN.md#rules) holds the rules every screen keeps; an ESLint rule in `apps/app`
fails on a hex, `rgb(` or `hsl(` string outside `src/design/` (§12.2, task 1).

### 5.4 The DOM transcript

The native half passes the theme in:

```tsx
<TranscriptDom
  items={items}
  vars={cssVariables(theme)}        // Record<`--xolo-${string}`, string>
  scheme={theme.scheme}             // sets the class "dark" for Tailwind's dark: variant
  native={Platform.OS !== 'web'}    // in the WebView the component owns the document
/>
```

The DOM component sets `vars` as its root's inline style. A theme change is a prop change, so the
transcript re-renders with the new values; it does not rely on `prefers-color-scheme`. On iOS it also
sets the document's root font size to `16px × fontScale` (WKWebView ignores the system text size);
on Android it leaves 16px (§7.2).

`cssVariables` emits `--xolo-color-<role>` for every role, the type scale (`--xolo-text-*` in `rem`,
`--xolo-leading-*` unitless), the font stacks, the radii in px, the motion values and the reading
width.

The transcript's stylesheet is Tailwind 4, compiled by Metro through PostCSS
(`@tailwindcss/postcss`). It holds no values of its own: an `@theme inline` block maps Tailwind's
names to the variables:

| Tailwind name | Role |
|---|---|
| `canvas`, `background` | `canvas` |
| `raised` | `surfaceRaised` |
| `bubble` | `surfaceBubble` |
| `code`, `muted` | `surfaceCode` |
| `tool` | `surfaceTool` |
| `primary-text`, `foreground` | `textPrimary` |
| `secondary`, `muted-foreground` | `textSecondary` |
| `tertiary` | `textTertiary` |
| `link` | `textAccent` |
| `hairline`, `border` | `borderSubtle` |
| `primary`, `primary-foreground` | `accentFill`, `textOnAccent` |
| `focus` | `focusRing` |
| `danger`, `danger-surface` | `dangerText`, `dangerSurface` |

The shadcn names (`background`, `muted`, `border`, `primary`…) are there because streamdown's own
classes use them. Radii map to `rounded-chip`, `rounded-card` and `rounded-bubble`; text sizes to
`text-body`, `text-small`, `text-caption` and `text-code`.

**Spacing is in px.** The block sets `--spacing: 4px`, so every Tailwind spacing utility is in px
while type stays in `rem`. On iOS the root font size carries the system text size, and with Tailwind's
default `rem` spacing the gutters tripled at the largest size and squeezed the column (ADR 0007,
Spike results item 3). Native padding does not scale either.

**Streamdown's blocks** are restyled through their `data-streamdown` attributes (`code-block`,
`code-block-header`, `code-block-body`, `code-block-actions`, `table-wrapper`), in unlayered rules
that beat streamdown's own utilities.

**No preflight.** On desktop the DOM component renders inline in the same document as the
react-native-web screens, so Tailwind's global reset would restyle them. The stylesheet imports only
Tailwind's theme and utilities, plus a reset scoped to `.xolo-transcript` (box sizing, block margins,
and `button`, which streamdown uses for its copy, download and link-safety controls).

**Dark variant:** `@custom-variant dark (&:where(.dark, .dark *))`, so streamdown's and Shiki's
`dark:` classes follow the class the native theme sets.

### 5.5 Desktop document styles

`src/design/desktop.css` holds what React Native styles cannot express: the `:focus-visible` ring
(§7.4) and the reduce-motion rule (§7.5). It reads the variables the theme provider writes to `:root`;
only the web build imports it.

## 6. Components

The components live in `apps/app/src/design/`. A call site picks a variant, a tone or a size, never
a colour. Each component's accessible role and name are part of its contract. "(prototyped)" marks
what the second run built and compared with the mockups.

### 6.1 Screen and bar (prototyped)

`Screen` takes `title`, `subtitle`, `back`, `actions`, `width` (`reading`, `form`, `full`),
`scroll`, `refresh`, `surface` (`canvas` or `subtle`) and `bar` (false for the desktop sidebar).

- The bar is at least 56 dp tall with a `borderSubtle` hairline below it.
- On phones the title is centred between the controls, in `bodyStrong`, with the subtitle (the host)
  under it in `caption` `textTertiary`. On desktop it is on the left, with no subtitle.
- Bar text stops growing at 2× (`maxFontSizeMultiplier`).
- The title has the `header` role.

### 6.2 Icon button (prototyped)

A glyph in `textPrimary` inside the platform's hit target: round on phones, a 32 px square with
radius `md` on desktop. It fills `surfacePressed` when pressed or hovered. Its `label` is its
accessible name. Used for back, session options and the like.

### 6.3 Button (prototyped)

A pill, at least 40 dp tall on phones (`minHeight`; the hit target is reached with `hitSlop`), at
least 36 px on desktop, with an optional leading icon. It grows with its label at large text sizes:
never a fixed `height` (§7.2; ADR 0007 found fixed-height buttons clipping at 200%).

| Variant | Fill | Text | Used for |
|---|---|---|---|
| `primary` | `accentFill`, `accentFillPressed` when pressed | `textOnAccent`, 600 | The one primary action on a screen |
| `secondary` | Transparent, 1 dp `borderQuiet`; `surfacePressed` when pressed | `textPrimary` | Everything else: Deny, New session |
| `quiet` | Transparent; `surfacePressed` when pressed | `textAccent` | Low-emphasis actions: Refresh |
| `danger` | `dangerSurface` | `dangerText` | Destructive actions |

Disabled buttons fade to 45% opacity and are marked disabled. `block` stretches a button across its
container (the sidebar's New session).

### 6.4 List row

For the phone's session list: the title in `bodyStrong`, the age at the end in `caption`
`textTertiary`, the preview under it in `small` `textSecondary`, up to two lines. `surfacePressed`
when pressed, `surfaceSelected` when selected.

### 6.5 Sidebar (prototyped)

The desktop sidebar is the session list at 768 dp and wider, on `surfaceSubtle` with a
`borderSubtle` edge:

- **Host switcher:** the mark (24 dp, tinted `textPrimary`), the host's name in `small` 600, and its
  state under it: a 6 dp dot (`accentFill` when connected, `textTertiary` otherwise) and
  "Connected" or "Offline" in `caption`. A chevron says it opens the host list.
- **New session:** a `secondary` `block` button with a plus.
- **Search:** a `full`-radius field on `surfacePressed` with a search glyph. Focused, it takes the
  text field's `focusRing` edge (§6.6).
- **Sections:** "Today" and "Earlier", in `caption` 600 `textTertiary`.
- **Rows:** one line, the title in `small` and the age at the end; `md` radius; the open session
  fills `surfaceSelected` with its title in 600.
- **Settings** at the bottom, above a hairline.

### 6.6 Text field

The label in `label` above; the field on `canvas` with a 1 dp `borderControl` edge (3:1), radius
`md`; on focus a `focusRing` border with a second pixel drawn as a shadow; an error in `small`
`dangerText` below, announced politely. Single-line fields set no `lineHeight` (§7.2).

### 6.7 Switch row, banner and notice

- **Switch row:** the label in `body` and the system switch, track `accentFill`.
- **Banner:** `info` on `surfaceSubtle`, `warning` and `danger` on their surfaces, radius `chip`,
  the message in `small`, actions as buttons. Danger banners have the `alert` role.
- **Notice:** a banner in the danger tone with no actions.

### 6.8 Sheet, dialog and menu

Not prototyped; built by the first task that needs one.

- **Sheet** (mobile; pickers, rename): `surfaceRaised`, radius `card` at the top, a grabber,
  `overlay` elevation, a scrim of black at 40% (60% in dark). It opens in `slow`; dragging down,
  tapping the scrim or the back gesture dismisses it.
- **Dialog** (confirmations): centred, at most 480 dp, radius `card`, the title in `title`, actions
  at the bottom right: the safe one `secondary`, the confirming one `primary`, or `danger` when it
  destroys something. On iPad and desktop, sheets show as dialogs.
- **Menu** (a row's actions on desktop): `surfaceRaised`, radius `md`, items at least the hit
  target tall, `surfacePressed` under the pointer or focus, destructive items in `dangerText`.
- **Focus:** moves in on open and back to the opener on close; Tab stays inside; one Escape closes
  one thing (PRD R60). A destructive confirmation has the `alert` role.

Built in `apps/app/src/design/` as `ActionSheet`, `Menu` and `Dialog`. How they behave where this
section is silent:

- A sheet and a dialog stand on one internal `Overlay`. It is dismissed by the scrim, Escape,
  Android's back button, a screen reader's escape gesture and, for a sheet, a drag down on its
  grabber (a flick or 96 dp lets go of it).
- A sheet shows as a dialog from `layout.wideBreakpoint` up and on desktop. A `Dialog` is a centred
  card on every device; `phoneSheet` makes the one that holds a field (rename) a bottom sheet on
  a phone, so the keyboard does not cover it.
- A `Menu` is controlled, and opens under the `anchor` it is given (its trigger) or above it when
  there is no room. Arrow keys, Home and End move between its items, skipping disabled ones, and
  Space or Enter chooses; only the item that has the keyboard is a Tab stop. Escape and a press
  outside close it.
- Choosing an item closes the layer first and then runs the item, so what the item opens takes
  focus after the opener has it back.
- On the web the layer is a portal: everything else is made `inert`, Tab wraps inside it, and the
  element that had focus gets it back on close. On a phone it is a native `Modal`, and the opener
  is handed to the screen reader as well.

### 6.9 The transcript (DOM, prototyped)

Inside the reading column, 20 dp gutters, blocks 12 dp apart (14 on desktop):

- **User message:** on the right, at most 80% of the column, `surfaceBubble`, radius `bubble`,
  padding 14 × 10, in `message`. Its status ("Sending…", "Not sent.") under it in `caption`
  `textTertiary`.
- **Agent reply:** prose on the canvas across the column, rendered by streamdown, its blocks 12 apart.
  Links are `textAccent`, underlined. Inline code in `code` at 0.875 em on `surfaceCode`, radius `sm`.
- **Code block:** one surface, no frame inside a frame: `surfaceCode`, radius `chip`, no border. A
  header with the language in `caption` `textTertiary` and the copy and download buttons, then the
  code in `code`, highlighted by Shiki's default light and dark themes (§12.1).
- **Table:** a 1 dp `borderSubtle` frame with radius `chip`, no fill.
- **Tool chip** (R29–R31): one line, starting at the left edge: `surfaceTool`, radius `chip`,
  padding 10 × 6, a 16 dp glyph in `textAccent` for the tool's kind (read, run, search, edit), then
  the summary in `small` `textSecondary` ("Ran the upload test · passed"). A run of chips in a turn
  sits 6 dp apart. Opening one shows its arguments and output (R30). Once the turn finishes, its run
  folds into one chip, "12 steps", that opens again (R29). A failed step says "failed" and its glyph
  is `dangerText`.
- **Approval card** (R40–R45): `surfaceRaised`, a `borderSubtle` hairline, radius `card`, padding 14,
  at most 520 dp wide. The question in `small` 600, the command in `code` on `canvas` with radius
  `md`, then the actions as pills at the bottom right: Deny `secondary`, Allow once `primary`; Allow
  for this session and Always allow (which asks first, R41) are `secondary` in a row or a menu. Once
  answered it collapses to one line in `textTertiary` saying what was answered.
- **Status line** (R34): under the turn, the stepped fret (48 × 11, `accentFill`, 1.25 stroke) and
  the state in `small` `textTertiary`: "Working · 12 s", "Waiting for your approval". It is the only
  place the fret appears; under reduce motion it does not animate.
- **Thinking block** (R32): a disclosure row "Thinking" in `small` `textTertiary` with a chevron; its
  content in `small` `textSecondary` below.
- **Notice** (a gap, a reconnect): centred, `small`, `textSecondary`.
- **A11y:** the transcript has the `log` role; a reply is announced once complete, not while it
  streams; every control inside is a focusable `button` or `a` with the focus ring; the status line
  has the `status` role.

The transcript draws its pills and chips with its own CSS, from the same roles (§5).

### 6.10 Composer (prototyped)

Docked under the reading column, 16 dp from its sides:

- `surfaceRaised`, a 1 dp `borderSubtle` edge, radius `composer`, padding 16 on the left and 6
  elsewhere, no shadow;
- the input in `body`, one line when empty, growing with its text to 8 lines and then scrolling
  (R46). The limit is layout, so it is computed from the scaled line height;
- the send button on the right: 36 dp round, `accentFill` with an arrow in `textOnAccent`; when
  nothing can be sent, `surfacePressed` with the arrow in `textTertiary`, and disabled;
- focused: the edge turns `focusRing`, with a second pixel;
- on desktop the placeholder names the host ("Message Studio Mac") and the hint sits under the card
  in `caption` `textTertiary`;
- running (R47–R50): send becomes Stop (`secondary` round, a square glyph); steer and queue are
  `quiet` buttons above the input. Attachments (R54) sit inside the card above the input. The model
  (R51, R52) is a `quiet` button under the input that opens a sheet or menu.

**A11y:** the input is named "Message", the buttons "Send" and "Stop".

### 6.11 Icons (prototyped)

A small set of line icons on a 24-unit grid, 1.8 stroke with round caps, drawn with
`react-native-svg` in `src/design/icons.tsx`: back, more, send, plus, chevrons, search, settings,
file, terminal, pencil, check, step; plus the fret. Icons are decorative: the control that holds one
carries the name. They do not scale with text and sit in fixed hit targets. A new icon is drawn on
the same grid and stroke, or taken from Lucide (ISC) where it matches.

## 7. Accessibility

### 7.1 Contrast

The roles meet WCAG 2.2 AA in both themes (§4.3), and a unit test keeps them there. Information is
never carried by colour alone: a failed step also says "failed", a selected row is also marked
`selected`.

Control boundaries (PRD R3, WCAG 1.4.11): a control that only its edge identifies uses
`borderControl` (3:1), as text fields do. Buttons are identified by their labels, so their outlines
(`borderQuiet`) are decorative. **The composer keeps the mockup's hairline** (the maintainer,
2026-12-09, on #3): a `borderSubtle` edge and a `surfaceRaised` fill, about 1.1:1 on the canvas. It is
identified by its placeholder, its send button and its fixed place under the transcript, and on focus
it draws the `focusRing` edge. This is a deliberate exception to R3's 3:1 boundary rule for this one
control; every other text field keeps `borderControl`.

### 7.2 Text size

- **React Native scales line heights itself,** on iOS and Android, so theme styles hold default-size
  values and nothing multiplies a text style by the font scale. The first run did, and lines came out
  about three times too tall.
- **Layout values do not scale.** The composer derives its height limit from the scaled line
  height. iOS multiplies the default line height by `theme.fontScale`. Android converts the line
  height from sp to dp with the system font scaling curve, which is non-linear on Android 14 and
  newer. Desktop uses the default line height. Padding stays in dp.
- **No fixed heights on text:** `minHeight` and padding only. `numberOfLines` only where an ellipsis
  means something (a row's title and preview, the bar).
- **Single-line inputs set no `lineHeight`:** on iOS it pushes the text to the bottom of the box.
- **A list row stacks its age at large text sizes.** From `fontScale` 1.5 up (iOS's first
  accessibility size, Android's 150%) the age takes its own line under the title, before the
  preview, so the title keeps the row's full width. Below 1.5 it shares the title's line, as
  before. Desktop's font scale stays 1, so desktop rows never stack.
- **Body text has no cap.** Bar titles and the large title stop at 2×.
- **Icons do not scale.**
- **The DOM transcript sizes in `rem`.** On iOS, WKWebView ignores the system text size, so the root
  is `16px × fontScale`. On Android the WebView applies the scale itself (`textZoom`) and the root
  stays 16px; scaling both doubled the text in the first run.
- **Desktop zooms** with Mod+= and Mod+-; the font scale stays 1.
- **A live text-size change on iOS** did not re-lay out the screen that was open in the prototype; it
  scaled once the screen was opened again. Task 1 checks that the theme's `fontScale` follows the
  change while a screen is open (listening to the content-size change if `useWindowDimensions` does
  not), and that the open screen re-renders.

### 7.3 Screen readers

Every pressable has a role and a name (the visible label, or an `accessibilityLabel` for icons).
Headers have the `header` role. State goes in `accessibilityState`. Banners are polite live regions;
danger banners and field errors are announced. Decorative glyphs, the fret and the mark inside a
labelled control are hidden.

### 7.4 Keyboard and focus on desktop

- Every control is reachable with Tab in visual order and works with Enter or Space.
- The focus ring is a 2 px `focusRing` outline, offset 2 px, on `:focus-visible` only, drawn by CSS
  on the screens and with the same values in the transcript.
- Text fields and the composer show focus with their edge instead.
- Dialogs, sheets and menus trap focus and return it.

### 7.5 Motion

Under reduce motion `theme.motion` durations are 0, and a `prefers-reduced-motion` rule stops CSS
animations in the transcript and the desktop document, streamdown's streaming fade and the fret
included. Fades for state changes may stay; nothing slides or scales.

## 8. How a screen uses the design language

A screen composes §6's components and reads the theme only for layout between them. A screen that
needs something §6 lacks adds it to the components, with its states and tests, rather than styling
it in place. [DESIGN.md](../DESIGN.md) holds the rules reviewers check.

## 9. Security and privacy

The design language holds no secrets and adds no network access. Fonts are the system's and icons
are local SVG, so the desktop Content-Security-Policy is unchanged. The DOM transcript receives the
items it already showed and the theme's values; no secret crosses into the WebView (design 0001 §8).

## 10. Testing

1. **Contrast** (`tokens.test.ts`): every pair of §4.3, both schemes. A new role adds its rules.
2. **Theme:** text styles are not multiplied by the font scale; reduce motion zeroes the durations;
   the provider follows a scheme change without remounting; the transcript receives every role.
3. **Components:** for each, its role, name and `accessibilityState`, and that a disabled control
   does nothing when pressed.
4. **Screens:** the existing screen tests, inside `ThemeProvider`.
5. **Visual check:** a PR that adds or restyles a screen puts screenshots in its description in light
   and dark, on Electron and on iPhone or Android, next to the mockup it implements; on iOS and
   Android also at the largest text size. The author compares them before asking for review
   ([DESIGN.md](../DESIGN.md#checking-your-screen)).
6. **Desktop keyboard:** a scripted Tab walk in Electron recording, at every stop, the element's name
   and whether a focus indicator is drawn.

## 11. Alternatives considered

- **Tile A** (jade on warm amate) and **tile C** (cochineal on cream, a serif for replies): the
  maintainer chose B's cooler stone and rounder shapes, keeping A's stepped fret.
- **The Document and Workbench layouts:** Document folded each turn's work into one line and dropped
  bubbles; Workbench moved work and approvals into a panel or drawer. The maintainer chose the more
  standard Conversation layout. Workbench's activity panel remains a candidate for a later desktop
  feature.
- **A custom font:** files in every build, a licence, and no Dynamic Type optical sizes. System fonts
  are a platform touch for free.
- **Tailwind's preflight in the transcript:** it would reset the react-native-web screens around it
  on desktop.
- **Styling libraries:** compared in [ADR 0007](../adr/0007-styling-approach.md#alternatives).

## 12. Open questions and task map

### 12.1 Open questions

Settled by the maintainer on 2026-12-09, on #3: the composer keeps its hairline (§7.1), and code
blocks keep Shiki's default light and dark themes (§6.9). Themes derived from the roles may come
later, as a task of their own.

Settled by [#45](https://github.com/AzaelCC/hermes-xolo/issues/45): **the mark as a vector**. The
bitmap was traced to `apps/app/assets/mark.svg`, which `Mark` draws and `pnpm icons:render`
rasterizes for the app icon, launch screen and window icon. No open questions remain.

### 12.2 Task map

Sliced into tasks under [#15](https://github.com/AzaelCC/hermes-xolo/issues/15) once this design is
Accepted:

| Task | Sections |
|---|---|
| 1. The design module: tokens, theme, transcript variables, desktop document styles, `expo-system-ui`, the contrast and theme tests, the lint rule against colour literals; and the demo host behind `EXPO_PUBLIC_XOLO_DEMO`, ported from the prototype, so screens can be checked without a Hermes Agent ([DESIGN.md](../DESIGN.md#checking-your-screen)) | §4, §5, §7, §10.1–§10.2 |
| 2. Icons and the components of §6.1–§6.7 and §6.10, with their tests | §6, §10.3 |
| 3. Restyle the Phase 0 screens on them: hosts, sign-in, add host, sessions and sidebar, session | §6, §8 |
| 4. The transcript's styling: user bubbles, the streamdown overrides, chips, the approval card, the status line | §6.9 |
| 5. The Electron keyboard walk, as a check | §7.4, §10.6 |
| 6. The app icon and launch screen from the mark, as a vector | §3.3 |

Sheets, dialogs and menus (§6.8) are built by the Phase 1 tasks that first need them.
