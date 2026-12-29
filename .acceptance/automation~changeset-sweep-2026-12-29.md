## What

Deletes the 48 changesets that release v0.504.2 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-test-file-with-no-result-is-red.md`
- `.changeset/after-merge-lines-read-anywhere.md`
- `.changeset/archived-ticket-relations.md`
- `.changeset/break-check-chosen-set.md`
- `.changeset/break-check-gives-way.md`
- `.changeset/budget-names-unleased-slot-holders.md`
- `.changeset/budget-shows-booked-and-used.md`
- `.changeset/cancelled-run-says-nothing.md`
- `.changeset/collector-memory-in-grafana.md`
- `.changeset/failed-start-and-receiver-queue.md`
- `.changeset/give-way-only-for-what-is-taken.md`
- `.changeset/hey-552-suite-asks.md`
- `.changeset/hey-552-suite-workers.md`
- `.changeset/hey-552-suites-start-by-lease.md`
- `.changeset/hey-555-nothing-to-file.md`
- `.changeset/hey-557-ticket-wait-deadline.md`
- `.changeset/hey-557-ticket-wait-pulls.md`
- `.changeset/hey-562-cut-transcript-lines.md`
- `.changeset/hey-564-hand-scripts-one-at-a-time.md`
- `.changeset/hey-565-reports-read-through-the-index.md`
- `.changeset/hey-567-pr-open-stacked-base.md`
- `.changeset/hey-567-stacked-step-waits.md`
- `.changeset/hey-570-one-thread-runs-plugin-checks.md`
- `.changeset/hey-573-whole-lint.md`
- `.changeset/hey-574-operator-removed-tickets.md`
- `.changeset/hey-576-resume-on-free-cores.md`
- `.changeset/hey-579-label-by-group.md`
- `.changeset/hey-580-check-here-runs.md`
- `.changeset/hey-580-check-here-tool.md`
- `.changeset/hey-581-book-cores-by-use.md`
- `.changeset/hey-583-failure-after-a-round.md`
- `.changeset/hey-584-lease-process-tree.md`
- `.changeset/idle-cores-while-memory-is-waited-for.md`
- `.changeset/one-default-state-directory.md`
- `.changeset/only-repeated-service-spikes-are-held.md`
- `.changeset/overrun-goes-by-progress.md`
- `.changeset/program-says-what-is-there.md`
- `.changeset/quiet-hats-hold.md`
- `.changeset/quiet-reviews-end.md`
- `.changeset/reread-an-empty-environ.md`
- `.changeset/restart-a-review-cut-off-by-a-restart.md`
- `.changeset/restored-board-runs-start-again.md`
- `.changeset/reviewer-scoped-before-its-agent.md`
- `.changeset/scheduled-run-without-a-machine.md`
- `.changeset/tell-the-holder-of-an-idle-trial-box.md`
- `.changeset/test-runs-ask-for-cores-first.md`
- `.changeset/test-runs-booked-by-workers.md`
- `.changeset/verifier-searches-a-hosts-journal.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-29.md
```
