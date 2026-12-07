# Spike #22 prototype (throwaway)

Never opened as a PR; deleted after ADR 0005 merges. No production code comes out of it.

- `packages/hermes-vendored`: Hermes Agent's `apps/shared/src` files at `7e39facb`, **unchanged**, plus
  Hermes' own tests for them and a portable stream/drop/replay scenario.
- `packages/probe`: runtime checks and the live-host probe (ticket, dial, stream, recover).
- `apps/mobile`: Expo app, one self-test screen. `platform.ts` (native) / `platform.web.ts` (Electron).
- `apps/desktop`: Electron shell that loads the react-native-web build from `app://xolo/`.

## Commands (from `spike/`)

| What | Command |
|---|---|
| Install | `pnpm install` |
| Type-check + Hermes' tests, all packages | `pnpm check` |
| Desktop app | `pnpm --filter @xolo/desktop start` |
| Desktop self-test, headless | `pnpm --filter @xolo/desktop autotest` |
| Android (USB debugging on) | `cd apps/mobile && pnpm exec expo run:android --device --variant release` |
| iPhone / iPad (Mac + Xcode, free provisioning) | `cd apps/mobile && pnpm exec expo run:ios --device --configuration Release` |

## On each device

1. Open the app: the log shows the engine, runtime checks (`ok`/`FAIL`) and `REPLAY SCENARIO: PASS`.
2. Enter the host URL, session token and (optionally) one custom header; tap **Connect, stream, recover**.
   Expect `GATEWAY CONNECT: PASS`.
3. When the log says "drop the network now", turn on airplane mode for ~10 s, then off. Expect
   `reconnected on attempt N` and `STREAM+RECOVER: PASS`.
4. Kill and reopen the app: expect "restored host and token from the secret store".

Copy the log into the spike notes for the platform.
