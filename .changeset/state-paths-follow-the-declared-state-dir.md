---
"agent-org": patch
---

A host that declares a `stateDir` in `host.json` now has all of its state there. The lab job records, the worktree removal log, the crash recovery's files, the trace store and its readers, the trace pages, the headless pilot's records and the daily manager-spend post still built `~/.cache/a11ign` themselves, so they stayed behind; each now asks the same reader as the drain marker and the wake ledger. A host that declares none keeps the same paths. A process started with no `HOME` uses the account's home directory, where some readers used to build a path under a folder named `undefined`, and a project with no `host.json` uses the default paths.

A host whose `host.json` declares no `stateDir` has nothing to do. On one that declares it, whoever upgrades it runs this once, with the tool's units stopped, after the new release is installed and before they start again, with `STATE_DIR` set to that `stateDir`. It copies the old records, keeps anything already there and deletes nothing. Without it the crash recovery reads old crashes as new and the manager spend can post a day twice.

```bash
for entry in lab-jobs worktree-removals crash-recover-seen.json trace trace-pages headless-pilot manager-spend-post; do
  if [ -e "$HOME/.cache/a11ign/$entry" ]; then cp -a --update=none "$HOME/.cache/a11ign/$entry" "${STATE_DIR:?}/"; fi
done
```

`run-job.yml`, which writes the lab job records, must write them under the `stateDir` too before such a host dispatches a lab job, or a finished job wakes nobody.
