# Running the Hermes Agent live tests

The opt-in `pnpm test:live` suite runs on Node.js 26 with its built-in `fetch`, `WebSocket`
and Web Crypto, plus an in-memory secret store. It exercises a real Hermes Agent; it is excluded
from `pnpm check` and CI. Its support helpers have ordinary Vitest unit tests.

Use a dedicated local host: the suite submits two prompts and deletes the sessions it creates.
The host needs a configured inference provider that streams text and meets Hermes Agent's
minimum 64K context requirement. The second prompt requests
200 short numbered lines so the suite can disconnect while a reply is streaming. Inference uses
that host's configured provider and may incur its usual cost.

| Variable | Value |
| --- | --- |
| `XOLO_LIVE_URL` | The Hermes Agent gateway's private HTTP origin, for example `http://127.0.0.1:49152`. Discover the actual port using the control socket below. |
| `XOLO_LIVE_TOKEN` | The gateway's deployment bearer token. Use the contents of the fresh token file created below. The OpenCode Go API key is not this token; it goes in `.env` (see below). |

## Start a host at Xolo's pin

Set `XOLO_ROOT` from the Xolo repository root, then clone Hermes Agent into a sibling
directory. The checkout command reads the pin from Xolo's contract.

```sh
export XOLO_ROOT="$PWD"
cd ..
git clone https://github.com/NousResearch/hermes-agent.git xolo-live-hermes
cd xolo-live-hermes
git checkout --detach "$(sed -n 's/^commit=//p' "$XOLO_ROOT/spec/hermes/contract.properties")"
uv sync --python 3.14 --extra web
export HERMES_HOME="$(mktemp -d)"
```

### Use the OpenCode Go provider

Xolo's `.env` holds the OpenCode Go key and is ignored by git. If
`$XOLO_ROOT/.env` does not exist yet, create it with the line below, put the key in
place of the placeholder, and restrict it with `chmod 600 "$XOLO_ROOT/.env"`.

```dotenv
OPENCODE_GO_API_KEY=YOUR_OPENCODE_GO_KEY
```

From the Hermes Agent checkout, copy that file to the temporary home and configure
the model. Hermes Agent loads its home's `.env` at startup.

```sh
install -m 600 "$XOLO_ROOT/.env" "$HERMES_HOME/.env"
cat > "$HERMES_HOME/config.yaml" <<'YAML'
model:
  default: deepseek-v4.1-flash
  provider: opencode-go
  api_mode: chat_completions
sessions:
  orphan_end_grace_s: 2
YAML
```

### Use another provider

Configure the model and credentials in the new home using a provider you have
access to. This example uses an OpenAI-compatible local inference server.

```yaml
model:
  default: YOUR_MODEL_NAME
  provider: custom
  base_url: http://127.0.0.1:YOUR_MODEL_PORT/v1
  api_key: YOUR_LOCAL_SERVER_KEY
sessions:
  orphan_end_grace_s: 2
```

### Start the gateway

The two-second grace is for this dedicated test host. The supported gateway at the pin uses
canonical sessions and reads `sessions.orphan_end_grace_s` (default 300 seconds).
`HERMES_TUI_WS_ORPHAN_REAP_GRACE_S` instead controls the legacy in-process backend's grace
(default 20 seconds); it does not shorten the canonical gateway's grace. Zero disables reaping,
so it cannot exercise this scenario.

Create a fresh deployment token without printing it, then start the gateway:

```sh
uv run python - <<'PY'
import os
import secrets
from pathlib import Path
path = Path(os.environ["HERMES_HOME"]) / "live-token"
path.write_text(secrets.token_urlsafe(32))
path.chmod(0o600)
PY
export HERMES_DASHBOARD_SESSION_TOKEN="file:$HERMES_HOME/live-token"
printf 'Test HERMES_HOME=%s\n' "$HERMES_HOME"
uv run hermes gateway run --no-supervise
```

Keep that process running and save the printed `HERMES_HOME` path for the next terminal.
Leave the Webapp disabled: this suite exercises the gateway's private
loopback HTTP/WS listener, including the 404 webapp-ticket fallback. Do not use the deprecated
standalone `hermes dashboard` or `hermes serve` backend.

## Run from the Xolo root

In another terminal, enter the Hermes Agent checkout and substitute the path printed by the
gateway for `/path/to/test-home`. The control socket returns the private listener's origin.

```sh
export HERMES_HOME=/path/to/test-home
uv run python - <<'PY'
import os
from pathlib import Path
from gateway.control_socket import query_gateway_control
reply = query_gateway_control(Path(os.environ["HERMES_HOME"]), "identify")
if not reply or not reply.get("api_origin"):
    raise SystemExit("The local gateway is not ready.")
print(reply["api_origin"])
PY
```

Use that origin as `XOLO_LIVE_URL`, then change to the Xolo repository root and run:

```sh
cd /path/to/xolo
export XOLO_LIVE_URL=http://127.0.0.1:PORT_FROM_IDENTIFY
export XOLO_LIVE_TOKEN="$(cat "$HERMES_HOME/live-token")"
export XOLO_LIVE_ORPHAN_GRACE_MS=2000
pnpm test:live
unset XOLO_LIVE_TOKEN
```

Both `XOLO_LIVE_URL` and `XOLO_LIVE_TOKEN` are required. With either missing, the command exits
non-zero and names both variables. The URL must have no credentials, query or fragment.
HTTP is allowed only where the client's existing local-host cleartext gate permits it.

`XOLO_LIVE_ORPHAN_GRACE_MS` defaults to 300000 and must match the host's grace, in milliseconds. The suite keeps the
socket down longer than that grace, then polls `session.events.since` until the host has freed the orphan's replay
ring, all within 90 seconds of reconnecting. Only a freed ring answers `latest_seq: 0` under a new `replay_epoch`;
the suite then repeats `session.resume` until the turn has settled. A ring that a long reply has overflowed answers
`truncated` with no events but keeps its watermark, so the suite keeps waiting instead of resuming and cancelling
the host's pending close. If the ring is not freed in time, the run fails. The wait uses `session.events.since`,
which reads the ring without attaching a viewer; `session.resume` is the call that would attach one.

On success, the suite has checked status, providers, deployment-token sign-in, ticket refusal and
fallback, `gateway.ready.replay_epoch`, `client.capabilities`, session listing, streaming to
completion, a reconnect whose replay comes through `client.hello`, and snapshot recovery after a
mid-stream drop. It verifies cleanup before returning. It records the method of each frame the
client sends, and for `client.hello` the sessions it holds watermarks for, never other params.

## Diagnose a failure

Output names the stage that failed. It deliberately omits upstream error text, response bodies,
credentials and socket URLs. Do not enable shell tracing or print the token while diagnosing a run.

Facts observed at the pinned gateway:

- `GET /api/status` is public. On the loopback deployment-token surface,
  unauthenticated `GET /api/auth/providers` returns 401; the bearer-authenticated route is usable.
- `POST /api/webapp/socket-ticket` returns 404 on the private gateway listener.
  `POST /api/auth/ws-ticket` returns 401 for the deployment token, without invalidating the token.
- A token-URL socket succeeds without an offered subprotocol. The host does not select
  `hermes-gateway-v1` on that path, so Node rejects a handshake that offers it.
- `gateway.ready` includes a non-empty process `replay_epoch`. Canonical session events have
  their own replay epoch.
- `gateway.ready` advertises `resumed_handshake: true` on the private listener, so the client opens
  every socket with `client.hello`, and a reconnect's replay arrives in its answer.
- Canonical session creation and resume do not accept `close_on_disconnect`; canonical prompt
  submissions need a unique submission id, and deletion uses revision-fenced `session.mutate`.

A failed run attempts cleanup in `finally`: it interrupts a turn that is still running, waits up
to 30 seconds for it to stop, then deletes the session. If a session cannot be removed, for example
because the host is unreachable, the failure names the step that did not work; inspect this run's
`xolo-live-` sessions before reusing the host. After testing, stop the dedicated gateway and remove
its temporary home and token.
