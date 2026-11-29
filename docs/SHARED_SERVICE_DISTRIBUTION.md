# Shared service distribution

The ordinary Obsidian plugin and this fictional shared service have separate installation and acceptance scopes. The current service source is R45/aa1cd33, using the unchanged frozen core c8e824f. Do not install this directory over an ordinary vault.

Build a complete package on its target OS/CPU from a clean checkout:

```sh
node scripts/package-shared-service.mjs --fictional --out /absolute/new-runtime
node /absolute/new-runtime/verify-runtime.mjs
```

The builder verifies the original service source and all seven frozen core files, copies production files and installs the exact YAML/esbuild/official Feishu SDK locks. It does not compile a different core. Package metadata records actual OS, CPU, Node, source and every file hash. Existing output directories are refused. The finished package runs independently of this checkout and contains no personal records or configured credentials.

For Ubuntu x64, download the original `shared-service-linux-x64` artifact from the corresponding successful **Shared service Linux distribution** run. Verify its archive against the trusted run's SHA256SUMS, unpack into a new directory and run `node verify-runtime.mjs`. The manifest refuses a different OS/CPU. The GitHub artifact also contains the original CLI and systemd results; failed attempts remain separate.

Provision a new fictional service and a separate owner directory as the intended unprivileged account:

```sh
node /ABS/RUNTIME/prototypes/shared-lifeops/server.mjs --fictional \
  --core-bundle /ABS/RUNTIME/core --data-dir /ABS/PRIVATE/Core \
  --owner-vault /ABS/NEW_OWNER --port 18777
```

Normal restarts omit `--owner-vault`. `lifeops.service.example` is a template: set the absolute Node, immutable code and private writable-data paths; create the dedicated account and data parent first. It verifies the complete runtime before each start, runs the original CLI and restarts it after failure. Installing or starting a real host is a separate authorized action. Private model/Feishu/backup/TLS settings belong under the writable data parent. Remote access keeps the original private HTTPS and device-authentication guards; use the original `--origin` option.

For independent restore, stop the old writer, use the included original `backup-cli.mjs restore --fictional --core-bundle /ABS/RUNTIME/core --backup /ABS/BACKUP.json --folder /ABS/NEW/Core`, provision a fresh owner and compare the restored facts before re-enabling clients. The package's encrypted-backup adapters additionally require a separately verified age tool and the owner's explicit public recipient. Decryption identity stays with the owner. Real provider account and encrypted SSH acceptance are distinct from the package's original CLI/plain restore checks.

Task forms and other unsubmitted browser originals remain in that browser's local backup. Download those originals separately before moving a device. Server backup, local browser backup and device login are separate; do not silently copy device credentials during recovery.

CI builds on actual Linux x64, loads the packaged official SDK without connecting an account, runs the original CLI, verifies linked tasks/real confirmation/no-write/duplicate/independent restore, installs a temporary unprivileged systemd service, kills its actual main process and independently restores after deleting the source. It removes only its own temporary service, user and directories. It does not repeat the accepted core/model/Obsidian suites or count this as real-device/cloud acceptance.
