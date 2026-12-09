# Security policy

## Reporting a vulnerability

Report it privately, through GitHub's private vulnerability reporting: open the repository's
[Security tab](https://github.com/AzaelCC/hermes-xolo/security) and choose "Report a vulnerability", or
go straight to the [report form](https://github.com/AzaelCC/hermes-xolo/security/advisories/new).

**Do not report a vulnerability in a public issue, pull request or comment.** A public report
tells everyone before there is a fix.

Say what you found, which part of Xolo it is in, how to reproduce it, and what an attacker gains.
A host address, token or password you used to reproduce it does not belong in the report: describe
the setup instead.

Xolo is looked after by a maintainer, not a security team, so replies are best-effort and no
response time is promised. The report stays private between you and the maintainer until a fix
exists.

## Supported versions

None yet. Xolo is pre-alpha and has no release, so there is no version to support. Report against
the latest `main`; fixes land there.

## What counts

Xolo handles host addresses, passwords, session tokens and sign-in tickets for Hermes Agent hosts.
Anything that exposes one of them (in a log, an error message, UI state, a URL or the renderer of
the desktop app), that lets another program or web page capture a sign-in, or that sends traffic
to a host without going through the client's cleartext check is in scope. [Design 0001
§8](docs/design/0001-hermes-client.md#8-security-and-privacy) says what the client promises.

A vulnerability in Hermes Agent itself is not Xolo's to fix: report it to that project, following
[its security policy](https://github.com/NousResearch/hermes-agent/blob/main/SECURITY.md).
