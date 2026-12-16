---
"agent-org": patch
---

One ticket run can no longer take the whole host's memory. On Linux, each run's pane is moved into a systemd scope of its own as it opens, and for runs already open when the instance starts, capped at 60% of the host's memory with no swap; all runs together are capped at 80% (`agent-org-runs.slice`). A run that passes its cap loses its largest process, and its agent, herdr and the other runs go on. The herdr, instance and ui services run at `OOMScoreAdjust=100` and a run's processes at 500, and herdr no longer stops when one process in its cgroup is killed. `agent-org update` writes these settings on a host that is already installed and restarts nothing. Every run's brief now says to start heavy parallel commands under `systemd-run` with a cap.
