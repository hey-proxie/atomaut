---
"agent-org": patch
---

The board keys a run's learnt peak by the repository it placed the run in (planned, project, worktrees, plan paths) and not only by its ticket's project, so a run no longer lands under `run:worker:unknown/…` and is no longer asked another repository's 20 GB (HEY-172). A run's peak leaves out the heavy command it ran, which is learnt under `cmd:<name>`, and a kind of unknown repository is expected at the median of its newest five peaks, not the largest.
