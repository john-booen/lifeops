# Owner-held recovery for the current fictional service

These operations connect the original owner-offline recovery format to the current complete service distribution. The original material validation, business/configuration ciphertext binding, source fingerprints, new-directory reservation, signing identity and business assertions remain in force. `operations/offline-recovery/SOURCE-ORIGIN.json` identifies the original source and the small transport/packaging changes. No private repository history or personal records are included.

The owner keeps the age decryption identity on their Mac. The server seals two bound ciphertexts with the public age recipient: business state and offline account configuration. A backup of business state alone does not reconstruct account configuration. The owner decrypts in memory and sends a bounded private stream to a separate receiver. The receiver never takes an age identity or age executable. After recovery, provision new device credentials; old credentials are not restored.

## Prepare a kit for each OS and CPU

Start with an independently verified complete runtime from `scripts/package-shared-service.mjs`. Take its `DISTRIBUTION.json` SHA-256 from a trusted delivery record. In the public source checkout:

```sh
node scripts/prepare-recovery-kit.mjs --fictional \
  --runtime /ABS/VERIFIED_RUNTIME \
  --manifest-sha256 TRUSTED_64_HEX_DIGEST \
  --out /ABS/NEW_KIT
```

The builder verifies all original runtime files and seven frozen core files before creating output. Existing output directories are refused. The `Runtime` subtree is copied byte for byte, without rebuilding the core. Operations sit beside it and bind only their package-relative imports. `RECOVERY-KIT.json` records every file, the runtime manifest and the original five core fingerprints. Keep the kit in an immutable code directory, separate from writable data. Verify the delivered archive checksum independently, then run `node /ABS/NEW_KIT/verify-recovery-kit.mjs`. Execution checks the actual OS/CPU. Cross-platform read-only preparation is allowed; it is not execution acceptance.

Use `--with-tests` only to include the original six recovery tests. They need the kit's `Runtime/core` in `LIFEOPS_CORE_PREBUILT` and an independently verified age descriptor in `LIFEOPS_AGE_TOOL`. The separate `scripts/owner-recovery` tests cover changed packages, occupied output, platform mismatch, private input and SSH escape boundaries. An altered receiver exits before waiting for private stdin.

## Local owner recovery

All owner identity, cipher directories, age descriptor and settings paths must be explicit. Keep cipher directories mode 0700 and sensitive files mode 0600, including after transfer or unpacking. Extract into a new private directory with a restrictive umask; some archive filters discard directory modes. The tool refuses widened permissions.

```sh
node /ABS/OWNER_KIT/operations/offline-recovery/owner-cli.mjs --fictional \
  --pair /ABS/PRIVATE/OfflinePair \
  --identity /ABS/PRIVATE/owner-age-identity.txt \
  --destination /ABS/PRIVATE/NewServer \
  --core-bundle /ABS/OWNER_KIT/Runtime/core \
  --age-tool /ABS/PRIVATE/verified-age-tool.json
```

The default receiver is a separate local process. `--core-bundle` must be the verified kit's own core. The receipt reports no owner identity and no restored device credentials. Do not replace an existing data directory.

## Pinned SSH fictional rehearsal

Add `--ssh-settings /ABS/PRIVATE/ssh.json` to select a separately prepared receiver kit. The settings file has exactly these fields:

```json
{
  "format": "lifeops-fictional-owner-ssh-v1",
  "fixtureOnly": true,
  "host": "127.0.0.1",
  "port": 2222,
  "user": "fictional",
  "identityFile": "/ABS/PRIVATE/ssh-authentication-key",
  "knownHostsFile": "/ABS/PRIVATE/verified-known-hosts",
  "remoteNode": "/opt/fictional/node/bin/node",
  "receiverCli": "/opt/fictional/kit/operations/offline-recovery/receiver-cli.mjs",
  "coreBundle": "/opt/fictional/kit/Runtime/core"
}
```

The SSH authentication key is separate from the age decryption identity. Obtain the server's public host key through an already trusted administrative channel. Do not replace verification with an unauthenticated first-use scan. The tool uses the system SSH client, mandatory strict host-key checking, a private known-host file, batch public-key authentication and no connection sharing, user SSH configuration or proxy command. The current adapter is explicitly limited to a loopback VM endpoint and safe absolute receiver paths. A changed pinned host key fails without a new destination.

The age identity path is used only by the owner process; neither it nor its contents enter remote arguments or the recovery stream. Decrypted business/configuration is never printed as a transport mechanism. The remote command accepts bounded stdin and restores to a new private target. Receipt output is bounded and must explicitly report success. The private input buffer is cleared on exit; this is not a claim that every JavaScript object is securely erased.

`scripts/eval/owner-recovery-ssh-peer.mjs` supplies an actual HTTPS model and official-SDK loopback peer for an independent owner harness. It creates a real confirmation card with no task/ledger write, durably queues the approval, seals both ciphertexts, deletes original business/configuration/access files and waits for owner recovery. After recovery it checks fresh owner access, old credential rejection, one saved period task with a separate hard deadline and byte-for-byte task/ledger stability on repeated signed cards. Temporary owner identities and fictional directories must be removed after either success or failure.

## Acceptance boundaries

The actual owner-to-VM chain is Mac ARM64 to Linux ARM64. The separately accepted complete Linux x64 distribution has systemd kill/restart and independent plain-backup recovery evidence. Those results do not establish encrypted SSH recovery on x64, real cloud deployment, actual Feishu/Google/model accounts, physical two-Mac/Android acceptance or real-data migration. The original six local recovery tests and prior full product/model/native results retain their own scopes; do not add their counts together or repeat them for an unchanged packaging import.

Real providers, purchases, personal records and a writer/reminder switch remain owner decisions. This fictional-only tool preserves the loopback material restriction; it is not a silent production migration entry.
