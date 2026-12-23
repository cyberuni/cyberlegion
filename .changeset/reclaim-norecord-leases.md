---
'cyberlegion': minor
---

`unit prune` now releases a worktree lease whose holder (`cyberlegion:<id>`) has no unit record, including locks written under the old `@cyberuni/agent-harness` tag, once the worktree is clean, its work has landed, and no session works inside. A lease it keeps is listed with the reason. The `pruned` list gains `worktree` and `reason` columns, and `--dry-run` reports such a lease as `prune`. New export: `releaseOrphanLeases`.
