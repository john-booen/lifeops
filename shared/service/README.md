# LifeOps shared-service integration source

This is the complete fictional shared-service source used for integration development. It is separate from the ordinary Obsidian plugin entry in `src/`. It does not constitute acceptance for real devices, real accounts, real data migration or a production cloud deployment.

The service runs the original LifeOps `AgentLoop`, `AgentRuntime`, Store and operation ledger through the local SDK port. One server owns writes; Mac/phone clients submit stable operation IDs and read the same conversations, proposals and receipts. Pending input is retained locally, conflicts preserve originals, and approval is bound to the original target/version. The service never sends trading orders.

Included source covers shared ideas/tasks, conversations, notes, habits, explicit confirmation/cancellation/Undo, cross-week ranges and independent deadlines, device enrollment/revocation, morning/evening jobs, fictional Feishu integration, and encrypted-backup/Drive adapters. Real external providers remain disabled unless explicitly configured.

## Dependencies and core selection

Use Node 25.9.0 and the committed lockfiles. From the repository root:

```sh
npm ci --ignore-scripts --no-audit
npm ci --prefix shared/service/core-runtime --ignore-scripts --no-audit
npm ci --prefix shared/service/feishu-sdk --ignore-scripts --no-audit
```

The plugin development line and the frozen shared core have distinct acceptance scopes. The shared core source is retained under `source/shared-core-c8e824f`; that is a source snapshot, not an installed plugin release. Its exact accepted seven-file compiled fixture is in `scripts/eval/shared-native-runtime/core/`.

For tests that compile isolated cores, prepare a clean source worktree:

```sh
git worktree add ../lifeops-shared-core source/shared-core-c8e824f
ln -s "$PWD/node_modules" ../lifeops-shared-core/node_modules
export LIFEOPS_CORE_SOURCE="$(cd ../lifeops-shared-core && pwd)"
export LIFEOPS_CORE_PREBUILT="$PWD/scripts/eval/shared-native-runtime/core"
```

Rebuilding from another checkout location may change generated source annotations and therefore the core fingerprint. Use the frozen compiled fixture when reproducing its original compatibility evidence; do not substitute a differently fingerprinted core into an existing data folder.

## Run a separate fictional service

Choose two nonexistent directories. The owner setup holds only a fictional local device credential and must stay outside the business backup:

```sh
node shared/service/server.mjs --fictional \
  --core-bundle "$LIFEOPS_CORE_PREBUILT" \
  --data-dir /absolute/new-fictional-service \
  --owner-vault /absolute/new-fictional-owner \
  --port 18777
```

Normal restarts omit `--owner-vault`. The default listener is loopback. Do not point this integration entry at an ordinary Obsidian vault. New core identities, lost credentials and restored histories require explicit review; the service does not silently adopt a different business history.

## Tests

Tests use fictional data, scripted/local model adapters and temporary directories. They do not use real provider credentials. For example:

```sh
node --test shared/service/idea-task-command.test.mjs \
  shared/service/core-runtime/idea-task-actions.test.mjs \
  shared/service/core-runtime/fact-bridge.test.mjs
```

All `*.test.mjs` files can be run with Node's test runner and bounded concurrency. `core-runtime/idea-task-cli.integration.mjs` and `fact-transfer-cli.integration.mjs` separately exercise actual process termination/recovery. `backup-age/real-age.test.mjs` additionally needs a verified local age tool; it is not silently counted as passed when unavailable.

Historical 0.5.133/135/137 code fixtures are readable text modules. `PINNED.json` retains their original gzip audit hashes and pins every extracted file. The fixture loader verifies the original core/migration/form fingerprints before materializing a new temporary bundle; migration/Undo assertions remain unchanged.

Unsubmitted task creation/edit forms now retain the original context, edited fields, period and independent hard deadline across reload, offline use and local backup/restore. Explicit submission atomically transfers the exact draft to its stable queue ID; conflicting tabs retain both originals. The original target/version is not silently rebound. Opening Edit on the current record starts from that current version when only stale drafts remain; those original drafts stay available separately.

`SOURCE-ORIGIN.json` records the R45 source export (`aa1cd33`, following R43) and the mapping to this directory. Production module bytes are preserved. Internal planning notes, personal records, private Git history and binary fixture containers are not imported. Public documentation and fixture-loading transport are recorded separately from the original private-package acceptance.

## License

LifeOps source is MIT licensed; see `LICENSE`. The code-only fixtures include YAML implementation code; its original license is in `licenses/yaml-LICENSE`. External dependencies retain their own package licenses.
