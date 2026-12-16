---
"agent-org": patch
---

A host that declares a `stateDir` in `host.json` now has all of its state there. The lab job records, the worktree removal log, the crash recovery's files, the trace store and its readers, the trace pages, the headless pilot's records and the daily manager-spend post still built `~/.cache/a11ign` themselves, so they stayed behind; each now asks the same reader as the drain marker and the wake ledger. A host that declares none keeps the same paths. A process started with no `HOME` uses the account's home directory, where some readers used to build a path under a folder named `undefined`, and a project with no `host.json` uses the default paths.

On a host that declares a `stateDir`, when you upgrade: move what is in `~/.cache/a11ign` for these (`lab-jobs`, `worktree-removals`, `crash-recover-seen.json`, `trace`, `trace-pages`, `headless-pilot`, `manager-spend-post`) into the `stateDir`, or the crash recovery reads old crashes as new and the manager spend can post a day twice. `run-job.yml`, which writes the lab job records, must write them under the `stateDir` too, or a finished lab job wakes nobody.
