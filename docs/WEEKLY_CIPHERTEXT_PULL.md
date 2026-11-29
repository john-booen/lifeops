# Current-package Mac ciphertext pull

The previously accepted Mac job and read-only SSH receipt helper now use the complete service distribution. This is the same backup protocol and weekly selection logic, with package-relative imports and a complete-kit check before either CLI reads private settings. Original source and changes are recorded in `operations/weekly-pull/SOURCE-ORIGIN.json`. It preserves existing ciphertexts, source byte/mode/timestamp checks, trusted receipt bindings, same-request recovery and the explicit real-Google gate.

Build a kit for each actual OS/CPU with the trusted runtime manifest digest:

```sh
node scripts/prepare-recovery-kit.mjs --fictional \
  --runtime /ABS/VERIFIED_RUNTIME --manifest-sha256 TRUSTED_64_HEX_DIGEST \
  --out /ABS/NEW_KIT --with-weekly-pull
```

`--with-tests` additionally includes the original 13 weekly tests and isolated SSH fixtures. No configured account, private SSH key or age identity is included. Keep code separate from private job state, private Drive access settings, source spool and weekly ciphertext directory. Verify the delivered archive checksum and run `node /ABS/NEW_KIT/verify-recovery-kit.mjs` before use. Use an immutable code directory and a dedicated read-only SSH operator; permit only the exact source-helper command under the business user, never arbitrary Node commands.

The original `prepareWeeklyPull(newJobDirectory, configuration)` prepares a new private job. It binds the target, configuration and already verified host key. Configuration retains `fixtureOnly`, Shanghai time zone, fixed 15-minute retry, expected target digest, private SSH source, private Drive settings and separate weekly ciphertext root. It accepts no age decryption identity. The source helper verifies frozen intents, original receipts, public commit/manifest and actual ciphertext before exporting public metadata. It never creates a writer lock or modifies source bytes. Changes during a read cause a re-read or refusal.

```sh
node /ABS/MAC_KIT/operations/weekly-pull/weekly.mjs check --fictional /ABS/PRIVATE/Job
```

The job retains the latest available backup from each of four completed Shanghai weeks. It excludes the current incomplete week. A missing newly completed week stays visible as `awaiting-source`, retains the last success and retries later. Existing local ciphertext is rehashed even when the source receipt is unchanged; damage is preserved and reported rather than overwritten. Repeating a verified request does not re-download from the remote adapter. A killed process resumes its local index without inventing a second backup.

`weeklyLaunchAgentTemplate` generates an explicit temporary or future approved Mac job template with `RunAtLoad` and a 900-second interval. It generates no installation by itself. Actual rehearsal uses a unique temporary launchd label and removes it afterward; a RunAtLoad check is not evidence of a naturally elapsed week. Formal installation and real iCloud/Drive/device setup remain owner steps. Real Google mode additionally requires the original explicit provider declaration and `--connect-google`, after the corresponding account authorization. The flag does not grant owner consent.

For current-package rehearsal, `scripts/eval/current-weekly-pull.mjs --fictional` takes `--out`, `--owner-kit`, `--receiver-kit`, `--age-tool` and `--linux-age-tool`, all absolute explicit paths. It verifies separate native Mac and Linux ARM64 kits and uses a dedicated `colima-lifeops-fictional` Docker context without host data mounts. Original business assertions exercise actual pinned SSH, a low-privilege read-only helper, TLS ciphertext pull, no repeated download, temporary launchd, SIGKILL continuation, independent owner-side age restore and original confirmation/period/hard-deadline readback. Source bytes, permissions and timestamps must remain unchanged. The fixture generates a backup in the latest completed Shanghai week; it does not change the system clock or count fictional dates as natural use. Real Google requests and permanent background jobs are outside this rehearsal.
