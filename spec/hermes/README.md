# The Hermes Agent pin

`contract.properties` records the hermes-agent commit Xolo builds against. The client files in
[`packages/hermes-vendored/src`](../../packages/hermes-vendored/src) are copied unchanged from
`apps/shared/src` at that commit ([ADR 0006](../../docs/adr/0006-vendor-hermes-typescript.md)).
The live test suite runs against a Hermes Agent at the same commit.

Never edit `contract.properties` or the vendored files by hand. To re-pin:

```sh
pnpm hermes:repin <path to a hermes-agent checkout at the new commit>
pnpm check
```

The script copies the files, rewrites `contract.properties`, and fails without writing anything if
a file is missing, the checkout has local changes to them, or their imports reach outside the
vendored set. Commit the new files and `contract.properties` with whatever the new code breaks.

CI runs `pnpm hermes:verify`, which downloads the files at the pinned commit and fails unless the
vendored copy matches them byte for byte.
