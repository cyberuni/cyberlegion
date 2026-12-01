---
'cyberlegion': patch
---

`dispatch-governance` now retries a failed dispatch, or one whose result did not pass its done check, as a fresh unit whose brief carries the failure evidence: what was tried, the output or verdict that failed, and the done check it missed. It reuses the failed unit with `unit clear` or `unit restart` only when its state is costly to move, and says why. A higher model tier is for producing work after two failures, never for judging or measuring it. The `legate` gateway hands a retry to `dispatch-governance`.
