# ADR 0012: Guard the Expo DOM transcript at the Metro boundary

- **Status:** Proposed
- **Date:** 2026-12-19

## Context

[Design 0005 §5 and §12](../design/0005-transcript.md#5-the-dom-boundary) run the transcript in
one Expo DOM component and restrict its mobile WebView to its own document. Expo SDK 58's
default DOM WebView lacks a navigation decision callback. Its DOM wrapper supports
`react-native-webview`, which provides the callback and receives the exact document URL.
That WebView interpolates its initial JSON into a JavaScript template literal. On Android the
generated HTML can also run before the document-start script installs the bridge globals.

## Decision

We use Expo's `react-native-webview` option and route the SDK's wrapper import through the
transcript adapter in Metro. The adapter permits the exact source URL selected by Expo and
uses fixed metadata to initialize the document. The DOM entry waits for those globals and the
native message channel before calling Expo's registration function. Expo then sends the feed
as JSON after the document reports ready. Metro checks the dependency graph for both adapters
when it serializes the corresponding transcript bundles.

## Consequences

The same feed and `TranscriptHost` API serve Electron, iOS and Android. The mobile startup
contract depends on two Expo SDK internals. If either override is absent, Metro stops the
relevant build. An Expo upgrade needs the bundle check and fresh mobile cold starts to
verify that both adapters still work.

## Alternatives

The default SDK 58 DOM WebView offers the normal bootstrap and lacks the navigation decision
callback required by the transcript. A custom native WebView would duplicate Expo's document
selection and bridge lifecycle on both platforms.
