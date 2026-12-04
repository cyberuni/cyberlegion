---
"cyberlegion": patch
---

Regenerate the skill CLI forwarders with universal-plugin 0.24. `bin/cyberlegion.mjs` now names `../dist/cli.mjs` by a literal import so the forwarders recognize the package as a checkout. A checkout with no built CLI now falls back to the pinned published CLI through npx.
