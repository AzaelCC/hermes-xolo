# Prototype log (second run of spike #3)

## Variant A: StyleSheet + typed theme
- Tokens: 3 contrast failures caught by the test on first write (borderControl light too light; textAccent on surfaceSelected 4.3). Fixed borderControl to #7C8285; rule dropped (accent text never on selected row).
- First Electron render vs mockup: close on first try. Differences:
  1. composer two rows tall on web (RNW multiline default) -> numberOfLines 1 on desktop
  2. approval command 14px vs 13px -> text-[0.8125rem]
  3. streamdown code-block-actions draws a box in dark -> transparent
  4. Shiki default colours + line numbers + header (design question, not a bug)
- Test fallout: expo-router mock lacked useGlobalSearchParams (1 test file).

## Variant B: Uniwind 1.14.0 + react-native-reusables (CLI 0.7.1)
- Setup friction:
  - reusables CLI hung on an interactive "write components.json?" prompt despite -y (5 min lost); wrote components.json by hand.
  - CLI wrote files to a literal "@/..." folder (alias not configured) and installed only @rn-primitives/slot, not cva/clsx/tailwind-merge or the cn util.
  - Generated input.tsx uses placeholderClassName, which Uniwind's types reject; deleted (unused).
  - className types need `/// <reference types="uniwind/types" />` until Metro generates the dts.
  - Token source: Uniwind reads CSS, tokens are TS -> needed a generator script (scripts/uniwind-theme.ts) to keep one source.
  - Naming clash: shadcn's `secondary` is a fill; our textSecondary had to be renamed (ink, ink-soft, ink-muted).
- Coexistence with the transcript's @tailwindcss/postcss build under Metro: works. Web export emits separate global (33 KB) and transcript (33 KB) stylesheets; no interference seen.
- withUniwind typing: wrapped Icon still required `color`; made optional.
- First Electron render vs mockup: layout and colours match A closely. B-only defects:
  1. icons black (dark: invisible): I used colorClassName="accent-ink"; with a custom styleProperty mapping the class must be text-ink (docs show both forms).
  2. reusables outline variant leaks `dark:bg-input/30` (filled New session in dark); tailwind-merge does not drop dark: variants when bg-transparent is added.
  3. composer textarea shows the browser resize handle (A's RNW StyleSheet path removes it).
- hover: ignored by Uniwind (free) -> Pressable hover state, same code as A.
- Colour props (placeholderTextColor, Image tintColor) have no class: useCSSVariable needed.

## Devices
- iOS (iPhone 17 sim, iOS 27.2), variant B release: light/dark match the mockup; theme switched live (simctl appearance) without restart.
- iOS largest text (AX5, ~310%): native chrome fine (bar title caps at 2x with ellipsis, composer grows). Transcript (shared by A and B) broke: approval pills had a fixed height, "Allow once" wrapped out of the pill. Fixed: min-height + wrapping action row.
- Android first build failed: no Java runtime on PATH; used Android Studio's JBR (JAVA_HOME).
- Real cause of the iOS largest-text break: the transcript's Tailwind spacing is rem, and on iOS the root font size carries the text size (x3.1), so 20 px gutters became ~62 px. Fix: `--spacing: 4px` in the transcript's @theme (spacing in px, type in rem). Android unaffected (textZoom, root stays 16px).
- Android (API 37 emulator), variant B release: light/dark match; live switch via `cmd uimode night`. At font_scale 2.0 the transcript holds; B's "New" pill in the bar is clipped: reusables' button sizes use fixed heights (h-10/h-9). A's Button uses minHeight.
- Emulator showed "System UI isn't responding" while two native builds ran at once (environment, not the app).
- Variant A devices: iOS largest text now holds after the --spacing fix (card full width, buttons wrap). Android 2x: A's New pill grows (minHeight). Light/dark match on both.
- iOS: a live content-size change did not re-lay out the open sessions list (both variants); after navigating away and back it scaled correctly.
- Electron Tab walk (A): ring on every button/link; text fields and composer show focus edge; the sidebar search field (built inline) shows no focus indicator.
