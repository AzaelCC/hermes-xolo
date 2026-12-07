# ADR 0004: All interactive sign-in happens in the browser, returning to a loopback redirect

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Hermes offers native apps an RFC 8252 sign-in: the app opens `/auth/native/authorize` in the system
browser with a PKCE challenge, the user signs in there, and Hermes redirects to the app with a code
the app exchanges for bearer tokens (`/auth/native/token`, refreshed with `/auth/native/refresh`).
Hermes accepts only loopback redirect URIs (`http://127.0.0.1:<port>` or `[::1]`); it rejects custom
URL schemes, `localhost` and fragments. Password providers are sent to Hermes' own `/login` page
inside the same browser flow.

`ARCHITECTURE.md` originally listed "password, session token, OIDC with PKCE through Custom Tabs" as
three methods, and assumed a custom-scheme redirect.

## Decision

We sign in through the browser for every interactive provider, password and OIDC alike: a Custom
Tab opens Hermes' native authorize page, and a short-lived listener bound to `127.0.0.1` on an
ephemeral port receives the redirect. The app never shows its own password field. The only other
method is pasting a session token the host's operator provisioned.

## Consequences

- Xolo never handles a user's password; Hermes and the identity provider do.
- One code path covers every provider Hermes supports, including ones added later.
- The app must keep a loopback listener alive while the browser is in front. If Android kills the
  app's process meanwhile, the sign-in fails and the user starts it again.
- Details are in [design 0001 §4](../design/0001-hermes-client.md#4-sign-in).

## Alternatives

- **Custom URL scheme or App Link redirect**: rejected by Hermes.
- **An in-app password form posting to Hermes' login endpoint**: the app would handle passwords,
  and it would need a second code path next to OIDC.
