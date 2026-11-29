# Morning delivery fallback in the current operations kit

This is the original planned Mac check for a missing morning briefing. It reads a public delivery status through the service user's read-only helper and retains a local warning after 07:30 Shanghai time if delivery cannot be verified. It never sends another briefing, changes a task, invokes a model or reads platform credentials. The original source and assertions are identified in `operations/morning-watch/SOURCE-ORIGIN.json`.

Prepare each platform kit with the trusted complete runtime manifest:

```sh
node scripts/prepare-recovery-kit.mjs --fictional \
  --runtime /ABS/VERIFIED_RUNTIME --manifest-sha256 TRUSTED_64_HEX_DIGEST \
  --out /ABS/NEW_KIT --with-weekly-pull --with-morning-watch
```

`--with-tests` includes the original thirteen morning checks, an added current-generation retention case and isolated SSH fixtures. The unchanged Runtime is separate from the private service, Mac watch state and SSH settings. Both CLIs verify the entire native kit before reading private data. No configured account, SSH key or business data is included.

The server-side command is:

```sh
node /ABS/LINUX_KIT/operations/morning-watch/server-status.mjs \
  --fictional /ABS/PRIVATE/Server --date YYYY-MM-DD
```

Permit only this fixed helper under the business user through an unprivileged SSH operator. It verifies the original core generation, service history, SDK identity, intended recipient and original platform receipt. It reports date, revision, service/platform identity digests and generated/queued/platform-acknowledged status. It does not open the writer or alter source bytes. Platform acknowledgment does not establish that a phone displayed or a person read the briefing.

The Mac entry is:

```sh
node /ABS/MAC_KIT/operations/morning-watch/watch.mjs \
  check --fictional /ABS/PRIVATE/MorningWatch
```

`prepareWatch(newDirectory, configuration)` retains the original explicit service space, platform identity, SSH paths/account and optional private `sshConnection={port,identityFile,knownHostsFile}`. Keep `notificationsEnabled:false` during setup. A real host key must be verified through an already trusted owner channel. No password, model key, AppSecret or age identity belongs in the watch configuration. Do not permit arbitrary Node commands or accept a new host key automatically.

Before 07:30 the job performs no remote check. Afterward it warns for missing, queued, unreachable or mismatched sources. Only the same day's verified original platform receipt suppresses the warning. Warning attempts are persisted before notification; concurrent/restarted jobs cannot request a duplicate on the same day. An interrupted or failed OS request remains visibly unconfirmed/failed and is not represented as a displayed notification. A later verified delivery can update the local state. The next Shanghai day has its own check.

`launchAgentTemplate` generates 07:30 plus RunAtLoad XML. Formal installation, actual Mac notification permission/display and real cloud/Tailscale/device acceptance remain owner steps. A temporary launchd run before 07:30 proves startup and the early no-probe rule, not a natural morning trigger or SSH request in that launchd run. The separate explicit-time SSH fixture checks queued/acknowledged transitions without changing the OS clock. Notifications use callbacks or remain disabled during fictional acceptance.

The added case keeps the original platform acknowledgment valid after 25 further operations and pruning prior generations, with all source bytes/timestamps unchanged. To run these fourteen groups, set `LIFEOPS_CORE_PREBUILT=/ABS/KIT/Runtime/core`, change the working directory to that kit, then run `node --test operations/morning-watch/watch.test.mjs`. `scripts/eval/current-morning-watch.mjs --fictional --out /ABS/NEW_EVIDENCE --owner-kit /ABS/MAC_KIT --receiver-kit /ABS/LINUX_ARM64_KIT` performs actual pinned SSH, source read-only checks, wrong host/identity/arbitrary-command refusal, queued/acknowledged reconciliation and a temporary Mac task. It uses the dedicated fictional Colima context without host data mounts and removes temporary identities/tasks/containers even after failure. It does not install a permanent notification job or touch the daily vault.
