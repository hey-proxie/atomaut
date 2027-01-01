---
"atomaut": patch
---

`atomaut eval run --baseline <ref> --candidate <ref>` runs two versions of atomaut on the captured cases, each trial in a `bwrap` sandbox, with a fake builder by default. A live builder needs `--live`, `--max-usd` and the new switch `tickets.evalLive`, which is off by default. The board never starts a run (HEY-637, step 3 of 4).
