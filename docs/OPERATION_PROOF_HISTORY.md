# Optional original operation proof history

The shared host opts in with the fourth LifeOpsStore constructor argument
`{operationLedgerHistory: "proofs-v1"}`. Existing desktop stores keep their
previous behavior. This is an original ledger persistence policy, not a second
task, habit, or conversation database.

The hot ledger retains at most 500 rows and up to 32 recent complete undo
records within a 512 KiB payload budget. A newly settled current result remains
full until the next claim so its native receipt evidence can be checked. Older
undo payloads and evicted terminal rows retain their exact JSON
values in a content-addressed proof store. Content-defined chunks and shared
chunk-list nodes avoid copying each whole database snapshot into every archive
record. The index in the hot ledger binds operation IDs, original record hashes,
statuses and roots. Proof nodes are written and read back before the index can
publish or discard a hot row. Failed publication leaves the old ledger valid;
unreferenced complete nodes may be reused on retry.

`readRecord`, `readFullHistory`, `readSettledOperations` and duplicate claims use
the original proofs. A changed payload under an old operation ID is a collision;
reverted IDs cannot execute again. `verifyLedgerProofHistory` decodes the same
records from an independent file set and can check all proof files, including
unreferenced nodes. Missing, corrupt, mismatched or unsupported proofs refuse.
Individual decoded records are bounded to 32 MB, nodes have strict bounds, and
the enclosing service backup keeps its explicit file and byte capacity limits.
Capacity errors never truncate source facts or turn missing proof into success.

Before undo, one exact original record is materialized and pinned in the hot
ledger. Its write order and other original fields stay unchanged. Native undo
therefore takes an ordinary full-row WAL snapshot, and the frozen
ledger-revert-v1/v2 reconstruction algorithms remain unchanged. The pin is
released only after native recovery permits ledger writes; stale pins are
cleared under a new owner session. Current owners never steal executing claims.

For the opted-in native Fact host, an unfinished claim from a previous owner can
be retried only after native recovery is settled. The shared request layer must
also preserve the exact original command and restrict automatic redispatch to
deterministic fact operations. Interrupted model turns keep their separate
review policy and do not gain automatic model redispatch.

The shared file host is responsible for atomic exclusive creation and recovery
of its own temporary files. A real writer still needs the existing single-writer
claim. Complete service backups must include the proof store, not just the hot
ledger or readable task mirror. This policy does not authorize real-data
migration, an old-reader downgrade, or installation into a daily vault.
