---
'cyberlegion': patch
---

The skills' CLI forwarders now fall back to `npx -y --prefix=<forwarder folder> cyberlegion@<version>`, so the fallback no longer fails with `cyberlegion: not found` from the root of a pnpm workspace that has `cyberlegion` as a nested dependency.
