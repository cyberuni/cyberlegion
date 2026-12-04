---
'cyberlegion': patch
---

A skill's CLI forwarder that falls back to npx now runs it with `--prefix` at the forwarder's own folder, so npx downloads the pinned version instead of reusing a different cyberlegion installed in the user's project.
