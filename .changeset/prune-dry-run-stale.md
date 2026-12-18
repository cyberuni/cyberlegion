---
'cyberlegion': minor
---

`unit prune --dry-run` reports what is stale and changes nothing. It lists active units whose session is gone, exited units, live units whose own worktree's work has landed (branch merged, or every pull request for it closed), and worktrees under `<repo>.worktrees/` that no unit holds. Each comes with its activity, the action that would clean it up (`prune`, `close`, `remove`, or `keep`), and the reason. A unit that is `working` or `blocked` is never offered for cleanup. Neither is a worktree with uncommitted changes, commits that no remote has, or a live session inside. Library callers get the same report as `findStale`.

`unit prune` itself no longer marks a unit exited, or releases its lease, while the unit's session reads `working` or `blocked`.
