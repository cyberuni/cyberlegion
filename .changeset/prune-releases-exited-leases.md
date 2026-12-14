---
'cyberlegion': minor
---

`unit prune` now releases the worktree lease of an exited unit once its work has landed, and deletes the unit as `unit close` would. Before, only `unit close` released a lease, so a unit that exited without a close held its worktree for good. A lease is released only when the unit is exited, no other record points at the worktree, the checkout is clean, and its branch is reachable from the default branch. The checkout stays on disk for the next `acquire` to recycle. Library callers get the same pass as `releaseExitedLeases`. The `unit prune` list gains a `lease` column (`released`, `lost`, or `-`).
