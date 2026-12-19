# Design 0009: First pre-release

- **Status:** Accepted
- **Feature issue:** [#22](https://github.com/AzaelCC/hermes-xolo/issues/22)
- **PRD:** [0001](../prd/0001-chat.md#release)
- **Decisions:** [ADR 0005](../adr/0005-one-typescript-app-expo-and-electron.md),
  [ADR 0009](../adr/0009-package-desktop-pre-releases.md),
  [ADR 0010](../adr/0010-keep-one-android-release-key.md)

Sections are numbered so tasks can point at them. Once Implemented this document is frozen. The
current state of the system is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## 1. Context and goals

- **R63.** CI builds an Android APK and desktop packages for macOS, Windows and Linux from a
  clean checkout of a version tag and publishes them on GitHub Releases with installation notes.
- **R64.** Each published build installs on a device that has never had Xolo, adds a host, signs in
  and exchanges messages.

Phase 1 tests iOS with development builds. TestFlight and App Store distribution wait until the
Apple Developer Program is revisited. Stores and automatic updates are outside the first
pre-release. The installation test uses the app screens from [design 0003](0003-design-language.md)
and the browser sign-in flow from
[ADR 0004](../adr/0004-native-sign-in-with-loopback-redirect.md).

## 2. Overview

R63 and R64. A protected tag starts `release.yml`. A job validates the tag and writes one
`release-metadata.json`. Four build jobs package the same commit. The maintainer installs those
four artifacts on fresh systems and records the results. A final job publishes the tested bytes
after the maintainer approves it.

| Producer | Output | Consumer |
|---|---|---|
| `prepare` | Validated tag, commit and versions in `release-metadata.json` | Every package job and `publish` |
| `package_desktop` | DMG, NSIS installer and DEB in separate Actions artifacts | Maintainer and `publish` |
| `package_android` | Release-signed APK in an Actions artifact | Maintainer and `publish` |
| `publish` | GitHub pre-release with four packages, installation notes and `SHA256SUMS.txt` | Testers and users |

Use fresh hosted runners, the exact tagged commit, Node 26, pnpm 12 and
`pnpm install --frozen-lockfile`. The release jobs may reuse downloaded pnpm dependencies.
They generate native projects, Metro output and packaging directories for each run. They restore
no native build folders or Metro, Gradle build or packaging caches. The existing
[CI workflow](../../.github/workflows/ci.yml) uses clean Android prebuilds and checks the workspace.
The [iOS workflow](../../.github/workflows/ios.yml) still compiles on version tags. Its unsigned
product is separate from the pre-release.

## 3. Tags and version metadata

R63. Use `vMAJOR.MINOR.PATCH-rc.N`, for example `v0.1.0-rc.1`. `prepare` runs
`node scripts/release-metadata.mjs <tag> <commit>` and writes its JSON output to `release-metadata.json`. The script
validates canonical decimal numbers with no leading zeroes, components from 0 to 99, and a
candidate number from 1 to 98. It rejects stable tags, malformed or out-of-range tags, and an
invalid commit SHA. The next candidate increments `N`. A higher core version sorts above every
candidate of a lower core version.

| Field | Value for `v0.1.0-rc.1` | Where it is used |
|---|---|---|
| `tag` | `v0.1.0-rc.1` | GitHub release ref and title |
| `commit` | Full commit SHA peeled from the tag | Checkout and artifact provenance |
| `version` | `0.1.0-rc.1` | Desktop app manifest, Android `versionName` and asset filenames |
| `androidVersionCode` | `10001` | Android package metadata |
| `macShortVersion` | `0.1.0` | `CFBundleShortVersionString` |
| `macBundleVersion` | `2.0.1` | `CFBundleVersion` |
| `windowsFileVersion` | `0.1.0.1` | Windows executable version metadata |

Calculate `androidVersionCode = ((MAJOR * 100 + MINOR) * 100 + PATCH) * 100 + N`. Reserve 99
for a later stable build of the same core version. Use
`(MAJOR * 100 + MINOR + 1).PATCH.N` for the numeric macOS build version. The DEB's package version
is `MAJOR.MINOR.PATCH~rc.N`, which sorts below a later stable package of the same core version.
The packager checks the actual native versions and fails if an output carries a placeholder or
unexpected version. Each job applies metadata only to a generated staging manifest or its
Expo prebuild configuration. The checked-in manifests keep their development versions.
[Android versioning](https://developer.android.com/studio/publish/versioning),
[macOS build versions](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleversion).

## 4. Desktop packages

R63. Run `pnpm --filter @xolo/desktop run package:release -- <target> <metadata-file>` with one
target from the table. Pin a compatible electron-builder version in the workspace lockfile and
use the Electron version from [the desktop manifest](../../apps/desktop/package.json).
Run its existing `web` and `build` scripts. Stage an app manifest with `main: build/main.cjs`,
with the tag version, and `build/main.cjs`, `build/preload.cjs`, `build/web/` and the notices.
The esbuild output bundles the workspace runtime dependencies. The package includes the
Electron runtime and the staged app in `app.asar`, with the preload and web export in their
existing paths relative to main. The web export still loads at `app://xolo`.
[Electron main entry point](../../apps/desktop/src/main.ts),
[electron-builder application contents](https://www.electron.build/v26/docs/contents/).

| Target | Runner | Asset | Packaging and signing |
|---|---|---|---|
| `macos-arm64` | Hosted macOS on Apple silicon | `xolo-<version>-macos-arm64.dmg` | Drag-to-Applications DMG with an ad hoc-signed app and helpers. No Developer ID or notarization for this pre-release. |
| `windows-x64` | Hosted Windows x64 | `xolo-<version>-windows-x64-setup.exe` | Offline, per-user NSIS installer with a Start menu entry and uninstaller. Xolo does not Authenticode-sign the installer or its own executable. |
| `linux-x64` | Hosted Ubuntu 24.04 x64 | `xolo-<version>-linux-amd64.deb` | Local DEB with an Applications entry and declared runtime dependencies. App-specific AppArmor profile for the installed executable on Ubuntu 24.04. No package signature or apt repository. |

The initial test targets are macOS 26 on Apple silicon, Windows 11 x64 and Ubuntu 24.04 x64.
Release notes name those OS baselines and architectures. Use product name `Xolo` and app ID
`dev.xolo.app`, with Debian package name `xolo`. electron-builder runs with `--publish never`;
CI takes only the expected installer from each job. There are no updater feed files. A missing
bundle, failed signature verification on macOS, wrong architecture or extra release output
fails the job. The Linux app runs as a regular user with Chromium sandboxing enabled.
[electron-builder Linux targets and AppArmor](https://www.electron.build/v26/docs/linux/#apparmor-profile-ubuntu-24).

The pinned Hermes Desktop [build guide](https://github.com/NousResearch/hermes-agent/blob/2e0157dd930767521e3f9ed1a7f61a7b59a0576d/apps/desktop/BUILDING.md)
and [packager configuration](https://github.com/NousResearch/hermes-agent/blob/2e0157dd930767521e3f9ed1a7f61a7b59a0576d/apps/desktop/electron-builder.config.cjs)
show native platform packaging and smoke-testing the installed artifacts. Xolo needs only its
client bundle and talks to the user's host, as described in [ADR 0002](../adr/0002-depend-on-hermes-only.md).

## 5. Android package

R63. Run `pnpm --filter @xolo/app run package:android -- <metadata-file>` on Ubuntu with Java 21
and the Android SDK and NDK selected by the Expo SDK. Move the static Expo settings from `apps/app/app.json` to `apps/app/app.config.ts`. The dynamic
config consumes `version` and `androidVersionCode` for the release prebuild and keeps application
ID `dev.xolo.app`.
Run `expo prebuild --platform android --clean --no-install` and Gradle `:app:assembleRelease`
with the Gradle build cache disabled and `arm64-v8a` as the target ABI. The generated release
variant outputs one unsigned APK. The prebuild config removes the template's debug signing
setting from that variant. The release bundle includes the local Expo modules and production JS.
[Expo config](../../apps/app/app.config.ts),
[ADR 0005 spike results](../adr/0005-one-typescript-app-expo-and-electron.md#spike-results).

The signing step aligns the unsigned APK with `zipalign` and signs it with `apksigner` using
the key in §7. CI verifies the final signature and expected SHA-256 certificate fingerprint,
application ID, version name, version code and ABI before uploading
`xolo-<version>-android-arm64-v8a.apk`. It fails on a missing credential, unsigned or debug-signed
output at upload, or a fingerprint or metadata mismatch. The package remains a sideloadable
APK. The job exposes the minimum Android API level from the verified APK as `min_sdk`, a job
output for the release notes. The notes also name the supported ABI.
[Android app signing](https://developer.android.com/studio/publish/app-signing),
[apksigner](https://developer.android.com/tools/apksigner).

## 6. Stage and publish

R63 and R64. Each package job uploads its final file to GitHub Actions with the tag, commit
and platform in the artifact metadata, under a name that includes its target, tag and full commit.
The final job downloads this run's artifacts by that name (`xolo-*-<tag>-<commit>`, with no
`run-id`): a matrix job cannot expose one artifact ID per leg, and `release-publish.mjs` validates
the names, directories and digests against the metadata. The run summary
identifies the four files to download and links the smoke report on [feature issue #22](https://github.com/AzaelCC/hermes-xolo/issues/22).
The maintainer tests those downloads (§8) before approving the `release-publish` environment,
which requires the maintainer as a reviewer.

`publish` runs `node scripts/release-publish.mjs <metadata-file> <artifacts-dir> <android-min-sdk>`.
The artifacts directory contains the four downloads, each under its Actions artifact name with
the target, tag and commit. The Android minimum SDK is the `min_sdk` output from §5. The script
validates the expected files and their commit, and checks that the remote tag still resolves to
that commit. It generates `SHA256SUMS.txt` from the installer bytes and renders installation notes
from the tag, the supported platform matrix, the Android minimum API level and the Hermes Agent
commit in the tagged checkout's [contract.properties](../../spec/hermes/contract.properties).
The notes link the workflow run for the installation results.

The script uses the GitHub CLI to create a draft for the existing tag with
`gh release create --verify-tag --draft --prerelease`. It uploads the assets and checksum file,
checks that the draft has the complete asset set and the expected SHA-256 digests, then publishes
it as a pre-release. Tests substitute a fake for the GitHub operations. The packages stay
byte-for-byte identical to those the maintainer tested.
[GitHub CLI release creation](https://cli.github.com/manual/gh_release_create).

A failed build or smoke test leaves the release unpublished. Rerunning a failed publish job can
resume a draft for the same commit and checksum set by uploading missing assets only. The script fails for a missing or unexpected local file, a
commit or digest mismatch, or a conflicting draft or published release. It identifies the file,
tag or release that failed validation. If a retry finds an already
published pre-release with the expected assets and digests, it reports success without editing
it. A replacement for an already published build uses a new tag and repeats the install walk.
If package jobs are rerun and supply new artifacts, the maintainer tests those artifacts before
approving publication.

## 7. Security and privacy

R63. In the upstream repository, GitHub tag rules restrict creation of `v*` to the maintainer
and protect release tags against changes or deletion. The maintainer tags a reviewed commit
from protected `main` with green CI. `release.yml` runs on tag pushes, gates all jobs to the
upstream repository and preflights that the tag resolves to an ancestor of upstream `main`.
It has no pull-request or dispatch entry point. A fork's pull request cannot start release
jobs or access release credentials. Build jobs have read-only repository access and pinned
Actions, with checkout credentials kept out of subsequent steps. Only `publish` has
`contents: write` and it runs after the maintainer approves the protected environment.
[GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository),
[GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[repository workflow §6](../WORKFLOW.md#6-review-and-merge).

The `android-release` environment is restricted to release tags and holds
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD`. The expected public fingerprint is
`ANDROID_SIGNING_CERT_SHA256`. The maintainer holds a separate encrypted backup of the
keystore and recovery information outside GitHub and the repository. Only the signing step reads
the signing secrets. It creates the keystore under the runner's temporary directory, passes
passwords through environment variables and removes temporary signing material on success or
failure. It uploads only the verified APK. No keystore, credential, generated native project
or build output is committed. Desktop packaging needs no signing secrets for these builds.

## 8. Install and verify

R63 and R64. Release notes list the tagged commit, the pinned Hermes Agent commit, supported systems,
installer names and checksum verification. A user downloads the file for their platform
from the pre-release and compares its SHA-256 with `SHA256SUMS.txt` before following these steps.

| Build | Installation and expected first-run behaviour |
|---|---|
| macOS | Mount the DMG, drag Xolo to Applications and open it from there. Gatekeeper can report an unidentified developer or say it cannot check the app. After verifying the file, use the per-app **Open Anyway** option in **System Settings → Privacy & Security** if macOS offers it. [Apple's instructions](https://support.apple.com/en-us/102445). |
| Windows | Run the installer and launch Xolo from Start. SmartScreen may display **Windows protected your PC** and show an unknown publisher. After verifying the file, choose **More info → Run anyway** where the system offers it. Smart App Control or an administrator's policy can block the installer. [Microsoft's SmartScreen guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation), [Smart App Control](https://learn.microsoft.com/windows/apps/develop/smart-app-control/overview). |
| Linux | On Ubuntu 24.04, run `sudo apt install ./xolo-<version>-linux-amd64.deb` from the download directory, then open Xolo from Applications as a regular user. Apt resolves dependencies from the configured repositories. This file is a local package from GitHub. |
| Android | Open the downloaded APK and grant **Install unknown apps** to the browser or file manager used for that download if prompted. Complete the install, open Xolo, and revoke that source permission if it was granted for this installation. Play Protect can scan the APK. Before release, check which Android developer verification rules apply to direct downloads and register the package with its release certificate where required for the supported install path. [Android developer verification](https://developer.android.com/developer-verification/guides/faq). |

An unexpected checksum, security block on a supported test system, or a launch that needs
system-wide security changes fails the walk. Record the actual warning and the per-app or
per-source confirmation that worked so the notes match the tested system.

Run the walk for each installer on a clean desktop VM or machine of the matching architecture
and on a physical Android phone that has never had Xolo. Start desktop tests from fresh OS
snapshots. Download through the browser and use the system archive tool to extract the Actions ZIP so
the test exercises Windows and macOS download warnings.
There is no running dev server or prior app data. On each installation:

1. Launch from the installed entry point and confirm the empty Hosts screen opens.
2. Use **Add host** with a reachable test Hermes Agent at the pinned version, then sign in
   through the host's browser flow. Confirm the app shows the signed-in host and opens Sessions.
3. Start a session and send a short prompt. Confirm the reply streams and completes, then
   reopen the conversation and confirm that both messages appear.
4. Record the artifact ID or SHA-256, OS version and architecture, install and first-launch
   result, and sign-in and chat results in the workflow's linked smoke report. Use test
   credentials and a non-sensitive prompt. The maintainer approves the exact tested artifacts.

Unit tests cover tag parsing, range and ordering rules, and metadata generation. Tests for
`release-publish.mjs` cover missing artifacts, wrong commits or digests, and interrupted
publication using fake GitHub operations. Native package checks inspect metadata and signatures
on their build runners. The Android signing check exercises rejection of a signature from a
disposable test key whose fingerprint differs from the expected one. The fresh install walk
is the acceptance test for R64.
The release respects the existing host and local-data paths in
[design 0002](0002-device-data-and-first-app.md#7-the-first-app) and
[the architecture](../ARCHITECTURE.md#the-app-on-each-platform).

## 9. Alternatives considered

R63 and R64. Reusing Hermes Desktop's signed MSIX and notarized macOS release pipeline would
require publisher accounts, credentials and updater infrastructure. The first release uses
native installers with documented platform prompts. A Linux AppImage would cover more
distributions, but brings separate FUSE and sandbox setup to verify. A DEB provides a concrete
Ubuntu baseline and an application menu entry. Android debug APKs use a development key and
cannot provide a stable release upgrade path. EAS could manage the builds and credentials,
but the repository already generates the native project and runs Gradle in GitHub Actions.

## 10. Open questions and task map

No open questions. The maintainer accepted ADR 0009 and ADR 0010 after this design merged, and
provisions the Android release key before the first release build (task 6).

Sliced into tasks under [#22](https://github.com/AzaelCC/hermes-xolo/issues/22):

| Task | Sections |
|---|---|
| 1. [#53](https://github.com/AzaelCC/hermes-xolo/issues/53) The release metadata script | §3 |
| 2. [#54](https://github.com/AzaelCC/hermes-xolo/issues/54) Build and sign the Android release APK | §3, §5, §7 |
| 3. [#55](https://github.com/AzaelCC/hermes-xolo/issues/55) Package the desktop app as DMG, NSIS and DEB | §3, §4 |
| 4. [#56](https://github.com/AzaelCC/hermes-xolo/issues/56) The release publish script | §6, §8 |
| 5. [#57](https://github.com/AzaelCC/hermes-xolo/issues/57) The release workflow | §2, §6, §7 |
| 6. [#58](https://github.com/AzaelCC/hermes-xolo/issues/58) The release settings, the first candidate and the install walk, by the maintainer | §7, §8 |
| 7. [#59](https://github.com/AzaelCC/hermes-xolo/issues/59) Wrap-up | all |

The installer icons, which this design leaves open, come from the mark drawn as a vector in
[#45](https://github.com/AzaelCC/hermes-xolo/issues/45) (design 0003 §3.3).
