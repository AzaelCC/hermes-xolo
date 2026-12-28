# Architecture decision records

One decision per file, numbered, never edited after acceptance: a changed decision gets a new ADR
that supersedes the old one. Start from [TEMPLATE.md](TEMPLATE.md). Add a line here in the same PR.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-plan-in-the-repo-track-on-github.md) | Plans and decisions in the repo, live status on GitHub | Accepted |
| [0002](0002-depend-on-hermes-only.md) | Depend on Hermes and nothing else on the server side | Accepted |
| [0003](0003-generate-contract-from-pinned-spec.md) | Generate gateway types from the pinned OpenRPC contract | Superseded by [0006](0006-vendor-hermes-typescript.md) |
| [0004](0004-native-sign-in-with-loopback-redirect.md) | Sign in through the browser with a loopback redirect | Accepted |
| [0005](0005-one-typescript-app-expo-and-electron.md) | One TypeScript app: Expo React Native on mobile, Electron on desktop | Accepted |
| [0006](0006-vendor-hermes-typescript.md) | Vendor Hermes' TypeScript client code unchanged, pinned to a commit | Accepted |
| [0007](0007-styling-approach.md) | Style screens with `StyleSheet` and a typed theme, and the transcript with Tailwind on the same tokens | Accepted |
| [0008](0008-live-voice-providers.md) | Live voice providers are WebRTC sessions the host creates, behind one call client | Proposed |
| [0009](0009-package-desktop-pre-releases.md) | Package desktop pre-releases as DMG, NSIS and DEB | Accepted |
| [0010](0010-keep-one-android-release-key.md) | Keep one Android release signing key for Xolo | Accepted |
| [0011](0011-sandbox-preview-pages-and-load-host-files-through-the-trusted-runtime.md) | Sandbox `::preview` pages in an opaque origin, and load host files through the trusted runtime | Accepted |
| [0012](0012-guard-expo-dom-transcript.md) | Guard the Expo DOM transcript at the Metro boundary | Accepted |
| [0013](0013-keep-offline-transcripts-in-a-cache-store-of-their-own.md) | Keep offline transcripts in a cache store of their own | Accepted |
| [0014](0014-carry-rest-refusal-codes-on-hermes-errors.md) | Carry identifier-shaped REST refusal codes on Hermes errors | Accepted |
| [0015](0015-draw-androids-page-stack-and-drive-touch-motion-with-reanimated.md) | Draw Android's page stack ourselves, and drive motion that follows a touch with Reanimated | Accepted |
| [0016](0016-follow-androids-keyboard-with-react-native-keyboard-controller.md) | Follow Android's keyboard with react-native-keyboard-controller, without resizing the transcript | Proposed |
