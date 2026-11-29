# Existing LifeOps plugin: fictional shared client sample

This is a reversible sample under the approved two-Mac Obsidian entry structure.
It does not authorize a real installation, account, migration or writer switch.

`config.ts` runs before provider settings, Store, DeviceCoordinator, indexing,
bootstrap, journals, inboxes, AI or reminder schedules. A credential-free sticky
guard keeps a shared vault out of local processing even when device settings are
lost or corrupt. Ordinary vaults keep the existing startup. Shared credentials use
atomic device-only plugin settings under the native Electron profile, with
file/directory flush and readback before acknowledgement. A matching old app-local
record is adopted once. Environments without the native bridge retain the
vault-scoped app-local adapter; native Macs do not rely on browser-cache survival.
Credentials never enter normal synced plugin `data.json` or business exports.

`mount.ts` registers the existing LifeOps view and commands. The connection screen
and `controller.mjs` keep a failed or offline service in shared mode. The embedded
shared UI uses the existing origin/source-checked native message proxy; native
requestUrl adds credentials without exposing them to iframe JavaScript. Confirm,
Undo, forms and conversation use the same server and canonical task writer. There
is no renderer file-module import or separately installed shared-lab plugin.

The runtime source is derived from the accepted fictional R40 prototype. The
original seven file hashes and source commit are retained in
`runtime/provenance.json`. The host controller is adapted to a child Component;
its URL allowlist additionally admits the bounded original Undo detail lookup.
The mirror is intentionally adapted to retain current and previous owned copies;
unrecognized, edited or symlinked generations are preserved. No ledger or task
kernel implementation is copied or changed here.

Only `共享笔记/` participates in editable file synchronization. Other Markdown,
including an ordinary local diary, does not trigger that queue. Readable task and
conversation exports live under `LifeOps虚构共享镜像`, with an atomic CURRENT pointer.
The original file queue, recovery history checks and working-copy export remain.
Working-copy import previews the exact backup and entire checksummed plugin
package, then restores to a new protected existing-plugin vault without a device
credential. New vault guards carry an instance identity so a recycled path cannot
reuse its prior app-local login. A restored HTTPS requirement survives loss of app-local credentials.
The restored file queue stays held until its original history is reviewed; the
shared UI can review browser and native state together before resuming.

Use `scripts/prepare-shared-client-fixture.mjs` to prepare a NEW isolated vault from
the exact packaged candidate. Existing directories are refused, including empty
ones. This sample does not switch an existing processing Mac into shared mode.
