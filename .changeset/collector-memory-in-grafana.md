---
"atomaut": minor
---

Hosts and failures now shows each log collector's memory beside its limit and its swap, and a new alert fires above 85% of the limit. `atomaut update` now also brings the store's alert rules up to date, restarting Grafana only when a rule file differs.
