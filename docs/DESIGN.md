# Designing Xolo's screens

Read this before you add or change anything a user sees. It holds the rules that apply to every
screen, today. The decisions behind them, and the full token and component specs, are in
[design 0003](design/0003-design-language.md); the approved mockups are in
[`design/0003-design-language/`](design/0003-design-language/).

This file is living: unlike a design, it is edited as the app grows. **When the maintainer corrects
the same thing twice, the correction becomes a rule here**, in the PR that fixes it.

## The look in one paragraph

Cool stone and ink, one turquoise accent used sparingly, round shapes, flat surfaces, content first.
The agent's reply is prose on the canvas; the user's messages are quiet bubbles; the agent's work
stays out of the conversation: an activity bar above the composer while a turn runs, and its steps one
tap away (until that is built, tinted chips inline). A slight nod to Mexica culture lives in three places only: the
turquoise and obsidian colours, the xolo mark, and the stepped fret that means "the agent is busy or
waiting". It feels direct: what you touch follows your finger, moves from where it was, and is done in
300 ms or less, with no bounce ([design 0003 §3.6](design/0003-design-language.md#36-feel)).

## Rules

### Values

1. **Tokens only.** A screen or component never writes a colour, font size, font family, spacing,
   radius or duration as a literal. It reads the theme (`useTheme()`, `useStyles()`); the DOM
   transcript reads the `--xolo-*` variables. Layout-only values (`flex: 1`, percentages, a
   component's own fixed size such as a 36 dp send button) are fine.
2. **Roles, not palette.** Only `src/design/tokens.ts` reads the palette. If no role fits, add one
   there, with its contrast rules in `tokens.test.ts`.
3. **No raw `#hex`, `rgb(` or `hsl(`** outside `src/design/`.

### Components

4. **Compose, don't style.** A screen is built from the components in `src/design/`. If one is
   missing, add it there, with its states and tests, instead of styling a view in place.
5. **Every pressable has a role and a name**, and its state (`disabled`, `selected`, `busy`) in
   `accessibilityState`. An icon-only control takes its name from `label`.
6. **Platform touches live in components**, chosen by `Platform.OS` or `theme.desktop`, never by the
   user agent. The touches are listed in design 0003 §3.4.

### Colour and emphasis

7. **One primary action per screen.** It is the only `primary` (filled turquoise) button. Everything
   else is `secondary`, `quiet` or `danger`.
8. **The accent is rare.** Turquoise marks only: the primary action, send, tool-chip tints and
   glyphs, links, the focus ring, the connected dot and the fret. Selected rows, headers, icons and
   borders are neutral.
9. **The fret means one thing:** the agent is busy or waiting. It appears in the activity bar above the
   composer and nowhere else ([design 0003 §6.9](design/0003-design-language.md#69-the-transcript-dom-prototyped);
   until that is built, in the transcript's status line). Do not use it as decoration, a divider or a
   loader for anything else.
10. **The mark** appears in the sidebar's host switcher, the app icon and empty states, in
    `textPrimary`: the vector `apps/app/assets/mark.svg`, drawn tinted (design 0003 §3.3). Do not
    recolour it with the accent or add effects.
11. **No new culture motifs.** No Aztec-style fonts, calendar stones, borders or sacred imagery.

### Text and layout

12. **Text styles come from `theme.type`.** Never multiply a text style by the font scale: React
    Native scales line heights itself.
13. **Nothing that holds text has a fixed height.** Use `minHeight` and padding. `numberOfLines`
    only where an ellipsis means something (a title, a preview).
14. **Single-line text inputs set no `lineHeight`.**
15. **Reading content stays in the reading column** (at most 720 dp); forms in the form column
    (560 dp).

### States

16. **Design every state, not just the happy one.** Before a screen is done, it handles, and its PR
    shows: empty, loading, error, offline, a very long title or message, 200% text, and dark.

## Checking your screen

Agents write UI blind unless they look. Before you mark a PR that changes a screen ready:

1. **Run it.** With a running Hermes Agent:
   - Desktop: `pnpm --filter @xolo/desktop start`
   - iOS: `pnpm --filter @xolo/app exec expo run:ios --device`
   - Android: `pnpm --filter @xolo/app exec expo run:android --device`

   Or against the demo host, which needs no Hermes Agent. Expo inlines `EXPO_PUBLIC_XOLO_DEMO=1`
   when it bundles, so put it before the command that bundles:
   - Desktop: `EXPO_PUBLIC_XOLO_DEMO=1 pnpm --filter @xolo/desktop start`. `start` exports the
     renderer's web bundle with `--clear`, and the variable reaches that build.
   - iOS or Android: start Metro with the variable and a clean cache, then build against it:
     ```shell
     EXPO_PUBLIC_XOLO_DEMO=1 pnpm --filter @xolo/app exec expo start --clear
     EXPO_PUBLIC_XOLO_DEMO=1 pnpm --filter @xolo/app exec expo run:ios --device --no-bundler
     ```
     For Android, use `expo run:android --device --no-bundler` for the second command.
2. **Screenshot it** in light and dark: on Electron, and on an iPhone or Android build. On iOS or
   Android, also at the largest text size.
3. **Put it next to the mockup** it implements, if there is one, and list every difference you see:
   spacing, alignment, weight, colour, radius, a missing state. Fix them, or say in the PR why one
   stays. Where a mockup's exact value differs from a token or from design 0003 §6, the token and §6
   win; the mockup decides layout, hierarchy and look.
4. **Check the rules above** one by one.
5. **Put the screenshots in the PR description**, next to the mockup.
6. **If anything on it moves, run the motion checks** of
   [design 0003 §4.8](design/0003-design-language.md#48-motion) on a phone, and say in the PR which
   passed, with the numbers.
7. **Walk the keyboard on desktop** through every route whose screen you changed. The walk builds the
   demo host, opens each route in Electron, presses Tab through it and prints every stop's element,
   accessible name and focus indicator; it exits non-zero when a stop has no name or no indicator:
   ```shell
   pnpm --filter @xolo/desktop keyboard-walk / /sessions/demo /sessions/demo/s1
   ```
   Copy its output into the PR. A screen whose walk fails is not done; fixing it belongs to the task
   that restyles it.

## Designing something new

For a new screen or a new pattern (not a screen assembled from existing components):

1. **Mock it first, in static HTML,** on the real token values, with flexbox and system fonts, so
   React Native can build it. Show two or three genuinely different options to the maintainer, not
   one layout with small variations.
2. **Show them in a private design canvas** when your session has one (an artifact made as a
   visual design), and in local files only when it does not. In a design canvas the maintainer
   sees the options side by side, opens them on any device, and comments on a spot instead of
   describing it. It stays private until they share it.
3. **Check every render before the maintainer sees it.** Render each option in a headless browser,
   at every size it shows (phone, desktop) and in light and dark, and look at the images. Layout
   bugs, such as a rail that covers the content or a phone screen that overflows, show up in the
   render, not in the HTML. The design canvas is for the maintainer to choose; it does not
   replace this check.
4. **The maintainer picks or mixes.** Iterate on the static mockup, which is cheaper than iterating
   on code.
5. **Commit the chosen mockup** next to the design that uses it, and have the tasks cite it:
   - its HTML as a plain static page: flexbox, system fonts and the token values, with none of the
     design canvas's controls, tweaks or scripts;
   - a PNG rendered from that HTML, in light and in dark;
   - then render the files you are about to commit once more and compare them with what the
     maintainer chose. Fix any difference before you commit.

A screen built entirely from existing components needs one mockup, or none if the design's text is
enough.
