# Hermes gateway contract (vendored)

`gateway-contract.openrpc.json` is Hermes Agent's machine-readable description of its gateway
WebSocket protocol: every JSON-RPC method, server-to-client request and event notification, with
JSON Schemas for their payloads. Hermes generates it from its Pydantic models
(`scripts/gen_gateway_contracts.py` in hermes-agent), so it is the protocol's source of truth.

Xolo never hand-writes these types. The Android build generates Kotlin from this file
(`android/codegen`, output under `android/protocol/build/generated`).

- `contract.properties` records the hermes-agent commit the copy was taken from.
- Update it with `python scripts/update_hermes_contract.py <hermes-agent checkout>`, then run the
  Android checks: a field Hermes renamed or removed shows up as a compile error.

The file is © Nous Research, MIT License (see `NOTICE` at the repository root).
