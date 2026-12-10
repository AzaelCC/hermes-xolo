# ADR 0008: Style screens with StyleSheet and a typed theme, and the transcript with Tailwind on the same tokens

- **Status:** Proposed
- **Date:** 2026-12-09

## Context

Phase 1 restyles every screen ([PRD 0001](../prd/0001-chat.md) R1–R7) on a design language
([design 0003](../design/0003-design-language.md)). Once screens pile up on a styling approach,
changing it is costly, so the approach is decided here.

The constraints:

- **The transcript is an Expo DOM component** (`'use dom'`, [ADR 0005](0005-one-typescript-app-expo-and-electron.md)).
  It renders Markdown with streamdown, which is styled with Tailwind classes. The transcript and the
  native screens must share one set of tokens.
- **It must run on every target:** iOS, Android, and react-native-web inside Electron, with Metro,
  in `pnpm bundle`, and on Expo SDK 58 with React Native 0.88 (new architecture only).
- **AGENTS.md's rules apply:** strict TypeScript, no shadowed names, no platform detection from the
  user agent, and Expo packages added with `expo install`.
- **Light and dark follow the system without a restart.** Text follows the system size. The desktop
  has keyboard focus rings.
- **Material You arrives in Phase 3** and must be able to replace the colour values without touching
  screens.

The options, as published on 2026-12-09:

| Option | Version | Status | What it needs |
|---|---|---|---|
| `StyleSheet` plus a theme module | React Native 0.88 | Part of React Native | Nothing |
| NativeWind | 4.2.7 | Stable, but on Tailwind 3 (`react-native-css-interop`) | Babel and Metro plugins |
| NativeWind | 5.0.0-rc.2 | Release candidate since 2026-11, on Tailwind 4 with `react-native-css` 4.0.0-rc.1 | Babel and Metro plugins |
| Unistyles | 3.9.1 | Stable | `react-native-nitro-modules`, Reanimated, `react-native-edge-to-edge`, a Babel plugin; new architecture only |
| Tamagui | 3.3.3 | Stable | Its own primitives, themes and an optional compiler |

### Spike results

From spike [#3](https://github.com/AzaelCC/hermes-xolo/issues/3), run on 2026-12-09, the day the
maintainer set the direction.

The prototype restyled three screens with `StyleSheet` and a theme module: the session list, the
session (transcript and composer), and add host. It is kept at the tag
[`spike-3-prototype`](https://github.com/AzaelCC/hermes-xolo/tree/spike-3-prototype), with its
screenshots in `spike-3-screenshots/`. A demo host (`EXPO_PUBLIC_XOLO_DEMO=1`) shows the screens
without a Hermes Agent.

It ran as release builds on three targets:

- the iPhone 17 simulator (iOS 27);
- the Android emulator (API 37);
- Electron 45 on macOS.

No physical phone was used. No runner-up was prototyped (see Alternatives).

**Verdict: every item passes, one of them partially.** Each run turned up something that changed
the design, recorded under the item where it was found.

1. **One set of tokens drives the native screens and the DOM transcript: pass.**
   - The method: change the light `canvas` token, then read computed colours in Electron. The
     transcript's background and the native screen's background both became `rgb(255, 241, 214)`,
     and reverting the token restored both.
   - Why it works: the transcript's Tailwind 4 theme holds no values. It maps Tailwind's names,
     including the shadcn names streamdown uses, to `--xolo-*` variables, which the native side
     passes in as a prop.
   - Tailwind compiles under Metro through `@tailwindcss/postcss`, both for the DOM component and
     for the web build.
   - Found on the way: on desktop the DOM component renders inline in the app's document, so
     Tailwind's preflight would reset the react-native-web screens. The transcript imports only
     Tailwind's theme and utilities, plus a scoped reset. Without preflight, streamdown's copy,
     download and link buttons wore the browser's button style until that reset covered `button`.
2. **Switching between light and dark switches the app without a restart: pass on all three.**
   - iOS: `simctl ui appearance`. Android: `cmd uimode night`. Electron: `nativeTheme.themeSource`.
   - Each switch happened while the app ran, and the screens and the transcript's WebView both
     followed.
   - On Android, `userInterfaceStyle: "automatic"` needs `expo-system-ui`, which the root also uses
     to paint the window's background.
3. **Text scales with the system size without clipping: pass on Android, partial on iOS.**
   - The sizes tested: iOS at its largest accessibility size, about 310%; Android at a 2.0 font
     scale.
   - The pass: with the fixes below, nothing in the three screens clips or overlaps, and bar titles
     stop at 2×.
   - The partial: on iOS at the largest size, a single-line field's placeholder draws smaller than
     its label. It is legible and not clipped. Component task 2 looks into it.
   - Found on the way:
     - *React Native scales `lineHeight` itself*, on iOS (`RCTAttributedTextUtils.mm`) and on
       Android (`TextAttributes.kt`). The prototype first multiplied line heights by the font scale,
       and at the largest iOS size every line was about three times too tall. Design 0003 §7.2 now
       forbids that.
     - *A `lineHeight` on a single-line `TextInput`* pushes its text to the bottom of the box on iOS.
     - *Icon glyphs inside fixed circles* overflowed until they stopped scaling.
     - *WebViews differ.* WKWebView ignores the system text size, so the transcript sets its root
       font size from the font scale on iOS. Android's WebView applies the system scale itself
       (`textZoom`), so doing the same there doubled the transcript's text. Android's scaling of the
       native text is non-linear while `textZoom` is linear, so at 200% the transcript's body is a
       little larger than the native body text. Acceptable, and noted.
4. **`pnpm check` and `pnpm bundle` pass on the prototype: pass.**
   - `pnpm check`: 1,423 tests, including 70 contrast checks of the colour roles. Lint and type
     checks are clean.
   - The app's JS bundle grows 64 KB: 2.88 MB to 2.95 MB of Hermes bytecode on iOS, and the same on
     Android.
   - The transcript's Tailwind CSS is 24 KB.
   - The transcript's own bundle is 12.1 MB in 238 files, and the web export's JS goes from 1.3 MB
     to 12.7 MB. Nearly all of that is Shiki's grammars and themes, loaded lazily. That is the cost
     spike #22 found and is not a cost of styling. The transcript's design should load a short list
     of languages.
   - pnpm 12's minimum release age held back `streamdown` 2.8.2 (and `remend`), published days
     before. The prototype excluded them in `pnpm-workspace.yaml`. The production task should take
     the version Hermes Desktop pins, or wait out the age.
5. **Keyboard focus is visible on every control in Electron: pass.**
   - A scripted Tab walk (Chrome DevTools Protocol key events) visited every stop on the three
     screens and recorded whether a focus indicator was drawn:
     - every button, list row and back control: a 2 px `focusRing` outline;
     - streamdown's copy, download and fullscreen buttons and links: the same outline;
     - text fields: their focus-ring border.
   - The ring shows on `:focus-visible` only, so it does not show after a click.
   - Found on the way:
     - the composer's first focus cue (a darker hairline) was too weak, and now uses the focus-ring
       border;
     - synthetic key events reach `:focus-visible` only while the window has focus, which the walk
       script now ensures.

## Decision

We style the screens with React Native's `StyleSheet` and a typed theme module in
`apps/app/src/design/`:

- the tokens are TypeScript;
- a `ThemeProvider` at the root resolves the system's scheme, text size and reduce-motion setting;
- components read the theme through `useTheme()` and `useStyles(factory)`.

The DOM transcript is styled with Tailwind 4, compiled by Metro through PostCSS. Its theme maps every
name to a `--xolo-*` CSS variable. The native side generates those variables from the same theme and
passes them to the DOM component as a prop.

Design 0003 §5 is the contract.

## Consequences

- **No new runtime dependency or native code for styling.** The native screens need nothing beyond
  React Native. Tailwind and its PostCSS plugin are build-time dev dependencies. `expo-system-ui`
  is the one added Expo package.
- **One source for values.** Changing a token in `tokens.ts` changes the screens and the transcript.
  The contrast test checks every colour role in both schemes.
- **Material You is a change of role values on Android** (design 0003 §3.4). Dynamic colours must be
  read as concrete values for the transcript.
- **Two ways of writing styles.** `StyleSheet` objects in the screens, Tailwind classes in the
  transcript. The transcript's are few and mostly streamdown's own. A contributor who changes the
  transcript must know Tailwind's `@theme` and why there is no preflight.
- **A theme change re-renders the tree under `ThemeProvider`.** That is rare (a scheme or text-size
  change) and cheap at Phase 1's size. If it ever shows up in a profile, Unistyles (below) is the way
  out, and it keeps the same tokens.
- **State-dependent styles are composed by hand.** Pressed, hovered and focused styles are written in
  `Pressable`'s style callback or picked from precomputed entries. There are no variant utilities.
  The component set (design 0003 §6) keeps that inside a few files.
- **Platform rules have to be remembered.** The device findings above go into design 0003 §7.2:
  React Native scales line heights itself, and the two WebViews treat text size differently.

## Alternatives

- **NativeWind 5 (Tailwind 4).** This was the closest rival: one class language for the screens and
  the transcript, and Tailwind's theme as the single source. It lost on three counts:
  - it is a release candidate, on a release-candidate `react-native-css`, at the start of a phase
    that builds every screen on it;
  - it puts a CSS-to-style runtime and Babel and Metro transforms under every styled component, on
    top of Metro settings the project already depends on (ADR 0005, ADR 0006);
  - the transcript would still need values for streamdown's names, and the Android WebView's text
    scaling would still need handling.

  Its strength, sharing one theme with the transcript, the chosen approach also gets, through CSS
  variables. Not prototyped. Worth revisiting once 5.0 is stable, since the tokens and roles would
  carry over.
- **NativeWind 4 (Tailwind 3).** Stable, but on Tailwind 3. streamdown and Hermes Desktop are on
  Tailwind 4, so the transcript and the screens would run two Tailwind majors with different theme
  syntax. Not prototyped.
- **Unistyles 3.** The same shape as the chosen approach: TypeScript themes, `StyleSheet.create`
  with a theme argument, adaptive light and dark, breakpoints. It applies theme changes in C++
  without re-rendering. It needs Nitro Modules, Reanimated, `react-native-edge-to-edge` and a Babel
  plugin, all native or build-time dependencies, for a re-render cost that is small at this size.
  Not prototyped, because the theme module's interface (`useStyles(factory)`) maps almost
  one-to-one onto it. It is the fallback if re-renders matter.
- **Tamagui 3.** A component library and style system with its own primitives, themes and compiler.
  Xolo's component set is small, and a "calm reader" look would mean restyling most of Tamagui's
  defaults. Its tokens would still have to be exported as CSS variables for the transcript. It is
  also the largest dependency of the four, and adopting it would be the hardest to reverse. Not
  prototyped.
- **Styling the transcript without Tailwind** (a hand-written stylesheet, as spike #22's stand-in
  did). streamdown's markup is written against Tailwind utilities. Replacing them by hand means
  following streamdown's markup across releases, which Tailwind's `@source` scan does for free.
