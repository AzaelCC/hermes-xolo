# ADR 0011: Sandbox `::preview` pages in an opaque origin, and load host files through the trusted runtime

- **Status:** Proposed
- **Date:** 2026-12-10

## Context

A reply can show files that live on the host's disk: images in its Markdown, files sent with
`MEDIA:` lines, and `::preview` pages, which are HTML files the agent wrote. PRD 0001 asks for all
three loaded through the host (R26, R28), and for a `::preview` page to be interactive, sized to its
content, and sandboxed so that it cannot use the user's sign-in to the host, or reach the app, its
storage or other pages (R28).

The forces:

- **All traffic to a host goes through `@xolo/hermes-client`** (AGENTS.md). The bearer lives in the
  trusted runtime, which on desktop is Electron main (design 0001 §8).
- **The transcript is one Expo DOM component** (ADR 0005), a WebView on mobile. It draws
  agent-written content, so it must be treated as untrusted and hold no secret.
- **The host already serves these files** to remote clients as data URLs: `GET /api/media`,
  `GET /api/files/read` and `GET /api/media/proxy` (`hermes_cli/web_routers/files.py`), behind its
  own path policy and size caps.
- **Hermes Desktop** renders a `::preview` page live for a local host, in an `allow-scripts`-only
  iframe from `srcdoc` with network access, and for a remote host falls back to a file card
  (`components/assistant-ui/inline-preview-directive.tsx`). Its renderer has no
  Content-Security-Policy. Xolo's has one, with `script-src 'self'`
  (`apps/desktop/src/app-protocol.ts`), and a `srcdoc` frame inherits it.
- **The maintainer chose to keep it simple** (2026-12-10, in the design session for #24): pages may
  use the network, as in Hermes Desktop.

## Decision

We load host files only through a `HostFiles` module in `@xolo/hermes-client`, built on
`HostApi.request`. The transcript asks for a file through a callback and receives a data URL. It
never gets a URL that carries a credential, and it never talks to the host itself.

We render a `::preview` page as Hermes Desktop does: an iframe with `sandbox="allow-scripts"` and no
other token, so it has an opaque origin, with network access and Desktop's theme prelude. We also
inject a `window.hermes.send` that tells the page it cannot send messages. On mobile the page comes
from `srcdoc`. On desktop main serves it once from a protocol of its own (`xolo-preview:`), so it
does not inherit the app's policy and the app's policy stays as strict as it is.

The details are in design 0005 §6.7 and §8.

## Consequences

- Easier: one path for every host file, under the host's own rules, with no token outside the
  trusted runtime. Pages behave as they do in Hermes Desktop, CDN libraries and fetched data
  included.
- A page cannot read the app, its storage, its cookies or its bridge, cannot navigate the window,
  and cannot use the user's sign-in: the bearer stays in the trusted runtime and is never a cookie
  a request could carry. It can still send requests on the device's network, to the host and to
  other devices, without credentials, and tell the servers it loads from the device's address.
  Hermes Desktop accepts the same.
- Files reach the transcript as base64, a third larger than the file, so Xolo caps an inline image
  at 10 MB and a page at 2 MB, under the host's caps.
- Desktop keeps a second protocol in main, with its own tests, and two allowances in the app's
  policy: `https:` images and frames from `xolo-preview:`.
- We must check the sandbox on each platform with a hostile page (design 0005 §13 item 6).

## Alternatives

- **No network access** (`connect-src 'none'` injected into each page). It stops a page from sending
  requests on the device's network, but breaks pages that fetch data. The maintainer chose
  Desktop's behaviour for now; it can be tightened later without changing how files load.
- **No scripts** (sanitized HTML, as Hermes Desktop does when it opens a remote page in the browser).
  Safest, but R28 asks for an interactive page.
- **`srcdoc` on desktop too,** with `'unsafe-inline'` scripts in the app's own policy. Less code, but
  it weakens the policy of every screen to serve one feature.
- **Let the transcript fetch host files itself,** with a ticketed URL (`/api/files/ticket`). Fewer
  copies of the bytes, but a credential-bearing URL would sit inside the untrusted WebView, and the
  traffic would bypass `@xolo/hermes-client`'s cleartext gate.
- **Open `::preview` pages in the system browser.** No sandbox to build, but the page leaves the
  reply.
