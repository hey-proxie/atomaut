---
"agent-org": patch
---

The board keeps a daily total of the weighted CI minutes of the runs it reads (`ci-days.json` in its tickets directory), shows the last two complete weeks on the pool bar (`GET /api/ci-weeks`), and can watch them with a new After-merge spec, `Observe: ci-total` with `Pass: present` and a `Window:` of 14d or more.
