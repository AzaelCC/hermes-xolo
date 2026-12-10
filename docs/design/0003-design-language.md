# Design 0003: Design language

- **Status:** Accepted
- **Feature issue:** [#15](https://github.com/AzaelCC/hermes-xolo/issues/15)
- **PRD:** [0001](../prd/0001-chat.md), requirements R1–R7
- **Decisions:** [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md),
  [ADR 0008](../adr/0008-styling-approach.md)
- **From:** spike [#3](https://github.com/AzaelCC/hermes-xolo/issues/3). Its prototype is kept at
  the tag [`spike-3-prototype`](https://github.com/AzaelCC/hermes-xolo/tree/spike-3-prototype),
  with screenshots in `spike-3-screenshots/`. The branch `3-design-language-prototype` is deleted
  after this design merges.

Sections are numbered so tasks can point at them ("implement §6.4"). Once Implemented this document
is frozen; the current state of the system is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Context and goals

Phase 0 left visual design out on purpose
([design 0002 §1](0002-device-data-and-first-app.md#1-context-and-goals)). Its screens use
`StyleSheet.create` with hard-coded colours and sizes, and React Native's stock `Button`. Phase 1
makes chat pleasant to read ([ROADMAP.md › Phase 1](../ROADMAP.md#phase-1-chat)), and every Phase 1
screen is built on what this design sets out:

- what Xolo looks like;
- the tokens behind that look;
- the components screens are made of;
- how a screen uses them.

**Goals.**

- One set of tokens drives both the native screens and the transcript. The transcript is an Expo DOM
  component styled with Tailwind
  ([ADR 0005, Spike results item 5](../adr/0005-one-typescript-app-expo-and-electron.md#spike-results)).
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
- Room for Material You in Phase 3
  ([ROADMAP.md › Phase 3](../ROADMAP.md#phase-3-platform-strengths)) without restyling screens.

**Non-goals.**

- A theme or accent picker. Phase 1 follows the system's light or dark setting only.
- Material You's dynamic colour. It comes in Phase 3; §3.4 says where it plugs in.
- Custom fonts.
- The app icon and a brand mark.
- An icon set. The components that need icons name them, and the first task that needs one picks
  the source (§12.1).
- Restyling the screens. This design is sliced into tasks for that (§12.2).

## 2. Overview

```
 apps/app/src/design/
   tokens.ts ── palette ──▶ colour roles (light, dark) + scales (type, space, radius, elevation, motion, layout)
       │
   theme.tsx ── ThemeProvider: system scheme + font scale + reduce motion ──▶ Theme
                              │
                              ├──▶ useTheme(), useStyles(factory) ──▶ components ──▶ screens
                              │
                              └──▶ cssVariables(theme): --xolo-* custom properties
                                         ├──▶ DOM transcript ('use dom'): its Tailwind theme reads only --xolo-*
                                         └──▶ desktop: the document's :root, for the focus ring and color-scheme
```

The tokens are TypeScript. React Native reads them through a theme object. The transcript is DOM: it
reads them as CSS custom properties, which the native side passes in as a prop. Nothing else holds a
colour, a size or a duration.

The module lives in `apps/app/src/design/`, not in a package. It uses React Native, and packages are
platform-free (AGENTS.md › Rules). Only `apps/app` uses it: the desktop renderer is `apps/app`'s web
build.

## 3. Direction

Settled with the maintainer on 2026-12-09, as recorded on
[#3](https://github.com/AzaelCC/hermes-xolo/issues/3#issuecomment-7567074918).

### 3.1 A shared look with platform touches

Xolo has one visual identity on every platform: the same colour roles, type scale, spacing and
components. Where a platform has a strong convention for *how* something behaves, Xolo follows it:
navigation, the system font, hit targets, the back control, pull to refresh, switches. §3.3 lists
these touches. Anything not listed looks the same everywhere.

### 3.2 A calm, roomy reader

The reference feel is the ChatGPT and Claude apps: neutral surfaces, generous spacing, content first,
and one restrained accent. In practice:

1. **Content first.** The transcript is the screen. Chrome (bars, borders, labels) stays quiet: thin
   hairlines, secondary text, no heavy fills.
2. **One accent.** Jade (`accentFill`) marks four things: the one primary action on a screen, the
   send button, links and the focus ring. Nothing else is coloured, except danger and warning states.
3. **Flat.** Whitespace separates surfaces, plus a hairline where one is needed. Only what floats
   over content casts a shadow (§4.7): the composer, sheets, dialogs and menus.
4. **Roomy.** Body text is 16 dp on a 24 dp line. The reading column is at most 720 dp wide. Blocks
   in a reply are 16 dp apart.
5. **The agent's reply is not boxed.** A reply is prose on the canvas, across the full width of the
   column. The user's messages sit in a quiet bubble on the right (§6.9).

### 3.3 Platform touches

| Concern | iOS and iPadOS | Android | Desktop (Windows, macOS, Linux) |
|---|---|---|---|
| Font | SF Pro (system) | Roboto (system) | `system-ui`: SF on macOS, Segoe UI on Windows, the distribution's UI font on Linux |
| Monospace | Menlo | `monospace` | `ui-monospace`: SF Mono, Cascadia Code, Consolas, Liberation Mono |
| Hit target | 44 dp | 48 dp | 32 px, plus hover |
| Back control | Chevron plus the previous screen's name, in the accent; chevron only at accessibility text sizes | Arrow; the label is for screen readers only | Arrow; the label is for screen readers only |
| List screen title | Large title under the bar | In the bar | In the bar |
| Pull to refresh | Yes | Yes | No: a Refresh button instead, plus Mod+R from Phase 1's shortcuts |
| Switch | System `Switch`, track in `accentFill` | System `Switch`, track in `accentFill` | react-native-web's switch, same colours |
| Hover | n/a | n/a | Rows and quiet buttons fill with `surfacePressed` |
| Focus ring | System (hardware keyboard) | System (hardware keyboard) | §7.4 |
| Haptics | None in Phase 1 | None in Phase 1 | n/a |

A component chooses a touch with `Platform.OS` or the theme's `desktop` flag (§5.1). A screen never
chooses one, and nothing reads the user agent (AGENTS.md).

### 3.4 Room for Material You

In Phase 3, Material You takes the accent, and perhaps the surfaces, from the Android system palette.
The seam is the colour roles (§4.2). Components read roles, never the palette, so Phase 3 swaps
`colorRoles` on Android for values derived from the system's dynamic colours, and nothing else
changes.

That design has two constraints:

- The DOM transcript needs concrete colour strings, and a `PlatformColor` cannot cross into the
  WebView. Dynamic colours must therefore be read as values, through a native module.
- The derived roles must still pass the contrast test (§10.1).

## 4. Tokens

### 4.1 Layers and names

| Layer | What it holds | Who reads it |
|---|---|---|
| Palette (`palette`) | Raw colours: `neutral50` … `neutral950`, `jade50` … `jade950`, `red*`, `amber*` | Only `colorRoles`, never a component or a screen |
| Roles (`colorRoles.light`, `colorRoles.dark`) | What a colour is for: `canvas`, `textSecondary`, `accentFill` … | Components, and the transcript through `--xolo-color-*` |
| Scales (`typeScale`, `space`, `radius`, `elevation`, `motion`, `layout`) | Values that are the same in both schemes | Components, and the transcript through `--xolo-*` |

Names are camelCase in TypeScript. In CSS they are kebab-case, with a `--xolo-` prefix and the
layer: `textSecondary` becomes `--xolo-color-text-secondary`, and `space.lg` becomes
`--xolo-space-lg`.

Everything lives in `apps/app/src/design/tokens.ts`. A new role is added in one change to three
places: `tokens.ts`, the contrast rules (§10.1) and the transcript's Tailwind mapping (§5.4).

### 4.2 Colour roles

Values are sRGB hex. Light is the default. Dark is its own set of values, not an inversion.

| Role | Light | Dark | Use |
|---|---|---|---|
| `canvas` | `#FFFFFF` | `#111113` | The screen behind everything; the transcript |
| `surfaceSubtle` | `#F7F7F8` | `#18181B` | Quieter areas: the sidebar, the user's message, code blocks, info banners |
| `surfaceRaised` | `#FFFFFF` | `#202024` | What floats: the composer, sheets, dialogs, menus |
| `surfacePressed` | `#EFEFF1` | `#2A2A30` | A pressed or hovered row or quiet button; the secondary button's fill |
| `surfaceSelected` | `#E9F5F1` | `#06201A` | The selected row: the open session in the sidebar |
| `textPrimary` | `#18181B` | `#EDEDEF` | Body text, titles |
| `textSecondary` | `#55555E` | `#ABABB4` | Previews, hints, status lines |
| `textTertiary` | `#6B6B75` | `#8E8E98` | Placeholders, timestamps, the least important meta |
| `textAccent` | `#18735E` | `#73C5AD` | Links, quiet buttons, the iOS back control |
| `textOnAccent` | `#FFFFFF` | `#0A2620` | Text and glyphs on `accentFill` |
| `borderSubtle` | `#E3E3E7` | `#2A2A30` | Hairlines between rows and around cards and code blocks (decorative) |
| `borderControl` | `#8A8A94` | `#6B6B75` | The edge of a control the user must find: text fields, the switch's off track |
| `accentFill` | `#18735E` | `#4BB094` | The primary button, the send button |
| `accentFillPressed` | `#125C4B` | `#73C5AD` | The same, pressed or hovered |
| `focusRing` | `#239076` | `#73C5AD` | The keyboard focus ring; a focused field's border |
| `dangerText` | `#C2281C` | `#FDA29B` | Errors, destructive actions |
| `dangerSurface` | `#FEF3F2` | `#2B1210` | The danger banner and the danger button |
| `warningText` | `#8A5800` | `#F5C451` | Warnings: sign in again, plain HTTP |
| `warningSurface` | `#FFF7E6` | `#2A200C` | The warning banner |

In dark, `accentFill` is lighter than in light and carries dark text. White text cannot reach 4.5:1
on a jade dark enough for a dark canvas while that jade still reads as an accent.

### 4.3 Contrast

Every pair below meets its ratio, and a unit test checks them (§10.1). For each rule, the table gives
the lowest ratio measured.

| Foreground | On | Needs | Light, lowest | Dark, lowest |
|---|---|---|---|---|
| `textPrimary` | every surface, and `borderSubtle` as the secondary button's pressed fill (§6.2) | 4.5 | 13.8 (`borderSubtle`) | 12.2 (`surfacePressed`, `borderSubtle`) |
| `textSecondary` | every surface | 4.5 | 6.4 (`surfacePressed`) | 6.3 (`surfacePressed`) |
| `textTertiary` | `canvas`, `surfaceSubtle`, `surfaceRaised` | 4.5 | 4.9 (`surfaceSubtle`) | 5.0 (`surfaceRaised`) |
| `textAccent` | `canvas`, `surfaceSubtle`, `surfaceRaised`, `surfaceSelected`, `surfacePressed` | 4.5 | 5.0 (`surfacePressed`) | 7.0 (`surfacePressed`) |
| `textOnAccent` | `accentFill`, `accentFillPressed` | 4.5 | 5.8 | 6.1 |
| `dangerText` | `canvas`, `dangerSurface`, `surfaceRaised`, `surfacePressed` | 4.5 | 5.1 (`surfacePressed`) | 7.4 (`surfacePressed`) |
| `warningText` | `canvas`, `warningSurface`, `surfaceRaised` | 4.5 | 5.7 | 9.8 |
| `borderControl` | `canvas`, `surfaceSubtle`, `surfaceRaised` | 3 | 3.2 (`surfaceSubtle`) | 3.1 (`surfaceRaised`) |
| `accentFill` | `canvas`, `surfaceSubtle`, `surfaceRaised` | 3 | 5.8 | 7.1 |
| `focusRing` | every surface it can sit on | 3 | 3.5 (`surfaceSelected`) | 8.0 (`surfaceRaised`) |

`textTertiary` never goes on `surfacePressed` or `surfaceSelected`: it would fall below 4.5:1 there
(4.4 in dark on `surfacePressed`). Where meta sits on a row that is pressed, hovered or selected, it
turns `textSecondary` (§6.4). The one exception is the glyph of a disabled control, such as the
composer's send button when there is nothing to send (§6.10), which the exemption below covers.

Disabled controls are exempt (WCAG 1.4.3). They are drawn at 45% opacity as a whole (§6.2).

Highlighted code uses Shiki's `github-light` and `github-dark` themes, which streamdown ships with.
Their contrast is set by those themes, not by Xolo. A later task may swap them for themes derived
from Xolo's roles.

### 4.4 Type

System fonts only (§3.3), in three weights that every system font has: 400, 500 and 600.

| Style | Size / line, dp | Weight | Use |
|---|---|---|---|
| `largeTitle` | 28 / 34 | 600 | A list screen's title on iOS |
| `title` | 20 / 26 | 600 | The bar's title; section titles in sheets |
| `body` | 16 / 24 | 400 | The transcript, rows, fields, the composer |
| `bodyStrong` | 16 / 24 | 600 | A row's title; a heading inside a form |
| `label` | 15 / 20 | 500 | Buttons, field labels |
| `small` | 14 / 20 | 400 | Previews, hints, banners, field errors |
| `caption` | 12 / 16 | 400 | Timestamps; the status under a message |
| `code` | 14 / 21 | 400, monospace | Code, in the transcript and anywhere else |

These sizes are at the default system text size and scale with it (§7.2).

In the transcript, Markdown headings use `title` for `h1` and `bodyStrong` for `h2` to `h4`. A reply
is a document inside a conversation, so its headings stay smaller than the screen's.

### 4.5 Space

A 4 dp grid:

| Step | `xxs` | `xs` | `sm` | `md` | `lg` | `xl` | `xxl` | `xxxl` |
|---|---|---|---|---|---|---|---|---|
| dp | 2 | 4 | 8 | 12 | 16 | 24 | 32 | 48 |

- Screen padding is `lg`.
- Unrelated blocks are `lg` apart; related ones `sm`.
- Turns in the transcript are `xl` apart.

### 4.6 Radius

| Step | dp | Use |
|---|---|---|
| `sm` | 6 | Inline code, small chips |
| `md` | 10 | Buttons, fields, rows |
| `lg` | 14 | Banners, cards |
| `xl` | 20 | The composer, the user's bubble, code blocks, sheets |
| `full` | 999 | Round buttons, avatars |

### 4.7 Elevation

Surfaces are flat by default, with two levels above that. Both are CSS box shadows, which React
Native 0.88 draws on every platform through `boxShadow`:

| Level | Value | Use |
|---|---|---|
| `flat` | none | Everything on the canvas |
| `raised` | `0 1px 2px rgba(0,0,0,.06), 0 2px 8px rgba(0,0,0,.06)` | The composer |
| `overlay` | `0 4px 12px rgba(0,0,0,.10), 0 16px 40px rgba(0,0,0,.14)` | Sheets, dialogs, menus |

In dark, shadows barely show. The lighter `surfaceRaised` and a `borderSubtle` hairline carry the
separation instead.

### 4.8 Motion

| Token | Value | Use |
|---|---|---|
| `fast` | 100 ms | Pressed and hover feedback, focus |
| `base` | 200 ms | A row expanding, a banner appearing |
| `slow` | 300 ms | A sheet opening |
| `easing` | `cubic-bezier(0.2, 0, 0, 1)` | All of the above |

Motion follows state and never delays it: a press paints in the same frame, and only the return
eases. When the system asks to reduce motion, the theme's durations are 0 and the transcript's CSS
stops animations (§7.5).

### 4.9 Layout

| Token | Value | Use |
|---|---|---|
| `readingWidth` | 720 | The transcript and composer column, and list screens |
| `formWidth` | 560 | Forms: add host, sign in |
| `sidebarWidth` | 300 | The session list beside the session |
| `wideBreakpoint` | 768 | From this window width, the session list stays beside the session (PRD R58) |
| `hitTarget` | 44 iOS, 48 Android, 32 desktop | The minimum height of anything pressable |

## 5. Styling approach

[ADR 0008](../adr/0008-styling-approach.md) decides this:

- the screens use React Native's `StyleSheet` with a typed theme module;
- the DOM transcript uses Tailwind, which reads the same tokens as CSS variables.

### 5.1 The theme

`buildTheme(scheme, fontScale, reduceMotion)` turns the tokens into a `Theme`:

```ts
export interface Theme {
  scheme: 'light' | 'dark'
  colors: ColorRoles                       // §4.2, for this scheme
  type: Record<TypeStyle, TextStyle>       // §4.4, at the default text size (§7.2)
  fontScale: number                        // the system text size; 1 is the default
  space; radius; elevation; layout         // §4.5–§4.9, as in tokens.ts
  motion: { fast; base; slow; easing }     // durations are 0 under reduce motion
  desktop: boolean                         // Platform.OS === 'web': the Electron renderer
  hitTarget: number                        // §4.9, for this platform
  reduceMotion: boolean
}
```

`ThemeProvider` sits once at the root (`app/_layout.tsx`). It reads:

- `useColorScheme()`;
- `useWindowDimensions().fontScale`;
- `AccessibilityInfo`'s reduce-motion setting, and its change event.

It memoises the theme on those three. All of them can change while the app runs, and the theme
follows, without a restart (R2). On desktop the provider also writes the CSS variables (§5.4) and
`color-scheme` to the document's root, for the focus ring (§7.4).

The root also sets the native window's background to `canvas` with `expo-system-ui`. This does two
things:

- no white shows behind screens during transitions in dark mode;
- `userInterfaceStyle: "automatic"` takes effect on Android, which it does only with that package
  installed.

### 5.2 How components read the theme

```ts
import { StyleSheet } from 'react-native'
import { useStyles, useTheme, type Theme } from '../design/theme'

export function SessionRow(props: Props) {
  const styles = useStyles(makeStyles)          // memoised per theme
  const theme = useTheme()                      // for values a style cannot carry (placeholderTextColor…)
  …
}

const makeStyles = (t: Theme) => StyleSheet.create({   // module level: one function, stable identity
  row: { paddingVertical: t.space.md, borderRadius: t.radius.md },
  title: { ...t.type.bodyStrong, color: t.colors.textPrimary },
})
```

The factory is defined at module level, so `useStyles` memoises on the theme alone. Styles that
depend on state (pressed, focused) are either picked from precomputed entries of the same sheet, or
built in `Pressable`'s style callback from theme values.

### 5.3 Rules

1. A screen uses components (§6) and the theme. It never writes a colour, font size, font family,
   spacing or radius as a literal. Layout-only values (`flex: 1`, `flexDirection`, percentages) are
   fine.
2. A component reads roles, never `palette`.
3. A platform touch (§3.3) lives in a component and is chosen by `Platform.OS` or `theme.desktop`.
4. Text styles come from `theme.type`. No fixed `height` on anything that holds text: use
   `minHeight` (§7.2).
5. An ESLint rule in `apps/app` enforces rule 1 for colours: it fails on a hex, `rgb(` or `hsl(`
   string outside `src/design/` (§12.2, task 1).

### 5.4 The DOM transcript

The transcript is one Expo DOM component (ADR 0005). Its native half passes the theme in:

```tsx
<TranscriptDom
  items={items}
  vars={cssVariables(theme)}        // Record<`--xolo-${string}`, string>
  scheme={theme.scheme}             // sets class "dark" for Tailwind's dark: variant
  native={Platform.OS !== 'web'}    // in the WebView the component owns the document
/>
```

The DOM component sets `vars` as the inline style of its root element, and sets the class `dark`
when the scheme is dark. A theme change is a prop change, so the transcript re-renders with the new
values. It does not rely on `prefers-color-scheme` inside the WebView.

On iOS, the component also sets the document's root font size to `16px × fontScale`, because
WKWebView does not follow the system text size. On Android it leaves the root at 16px: Android's
WebView applies the system scale itself (`textZoom`), and setting it as well doubles the text
(§7.2). On desktop the font scale is 1.

`cssVariables` produces these from the theme:

| Variables | From |
|---|---|
| `--xolo-color-<role>` | Every colour role, for the current scheme |
| `--xolo-text-<style>`, `--xolo-leading-<style>`, `--xolo-weight-<style>` | The type scale: sizes in `rem`, line heights unitless |
| `--xolo-font-text`, `--xolo-font-mono` | The CSS font stacks of §3.3 |
| `--xolo-space-<step>`, `--xolo-radius-<step>` | §4.5 in `rem`, §4.6 in `px` |
| `--xolo-shadow-raised`, `--xolo-shadow-overlay` | §4.7 |
| `--xolo-duration-fast`, `--xolo-duration-base`, `--xolo-easing` | §4.8; durations are 0 under reduce motion |
| `--xolo-reading-width`, `--xolo-root-size` | §4.9; the root font size (scaled on iOS only) |

The transcript's stylesheet is Tailwind 4, compiled by Metro through PostCSS (`@tailwindcss/postcss`,
configured in `apps/app/postcss.config.mjs`). It holds no values of its own. An `@theme inline`
block maps Tailwind's colour names to the variables, covering both Xolo's names and the shadcn names
that streamdown's own classes use:

| Tailwind colour | Variable |
|---|---|
| `canvas`, `background` | `--xolo-color-canvas` |
| `subtle`, `muted`, `sidebar` | `--xolo-color-surface-subtle` |
| `raised` | `--xolo-color-surface-raised` |
| `primary-text`, `foreground` | `--xolo-color-text-primary` |
| `secondary`, `muted-foreground` | `--xolo-color-text-secondary` |
| `tertiary` | `--xolo-color-text-tertiary` |
| `link` | `--xolo-color-text-accent` |
| `hairline`, `border` | `--xolo-color-border-subtle` |
| `primary` | `--xolo-color-accent-fill` |
| `primary-foreground` | `--xolo-color-text-on-accent` |
| `focus` | `--xolo-color-focus-ring` |
| `danger`, `danger-surface` | `--xolo-color-danger-text`, `--xolo-color-danger-surface` |

The same block maps fonts, text sizes and radii, each to its variable:

- fonts: `font-sans`, `font-mono`;
- text sizes: `text-body`, `text-small`, `text-caption`, `text-code`;
- radii: `rounded-sm` to `rounded-xl`.

`@source` lists the `dist` folders of streamdown and `@streamdown/code`, so their classes are
generated.

**No preflight.** On desktop, the DOM component renders inline, in the same document as the
react-native-web screens, so Tailwind's global reset would restyle them. The stylesheet imports only
`tailwindcss/theme.css` and `tailwindcss/utilities.css`, plus a reset scoped to `.xolo-transcript`.
The scoped reset covers:

- box sizing;
- block margins;
- `button`, reset to transparent. streamdown's copy, download and link-safety controls are
  `<button>`s, and without this they wear the browser's default button style.

**Dark variant.** `@custom-variant dark (&:where(.dark, .dark *))`. streamdown's and Shiki's `dark:`
classes then follow the class the native theme sets.

### 5.5 Desktop document styles

`src/design/desktop.css` holds what React Native styles cannot express:

- the `:focus-visible` ring (§7.4);
- the reduce-motion rule (§7.5).

It reads the variables the theme provider writes to `:root`. Only the web build imports it, through
`document-theme.web.ts`.

## 6. Components

The components live in `apps/app/src/design/components.tsx`, split into files as it grows. A call
site picks a variant, a tone or a size, never a colour. Each component's accessible role and name
are part of its contract.

The states, used throughout this section:

- **pressed**: touch or click held;
- **hovered**: desktop only;
- **focused**: keyboard focus (§7.4);
- **disabled**;
- **error**;
- **selected**;
- **busy**.

Components marked *prototyped* exist in the spike's prototype. The rest are specified here for the
Phase 1 tasks that build them.

### 6.1 Screen and bar (prototyped)

`<Screen title back? actions? largeTitle? width? scroll? refresh? surface?>`

- **Bar:** 52 dp tall (48 on desktop), `canvas` fill, `borderSubtle` hairline below.
  - The back control (§3.3) is on the left, with the title next to it in `title`, one line with an
    ellipsis.
  - Actions are on the right, centred vertically.
  - Bar text stops growing at twice the default size (§7.2).
- **Large title** (iOS list screens): `largeTitle`, under the bar, scrolling with the content.
- **Content:** a column of the chosen `width` (`reading` 720, `form` 560 or `full`), centred and
  padded `lg`, with children `lg` apart. `scroll={false}` is for screens that manage their own
  scrolling, such as the session.
- **Refresh:** pull to refresh on mobile, tinted `textSecondary`.
- **Surface:** `canvas`, or `subtle` when the session list is the sidebar.
- **A11y:** the title has the `header` role. The back control is a button named by its label.

### 6.2 Button (prototyped)

`<Button title variant? disabled? accessibilityLabel? />` has four variants:

| Variant | Fill | Text | Pressed or hovered | Use |
|---|---|---|---|---|
| `primary` | `accentFill` | `textOnAccent` | `accentFillPressed` | The one main action of a screen: Save host, Sign in, Allow once |
| `secondary` | `surfacePressed` | `textPrimary` | `borderSubtle` | Other actions: Add custom header, Retry |
| `quiet` | none | `textAccent` | `surfacePressed` | Low-weight actions in bars, banners and lists: Refresh, Cancel |
| `danger` | `dangerSurface` | `dangerText` | `surfacePressed` | Destructive actions: Delete, Remove header, Deny |

Every variant:

- is at least the platform's hit target tall;
- has `lg` × `sm` padding and an `md` radius;
- sets its label in `label`.

States:

- **Disabled:** 45% opacity, not focusable, `accessibilityState.disabled`.
- **Busy:** the label says what is happening ("Saving…") and the button is disabled.
- **Focused:** the focus ring (§7.4).

A button sizes to its label. A container that wants it full width says so.

### 6.3 Icon button

A round or square button holding one icon: send, stop, attach, menu, close.

- It is drawn at 36 dp, with a `hitSlop` that brings it up to the hit target.
- Variants are as in §6.2: `primary` for send, `quiet` for the rest.
- It must have an `accessibilityLabel`. The icon is hidden from screen readers.
- The icon does not scale with the system text size (§7.2).

The prototype's send button is an icon button with a text glyph standing in for the icon (§12.1).

### 6.4 List row (prototyped)

`<ListRow title subtitle? meta? selected? onPress />` is the session list's row, and the row for any
other navigable list.

- **Title** in `bodyStrong`, one line.
- **Meta** on the title's baseline, in `caption` `textTertiary` (`textSecondary` while the row is
  pressed, hovered or selected, §4.3): a relative time ("now", "5 min",
  "3 h", "2 d", then the date).
- **Subtitle** (the preview) in `small` `textSecondary`, at most two lines.
- Padding `md`, radius `md`, rows `xxs` apart, no dividers.
- **Pressed or hovered:** `surfacePressed`.
- **Selected** (the open session in the sidebar): `surfaceSelected`, plus
  `accessibilityState.selected`.
- **Focused:** the focus ring.
- **Running** (R11): a small `accentFill` dot before the meta, and the meta reads "Running".
- **Row menu** (rename, archive, delete: R13–R15):
  - on mobile, a long press;
  - on desktop, a context menu, and a trailing `quiet` icon button shown on hover or focus.
- **A11y:** a button named by the title, with the preview as its hint.

### 6.5 Text field (prototyped)

`<TextField label hint? error? …TextInputProps />`

- **Label** above the input, in `label` `textPrimary`.
- **Input** in `body` on a `canvas` fill, with a 1 dp `borderControl` border and an `md` radius, at
  least the hit target tall. A single-line input sets no `lineHeight` (§7.2).
- **Hint or error** below the input, in `small`.

States:

- **Focused:** the border turns `focusRing`, and a second pixel is drawn as a 1 dp shadow so the
  text does not move. This is the field's focus indicator on every platform, so the desktop focus
  ring is not drawn on fields.
- **Error:** a `dangerText` border, with the message below it, announced politely. The message
  replaces the hint.
- **Disabled:** `surfaceSubtle` fill and `textSecondary` text.

The placeholder is `textTertiary` and the selection `accentFill`. Secret values, such as header
values and tokens, use `secureTextEntry`; design 0001 §8 is unchanged.

**A11y:** named by its label, with the hint or error as its accessibility hint.

### 6.6 Switch row (prototyped)

`<SwitchRow label value onValueChange disabled? />`

- The label in `body` on the left, the system switch on the right.
- The row is at least the hit target tall.
- The track is `accentFill` when on and `borderControl` when off. `borderControl` is 3:1, so the off
  state is easy to find.
- Named by its label.

### 6.7 Banner and notice (prototyped)

`<Banner tone message>{actions}</Banner>` has three tones:

| Tone | Surface | Text |
|---|---|---|
| `info` | `surfaceSubtle` | `textPrimary` |
| `warning` | `warningSurface` | `warningText` |
| `danger` | `dangerSurface` | `dangerText` |

- Radius `lg`, padding `lg` × `md`, the message in `small`.
- Actions are `quiet` buttons, or a `primary` button for the one way forward. They wrap under the
  message on narrow screens.
- A banner is announced politely. A `danger` banner has the `alert` role.

`<Notice>` is a danger banner without actions, for inline errors.

The connection bar (R61) is a banner: `info` while connecting or reconnecting, `warning` when the
user must sign in again.

### 6.8 Sheet, dialog and menu

**Sheet.** On mobile, for short tasks and pickers such as the model picker and rename.

- `surfaceRaised`, `overlay` elevation, an `xl` radius at the top, and a grabber.
- A scrim of `black` at 40% (60% in dark).
- It opens in `slow`. Dragging down, tapping the scrim or the back gesture dismisses it.

**Dialog.** For confirmations such as deleting a session or "Always allow".

- Centred, at most 480 dp wide, `surfaceRaised`, radius `xl`, `overlay` elevation, and the same scrim
  as a sheet.
- The title is in `title` and the body in `body`.
- Actions sit at the bottom right: the safe action `secondary`, the confirming action `primary`, or
  `danger` when it destroys something.

On iPad and desktop, sheets are shown as dialogs.

**Menu.** A row's actions on desktop.

- `surfaceRaised`, radius `md`, `overlay` elevation.
- Items are at least the hit target tall, with `surfacePressed` under the pointer or focus.
- Destructive items are `dangerText`.

**A11y and keyboard**, for all three:

- Focus moves into the sheet, dialog or menu when it opens, and returns to the control that opened
  it when it closes.
- Tab stays inside it.
- Escape closes it: one Escape, one thing (PRD R60).
- A dialog that confirms a destructive action has the `alert` role.

### 6.9 The transcript (DOM, partly prototyped)

Inside the reading column, turns are `xl` apart, in `body`.

- **User message** *(prototyped)*: on the right, at most 85% of the column, `surfaceSubtle`, radius
  `xl`, padding `lg` × `md`, the text as typed (pre-wrapped). Its status ("Sending…",
  "Not sent.") goes below it in `caption` `textTertiary`.
- **Agent reply** *(prototyped)*: prose on the canvas across the full column, rendered by
  streamdown, with its blocks `lg` apart. Links are `textAccent` and underlined. Inline code is
  `code` at 0.875 em on `surfaceSubtle`, radius `sm`.
- **Code block** *(prototyped)*:
  - streamdown's frame, on `surfaceSubtle` (`sidebar`), with a `borderSubtle` edge and an `xl`
    radius;
  - the frame's header holds the language and the copy and download buttons, in `textSecondary`;
  - the code sits on `canvas` in `code`, highlighted by Shiki.
- **Table** *(prototyped)*: the same frame as a code block, with the header row on `surfaceSubtle`
  and cells separated by `borderSubtle`.
- **Notice** (a gap, a reconnect): centred, `small`, `textSecondary`.
- **Thinking block** (R32): a disclosure row reading "Thinking", in `small` `textSecondary`, with a
  chevron. The content goes below it in `small` `textSecondary`, with a `borderSubtle` rule on its
  left.
- **Tool row** (R29–R31): one line in `small`:
  - a state glyph for running, done, or failed (in `dangerText`);
  - the tool's name in `textPrimary`;
  - its summary in `textSecondary`.

  It fills `surfacePressed` on hover. Opening it shows the arguments and output in a code block.
- **Working line** (R34): below the turn, in `small` `textSecondary`:
  "Working · 12 s · <the host's status>".
- **Approval and question cards** (R40–R45):
  - `surfaceRaised`, a `borderSubtle` hairline, radius `lg`, `raised` elevation;
  - the question in `bodyStrong`, and the command or details in a code block;
  - actions as buttons (§6.2): Allow once is `primary`; Always allow is `secondary` and asks for
    confirmation (R41); Deny is `danger`;
  - once answered, the card collapses to one line in `textSecondary` saying what was answered.
- **A11y:**
  - the transcript has the `log` role;
  - a reply is announced once it is complete (R5), not while it streams;
  - every control inside it is a focusable `button` or `a` with the focus ring.

The DOM transcript draws its buttons and links with its own CSS, not with §6.2, but from the same
roles.

### 6.10 Composer (prototyped)

A card docked at the bottom of the reading column:

- `surfaceRaised`, a 1 dp `borderSubtle`, radius `xl`, `raised` elevation;
- padding `lg` on the left and `sm` elsewhere;
- inside: the text input, in `body`, which grows with its text to 8 lines and then scrolls (R46);
- on the right: the send icon button (§6.3), `primary` and round.

The 8-line limit is layout, which does not scale with the text, so it is computed from the scaled
line height.

States:

- **Empty or not sendable:** the send button is `surfacePressed` with a `textTertiary` glyph, and
  disabled.
- **Focused:** the card's border turns `focusRing`, with a second pixel, as for a text field (§6.5).
- **Running** (R47–R50): the send button becomes Stop (`secondary`, a square glyph). Steer and queue
  (R48, R49) are a row of `quiet` buttons above the input.
- **Attachments** (R54): thumbnails or file chips above the input, inside the card, each with a
  remove icon button.
- **Model and effort** (R51, R52): a `quiet` button under the input, showing the model's name. It
  opens a sheet or a menu (§6.8).

**A11y:** the input is named "Message", the send button "Send" and the stop button "Stop".

## 7. Accessibility

### 7.1 Contrast

The roles of §4.2 meet WCAG 2.2 AA in both themes, as §4.3 lists, and a unit test keeps them there
(§10.1). Text only goes on the surfaces its rule allows.

Information is never carried by colour alone. A failed tool row also says "Failed", and a selected
row is also marked `selected` for screen readers.

### 7.2 Text size

- **React Native scales line heights itself.** It scales `lineHeight` along with `fontSize` on iOS
  (`RCTAttributedTextUtils.mm`) and on Android (`TextAttributes.kt`). Theme styles therefore hold
  default-size values, and nothing multiplies a text style by the font scale. The prototype did,
  and at the largest size every line was about three times too tall (§10.5).
- **Layout values do not scale.** A layout value derived from text, such as the composer's height
  limit, is multiplied by `theme.fontScale`.
- **No fixed heights on text.** Nothing that holds text has a fixed `height`, only `minHeight` and
  padding. `numberOfLines` is used only where an ellipsis is meaningful (a row's title and preview),
  never on body text or messages.
- **Single-line inputs set no `lineHeight`.** On iOS, a `lineHeight` on a single-line `TextInput`
  pushes the text to the bottom of the box.
- **Body text has no cap.** The PRD asks for at least 200%, and the system's largest accessibility
  sizes go beyond that. Bar titles, the large title and the back control stop at 2×
  (`maxFontSizeMultiplier`), as system bars do. At accessibility sizes, iOS's back control drops its
  label (§3.3).
- **Icons do not scale** (`allowFontScaling={false}`). They sit in fixed hit targets.
- **The DOM transcript scales too, differently per platform.** It sizes in `rem`.
  - On iOS, WKWebView ignores the system text size, so its root font size is `16px × fontScale`
    (§5.4), set by the native side on every theme change.
  - On Android, the root stays at 16px. The WebView already applies the system scale (`textZoom`);
    scaling the root as well doubled the text in the spike (ADR 0008, Spike results item 3).
    `textZoom` is linear while Android scales native text non-linearly, so at 200% the
    transcript's body is a little larger than native body text. That is accepted.
- **Desktop zooms instead.** The window zoom (Mod+= and Mod+-, R4) scales everything, the transcript
  included, and the font scale stays 1.

### 7.3 Screen readers

- Every pressable has an `accessibilityRole` and a name. The name is the visible label, or an
  `accessibilityLabel` when the label is an icon or abbreviated ("New" is named "New session").
- Headers have the `header` role.
- State goes in `accessibilityState` (disabled, selected, busy), not only in the look.
- Banners are polite live regions. Danger banners and field errors are announced.
- Decorative glyphs are hidden.

### 7.4 Keyboard and focus on desktop

- Every control is reachable with Tab, in visual order, and works with Enter or Space.
- The focus ring is a 2 px `focusRing` outline, offset 2 px.
  - It shows on `:focus-visible` only, so a mouse click does not show it (`desktop.css`).
  - CSS draws it on every focusable element of the screens, and with the same values in the
    transcript.
- Text fields and the composer show focus with their border instead (§6.5, §6.10) and draw no ring.
- Dialogs, sheets and menus trap focus and return it when they close (§6.8).

### 7.5 Motion

- When the system asks to reduce motion, `theme.motion` durations are 0, so native animations built
  on them stop.
- In the transcript and the desktop document, a `prefers-reduced-motion: reduce` rule stops CSS
  animations and transitions, streamdown's streaming fade included.
- Fades used for state changes may stay. Nothing slides or scales.

## 8. How a screen uses the design language

A screen composes §6's components, and reads the theme only for layout between them:

```tsx
export function SessionsScreen({ host, … }: Props) {
  const theme = useTheme()
  …
  return (
    <Screen
      title={host.displayName}
      largeTitle
      back={{ label: 'Hosts', onPress: onBack }}
      actions={<Button variant="primary" title="New" accessibilityLabel="New session" onPress={create} />}
      refresh={{ refreshing, onRefresh }}
    >
      <ConnectionBanner hostId={host.id} onSignIn={onSignIn} />
      <View style={{ gap: theme.space.xxs }}>
        {rows.map(row => <ListRow key={row.sessionId} title={row.title} subtitle={row.preview} meta={age(row.updatedAt)} onPress={…} />)}
      </View>
    </Screen>
  )
}
```

A screen that needs something §6 lacks adds it to the components module, with its states and tests,
rather than styling it in place. Reviewers check the rules in §5.3.

Screen tests render inside `ThemeProvider` and the stores' provider, and find controls by role and
name, as they do today. In Vitest, the DOM transcript is replaced by a stand-in that draws its items
as native text (`src/testing/transcript-dom-stub.tsx`, aliased in `vitest.config.mts`): the DOM
component needs a WebView or a browser.

## 9. Security and privacy

The design language holds no secrets and adds no network access.

- Fonts are the system's. Nothing is downloaded, and the desktop Content-Security-Policy is
  unchanged.
- The DOM transcript receives the items it already showed and the theme's variables. No secret
  crosses into the WebView (design 0001 §8).

## 10. Testing

1. **Contrast** (`src/design/tokens.test.ts`): every rule of §4.3, in both schemes, computed with
   WCAG 2.2's formula. A new role adds its rules.
2. **Theme** (`theme.test.tsx`):
   - text styles are not multiplied by the font scale;
   - reduce motion zeroes the durations;
   - the provider follows a scheme change without remounting;
   - `cssVariables` emits a variable for every role and every scale.
3. **Components:** React Native Testing Library, for each component: its role, its name, its
   `accessibilityState` for disabled, selected and busy, and that pressing a disabled control does
   nothing.
4. **Screens:** the existing screen tests, rendered inside `ThemeProvider`.
5. **On devices:** every PR that restyles a screen puts screenshots in its description, in light and
   dark, on iPhone or iPad, Android and Electron, and on iOS and Android also at the largest text
   size. The spike found its line-height bug only this way.
6. **Desktop keyboard:** a scripted Tab walk in Electron that records, at every stop, the element's
   name and whether a focus indicator is drawn. The spike ran one; making it a check is task 5 in
   §12.2.

## 11. Alternatives considered

- **One Xolo look with no platform touches**, or **each platform's own look** (UIKit on iOS,
  Material on Android, Fluent on Windows): the maintainer chose a shared look with touches (§3.1). A
  per-platform look would also have meant three component sets.
- **A custom font** would add files to every build and a licence, and would not follow Dynamic
  Type's optical sizes. System fonts read as native on each platform, which is a platform touch for
  free.
- **Tailwind's preflight in the transcript** would reset the react-native-web screens around it on
  desktop (§5.4).
- **Letting the WebView follow `prefers-color-scheme`**: that only follows the system setting, so it
  could not follow a scheme Xolo forces, and Android WebViews report it only under some conditions.
  Passing the scheme and the values as props works the same everywhere.
- **The styling libraries** (NativeWind, Unistyles, Tamagui) are compared in
  [ADR 0008](../adr/0008-styling-approach.md#alternatives).

## 12. Open questions and task map

### 12.1 Open questions

1. **Icons.** Phase 1 needs a handful: send, stop, attach, menu, close, chevron, and the tool
   states. The first task that needs them picks the source, preferring SVG components (for example
   Lucide, ISC licence) over an icon font, and records the choice in this design. Until then, text
   glyphs stand in.
2. **The accent.** This design proposes jade, which passes the contrast checks. If the maintainer
   prefers another hue, the change is to `palette` and the roles' values, and the contrast test says
   whether the new values pass.
3. **Code themes.** Phase 1 uses Shiki's `github-light` and `github-dark`. Themes derived from
   Xolo's roles are possible later.

### 12.2 Task map

Sliced into tasks under [#15](https://github.com/AzaelCC/hermes-xolo/issues/15) once this design is
Accepted:

| Task | Sections |
|---|---|
| 1. The design module: tokens, theme, `cssVariables`, desktop document styles, the Android plumbing (`expo-system-ui`), the contrast and theme tests, and the ESLint rule against colour literals | §4, §5.1–§5.3, §5.5, §7, §10.1–§10.2 |
| 2. The components of §6.1–§6.7 and §6.10, with their tests | §6, §10.3 |
| 3. Restyle the Phase 0 screens on those components: hosts, sign-in, add host, sessions, session | §8 |
| 4. The transcript's styling: Tailwind through PostCSS, the `@theme` mapping, the scoped reset, the theme props. Done together with the transcript's own design and task | §5.4, §6.9 |
| 5. The Electron keyboard walk, as a check | §7.4, §10.6 |

Sheets, dialogs and menus (§6.8), and the chat pieces the prototype did not build (§6.9, §6.10), are
built to this design by the Phase 1 tasks that first need them.
