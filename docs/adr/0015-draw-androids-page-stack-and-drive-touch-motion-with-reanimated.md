# ADR 0015: Draw Android's page stack ourselves, and drive motion that follows a touch with Reanimated

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

Xolo should feel direct ([design 0003 §3.6](../design/0003-design-language.md#36-feel)): a page
follows the finger on the way back, can be let go halfway, and turns round from where it is. On
Android, `react-native-screens` 4.30 offers neither: its transition cannot be moved by the system's
back gesture, and going back during a push first jumps to the end. Its transition also ignores the
system's setting for no animations. On iOS its swipe back already follows the finger.

The composer has the same problem with the keyboard. React Native's `KeyboardAvoidingView` moves it
in one step on Android while the keyboard is still arriving.

The prototype of [#193](https://github.com/AzaelCC/hermes-xolo/issues/193) (tag
`spike-193-prototype`) solved both on a Galaxy
S23+ with Android 16. The maintainer tried it and judged the back gesture worth its cost.

## Decision

We draw the phone's page stack on Android ourselves, over expo-router's own state, and move it with
Reanimated. A small Expo module in Kotlin takes the system's back gesture and reports its progress.
iOS keeps the native stack, and wide windows and the desktop keep switching pages without motion.
Motion that follows a finger or the keyboard runs on Reanimated; the rest may stay on React Native's
`Animated` or CSS.

## Consequences

- Opening and going back follow §4.8 on Android, and so does reduce motion.
- `react-native-reanimated` and `react-native-worklets` become direct dependencies. expo-router
  already brings both, so their native code is in the app today.
- What the native stack did for free is now ours to keep: hiding covered pages from screen readers,
  moving focus, freezing pages, and state across a change of width. The stack must be **one
  navigator at every width**: the prototype swapped navigators at 768 dp, and rotating the phone
  left the open session blank.
- `predictiveBackGestureEnabled` is turned on for the whole app, so every screen that handles back
  itself (a sheet, a dialog) has to keep working with it.
- Vitest does not load Reanimated as set up today: 17 suites failed to load in the prototype. The
  first task that adds it sets up the tests.
- The prototype followed the keyboard with `useAnimatedKeyboard`, which Reanimated has deprecated in
  favour of `react-native-keyboard-controller`. The keyboard task tries that library first, and
  records it here or in an ADR of its own if it brings more than the one hook.
- When `react-native-screens` can do this on Android, we go back to it.

## Alternatives

- **Keep the native stack** and only change its animation. Much simpler, and it could give a faster
  slide, but the page would not follow the finger. The maintainer chose the gesture.
- **Our own stack on iOS too.** One implementation, but it would replace a gesture that already works
  and that iPhone users know.
- **A JavaScript stack library** (`@react-navigation/stack`). Its gesture is its own, drawn beside
  Android's system back gesture rather than driven by it. Not tried.
