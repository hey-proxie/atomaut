---
"atomaut": patch
---

`pnpm run check:changed` counts the programs each test file starts, as CI does, so a unit test that starts one is refused before the push.
