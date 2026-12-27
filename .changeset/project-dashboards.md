---
"atomaut": minor
---

A project's own Grafana dashboards reach the monitoring store by themselves. Name the repositories in the store host's `tickets.monitoring.dashboards`, and each update takes the `*.json` files of their `grafana/` folder. The update also replaces atomaut's own dashboards when the release holds others.
