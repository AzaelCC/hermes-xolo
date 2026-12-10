# ADR 0007: Style screens with StyleSheet and a typed theme, and the transcript with Tailwind on the same tokens

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

Phase 1 builds every screen on the design language ([design 0003](../design/0003-design-language.md)).
Once screens pile up on a styling approach, changing it is costly, so it is decided here.

The constraints:

- **The transcript is an Expo DOM component** ([ADR 0005](0005-one-typescript-app-expo-and-electron.md)).
  Its Markdown renderer, streamdown, is styled with Tailwind classes, so the transcript uses Tailwind
  whichever way the screens go. The chat itself (bubbles, prose, code, tool chips, approval cards) is
  therefore DOM; this decision covers the native chrome around it: bars, the composer, lists, the
  desktop sidebar, forms and banners.
- **One set of tokens** drives both, and light and dark follow the system without a restart.
- **Every target:** iOS, Android, and react-native-web in Electron, with Metro, in `pnpm bundle`, on
  Expo SDK 58 and React Native 0.88.
- **AGENTS.md's rules:** strict TypeScript, no shadowed names, no platform detection from the user
  agent, Expo packages added with `expo install`.
- **Agents build the screens.** An approach that an agent gets right the first time, from a mockup,
  matters as much as its runtime.

The candidates on 2026-12-09:

| Option | Version | Status |
|---|---|---|
| `StyleSheet` with a typed theme module | React Native 0.88 | Part of React Native |
| Uniwind with react-native-reusables | Uniwind 1.14.0, reusables CLI 0.7.1 | Stable; Tailwind 4 compiled at build time |
| NativeWind 5 | 5.0.0-rc | Release candidate; its docs call v4 the stable release; needs a `lightningcss` pin on SDK 58 |
| NativeWind 4 | 4.2.7 | Stable, on Tailwind 3 |
| Unistyles 3 | 3.x | Stable; Nitro Modules and a Babel plugin |
| Tamagui | 3.x | Stable; its own primitives, themes and compiler |

The maintainer chose to prototype `StyleSheet` against Uniwind with react-native-reusables
([decision on #3](https://github.com/AzaelCC/hermes-xolo/issues/3)), replacing NativeWind 5 in the
brief because it was still a release candidate.

### Spike results

From spike [#3](https://github.com/AzaelCC/hermes-xolo/issues/3), second run, 2026-12-09. The
prototype, kept at the tag `spike-3-prototype-2`, built the approved session screen (design 0003 §2)
twice on one codebase: variant A in `StyleSheet`, variant B in Uniwind classes with
react-native-reusables' `Button` and `Text`, chosen at bundle time by `EXPO_PUBLIC_XOLO_STYLING`. Both
ran as release builds on Electron 45 (macOS), the iPhone 17 simulator (iOS 27.2) and the Android
emulator (API 37), on a demo host with the mockups' conversation.

**Matching the mockup.** Both variants matched the mockups in light and dark on all three targets
after a first comparison and a few fixes each. Neither looks better than the other: the transcript is
shared, and the chrome around it is simple.

| | A: `StyleSheet` | B: Uniwind + reusables |
|---|---|---|
| Fixes after the first render | 3: the web composer showed two rows; a command's size; a streamdown box in dark (the last two in shared code) | 3 of its own: icons black (I wrote `accent-ink`; a mapped colour prop takes `text-ink`); reusables' outline button leaked `dark:bg-input/30`; the browser's resize handle on the composer |
| Found on devices | None of its own | reusables' buttons use fixed heights (`h-10`, `h-9`), so the "New" pill clipped at 200% text on Android |
| Setup | `react-native-svg` for icons (both variants need it) | The above, plus: the reusables CLI hung on an interactive prompt despite `-y`; it wrote files to a literal `@/` folder and installed one of four dependencies; `className` types needed Uniwind's declarations; tokens had to be generated into CSS by a script; shadcn's `secondary` (a fill) clashed with our text role names |
| Colour props (`placeholderTextColor`, an image's `tintColor`, an SVG's `color`) | The theme value, as for every other style | No class reaches them: `useCSSVariable` or a `withUniwind` mapping |
| Hover on desktop | `Pressable` state | The same: Uniwind ignores `hover:` |
| Runtime dependencies added | None | `uniwind` (a Metro transformer that must be the outermost wrapper), `class-variance-authority`, `clsx`, `tailwind-merge`, `@rn-primitives/slot`, plus copied components to keep in step |

**The checklist,** for the chosen approach, A:

1. **One set of tokens drives the native screens and the DOM transcript: pass.** `tokens.ts` feeds the
   theme and, as `--xolo-*` variables, the transcript's Tailwind theme. In B, Uniwind and the
   transcript's own `@tailwindcss/postcss` build coexisted under Metro: the web export emitted
   separate stylesheets and neither disturbed the other.
2. **Light and dark switch without a restart, on all three: pass.** Electron
   (`nativeTheme.themeSource`), iOS (`simctl ui appearance`) and Android (`cmd uimode night`), with the
   app running; the WebView followed.
3. **Text scales without clipping: pass**, with one iOS limitation.
   - Android at a 2.0 font scale: the screens and the transcript hold (B's fixed-height pill aside).
   - iOS at the largest size: the native chrome holds (bar titles stop at 2× with an ellipsis; A's
     "New" pill grows). The transcript first did not: its Tailwind spacing was in `rem`, and on iOS
     the root font size carries the text size, so the 20 px gutters grew to about 62 px and the
     approval card's buttons no longer fit. **Fix:** `--spacing: 4px` in the transcript's theme, so
     spacing stays in px and only type scales, as on the native side; and pills take a
     `min-height`, never a `height`. After the fix the card holds, its buttons wrapping onto their
     own lines.
   - **Limitation, both variants:** on iOS, changing the text size while a screen is open did not
     re-lay that screen out; it scaled once the screen was opened again. The theme reads the scale
     from `useWindowDimensions().fontScale`. Design 0003 §7.2 records it and task 1 tests it.
4. **`pnpm check` and `pnpm bundle` pass: pass**, for both variants. The Hermes bytecode is 3.5 MB on
   iOS and Android with either (the prototype bundles both component sets, so the two cannot be
   told apart by size).
5. **Keyboard focus is visible on every control in Electron: partial.** The scripted Tab walk drew
   the `focusRing` outline at every button and link on the session, sessions and add-host screens;
   the text fields and the composer showed their `focusRing` edge instead. The sidebar's search field
   showed nothing: the prototype built it inline rather than as a component. Design 0003 §6.5 now
   gives it the text field's focus edge.
6. **The session screen matches its approved mockup: pass**, compared side by side in the design PR.

## Decision

We style the screens with React Native's `StyleSheet` and a typed theme module in
`apps/app/src/design/`: TypeScript tokens; a `ThemeProvider` at the root that resolves the system's
scheme, text size and reduce-motion setting; components that read it through `useTheme()` and
`useStyles(factory)`. The DOM transcript is styled with Tailwind 4, compiled by Metro through PostCSS;
its theme maps every name to a `--xolo-*` variable that the native side generates from the same
tokens, with spacing in px and type in `rem`. Behaviour primitives that are hard to get right on
three platforms (sheets, menus, dialogs, focus trapping) come from a maintained headless library,
styled with the theme, chosen by the first task that needs one.

Design 0003 §5 is the contract.

## Consequences

- **No styling runtime or build transform.** The screens need nothing beyond React Native. Tailwind
  and its PostCSS plugin are build-time dependencies of the transcript only.
- **One source for values.** Changing a token in `tokens.ts` changes the screens and the transcript,
  and the contrast test checks every role in both schemes.
- **Every style is the theme's value,** including the colour props no class can reach.
- **Two ways of writing styles.** `StyleSheet` objects in the screens, Tailwind classes in the
  transcript. Mockups written in HTML translate to either by reading the token they use; DESIGN.md
  and design 0003 give the mapping.
- **A theme change re-renders the tree under `ThemeProvider`.** Rare and cheap at Phase 1's size. If
  it ever shows in a profile, Unistyles keeps the same factory shape.
- **Pressed, hovered and focused styles are composed by hand** in `Pressable`'s style callback. There
  are no variant utilities; the components keep that inside a few files.
- **The platform rules have to be remembered:** React Native scales line heights itself; WKWebView
  ignores the system text size while Android's WebView applies it; the transcript's spacing stays in
  px. They are in design 0003 §7.2 and DESIGN.md.

## Alternatives

- **Uniwind with react-native-reusables.** Prototyped; see Spike results. It matched the mockups as
  well as A, and its strength, one class language for the screens and the transcript, is real. It
  lost on what an agent trips over: more setup, library semantics that produced first-time errors
  (`accent-` against `text-` classes, leaking `dark:` defaults), fixed-height buttons that break the
  text-size rule, colour props outside the class system, and a Metro transformer and four packages
  to carry. reusables' components are shadcn's look, so each variant had to be restyled anyway. Worth
  revisiting if the transcript's Tailwind grows to dominate the app's styling.
- **NativeWind 5.** A release candidate on 2026-12-09, needing a `lightningcss` pin on SDK 58. Not
  prototyped, by the maintainer's choice. Its trade-offs would be B's, plus a CSS-to-style runtime.
- **NativeWind 4.** Stable, but on Tailwind 3, while streamdown and the transcript are on Tailwind 4.
- **Unistyles 3.** The same shape as A with theme changes applied in C++; it needs Nitro Modules, a
  Babel plugin and more native dependencies for a cost A does not have at this size. The fallback if
  re-renders ever matter.
- **Tamagui.** Its own primitives, themes and compiler, the largest dependency and the hardest to
  reverse; a custom look means restyling its defaults, and its tokens would still have to be exported
  as CSS variables for the transcript.
- **Styling the transcript without Tailwind.** streamdown's markup is written against Tailwind
  utilities; replacing them by hand means following its markup across releases.
