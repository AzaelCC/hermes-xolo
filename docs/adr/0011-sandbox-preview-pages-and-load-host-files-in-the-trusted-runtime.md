# ADR 0011: Sandbox `::preview` pages without network access, and load host files in the trusted runtime

- **Status:** Proposed
- **Date:** 2026-12-10

## Context

A reply can show files that live on the host's disk: images in its Markdown, files sent with
`MEDIA:` lines, and `::preview` pages, which are HTML files the agent wrote. PRD 0001 asks for all
three loaded through the host (R26, R28), and for a `::preview` page to be interactive, sized to its
content, and sandboxed so that it cannot reach the host, the app, its storage or other pages (R28).

The forces:

- **All traffic to a host goes through `@xolo/hermes-client`** (AGENTS.md). The bearer lives in the
  trusted runtime, which on desktop is Electron main (design 0001 §8).
- **The transcript is one Expo DOM component** (ADR 0005), a WebView on mobile. It draws
  agent-written content, so it must be treated as untrusted and hold no secret.
- **The host already serves these files** to remote clients as data URLs: `GET /api/media`,
  `GET /api/files/read` and `GET /api/media/proxy` (`hermes_cli/web_routers/files.py`), behind its
  own path policy and size caps.
- **Hermes Desktop** renders a `::preview` page live for a local host, in an
  `allow-scripts`-only iframe from `srcdoc` with network access, and for a remote host falls back to
  a file card (`components/assistant-ui/inline-preview-directive.tsx`). Its renderer has no
  Content-Security-Policy. Xolo's has one: `script-src 'self'` (`apps/desktop/src/app-protocol.ts`),
  which a `srcdoc` frame inherits.

## Decision

We load host files only through a `HostFiles` module in `@xolo/hermes-client`, built on
`HostApi.request`. The transcript asks for a file through a callback and receives a data URL. It
never gets a URL that carries a credential, and it never talks to the host.

We render a `::preview` page in an iframe with `sandbox="allow-scripts"` and no other token, so it
has an opaque origin. We inject a Content-Security-Policy that blocks every connection
(`connect-src 'none'`, no forms, no frames) while allowing scripts, styles, images and fonts from
`https:`, `data:` and inline. We also inject a `window.hermes.send` that tells the page it cannot
send messages. On mobile the page comes from `srcdoc`. On desktop main serves it once, from a
protocol of its own (`xolo-preview:`), with that policy as its header, so the app's own policy stays
as strict as it is.

The details are in design 0005 §6.7 and §8.

## Consequences

- Easier: one path for every host file, under the host's own rules, with no token outside the
  trusted runtime. A page cannot exfiltrate through `fetch`, XHR, WebSockets or forms, cannot act on
  the host even where the host trusts the device's network, and cannot read the app.
- Harder: a page that fetches data at run time (an API call, a JSON file next to it) does not work
  in Xolo; it must be one self-contained file, which is what agents usually write. Relative assets
  next to the page do not load either, as in Hermes Desktop.
- A page and a Markdown image can still load public resources from `https:`, which tells those
  servers the device's address. Hermes Desktop does the same.
- Files reach the transcript as base64, a third larger than the file, so Xolo caps an inline image
  at 10 MB and a page at 2 MB, under the host's caps.
- Desktop keeps a second protocol in main, with its own tests, and two allowances in the app's
  policy: `https:` images and frames from `xolo-preview:`.
- We must check the sandbox on each platform with a hostile page (design 0005 §13 item 6).

## Alternatives

- **Hermes Desktop's frame as is, with network access.** Closer to Desktop for a local host, and
  pages that fetch would work. But R28 asks that a page cannot reach the host, and on a LAN or a
  tailnet a page with network access can send requests to it and to other devices.
- **No scripts** (sanitized HTML, as Hermes Desktop does when it opens a remote page in the browser).
  Safest, but R28 asks for an interactive page.
- **`srcdoc` on desktop too,** with `'unsafe-inline'` scripts in the app's own policy. It weakens the
  policy of the whole app to serve one feature.
- **Let the transcript fetch host files itself,** with a ticketed URL (`/api/files/ticket`). Fewer
  copies of the bytes, but a credential-bearing URL would sit inside the untrusted WebView, and the
  traffic would bypass `@xolo/hermes-client`'s cleartext gate.
- **Open `::preview` pages in the system browser.** No sandbox to build, but the page leaves the
  reply, and a browser tab is not sandboxed from the user's other sites.
