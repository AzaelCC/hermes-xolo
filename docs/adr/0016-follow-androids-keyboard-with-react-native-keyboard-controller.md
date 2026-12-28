# ADR 0016: Follow Android's keyboard with react-native-keyboard-controller, without resizing the transcript

- **Status:** Proposed
- **Date:** 2026-12-28

## Context

The composer and the end of the transcript must stay on the on-screen keyboard's edge, frame by
frame ([design 0003 §4.8](../design/0003-design-language.md#48-motion)). On Android
`KeyboardAvoidingView` moves them in one step. [ADR
0015](0015-draw-androids-page-stack-and-drive-touch-motion-with-reanimated.md) says to try
`react-native-keyboard-controller` first, and to record it apart if it brings more than one hook.
It does: a native view and a provider around the app.

Resizing the transcript's WebView on every frame left it two to four frames behind the keyboard: a
blank band on closing, and the last bubble cut on opening.

## Decision

We add `react-native-keyboard-controller`, at the version Expo pins, and use it on Android only.
The keyboard does not resize the transcript's view. The composer is moved over it, the view is
raised by the same frames, and the document pads itself to match, so that both ends of the
conversation can still be scrolled to. A reader who is scrolled up stays where they are: their view
is not raised. iOS keeps `KeyboardAvoidingView`, which already moves with its keyboard.

## Consequences

- Everything that moves does so by a transform on the UI thread, in the keyboard's own frames.
- A `Screen` footer is drawn over the body on Android, so a body that manages its own scrolling has
  to make room itself (`useKeyboardCover`, `KeyboardLifted`).
- The transcript has to tell the app how much of its end is empty and whether the reader is at it.
  Moving its view under a keyboard already open waits for the document to pad itself first.
- The library's provider handles the window's insets for the whole app.
- Its native code is also linked into iOS builds, where nothing calls it.

## Alternatives

- **Reanimated's `useAnimatedKeyboard`**, as the prototype did. No new dependency, but deprecated.
- **Resize the WebView**, per frame or once. It draws frames after its view has its new size.
- **Keep `KeyboardAvoidingView`.** It does not follow the keyboard on Android.
