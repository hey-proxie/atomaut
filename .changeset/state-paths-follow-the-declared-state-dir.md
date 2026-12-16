---
"agent-org": patch
---

A host that declares a `stateDir` in `host.json` now has all of its state there. The lab job records, the worktree removal log, the crash recovery's files, the trace store and its readers, the trace pages, the headless pilot's records and the daily manager-spend post still built `~/.cache/a11ign` themselves, so they stayed behind; each now asks the same reader as the drain marker and the wake ledger. A host that declares none keeps the same paths. A process started with no `HOME` uses the account's home directory, where some readers used to build a path under a folder named `undefined`, and a project with no `host.json` uses the default paths.

A host whose `host.json` declares no `stateDir`, or declares `~/.cache/a11ign` itself, has nothing to do. On one that declares another directory, whoever upgrades it owns this step. They run the block below once, with the tool's units stopped, after the new release is installed and before they start again, with `STATE_DIR` set to that `stateDir`. It copies the old records, keeps anything already there and deletes nothing (`-n` also works on macOS; GNU `cp` may warn that it is not portable). Without it the crash recovery reads old crashes as new and the manager spend can post a day twice.

```bash
for entry in lab-jobs worktree-removals crash-recover-seen.json trace trace-pages headless-pilot manager-spend-post; do
  if [ -e "$HOME/.cache/a11ign/$entry" ]; then cp -an "$HOME/.cache/a11ign/$entry" "${STATE_DIR:?}/"; fi
done
# The lab's `run-job.yml` still writes the old path, so make that path lead to the new directory.
old="$HOME/.cache/a11ign/lab-jobs"
mkdir -p "${STATE_DIR:?}/lab-jobs" "$HOME/.cache/a11ign"
if [ -d "$old" ] && [ ! -L "$old" ]; then mv "$old" "$old.before-stateDir"; fi
ln -sfn "${STATE_DIR:?}/lab-jobs" "$old"
```

The last four lines are how the lab playbook's records reach the gate until `run-job.yml`, in the lab repository, writes under the `stateDir` itself. Without them a finished lab job wakes nobody.
