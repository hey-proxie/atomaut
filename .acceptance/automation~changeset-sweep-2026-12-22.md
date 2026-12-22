## What

Deletes the 18 changesets that release v0.424.1 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/hey-207-reviewer-reads-fresh-decisions.md`
- `.changeset/hey-248-a-decision-keeps-the-plan.md`
- `.changeset/hey-248-a-declared-wait-ends-on-unlink-or-decision.md`
- `.changeset/hey-248-wait-on-a-fleet-lease.md`
- `.changeset/hey-249-host-memory-floor.md`
- `.changeset/hey-250-refused-block-after-rebase.md`
- `.changeset/hey-251-not-starting-counts-the-stall.md`
- `.changeset/hey-252-keep-pass-records-after-prepare-standoff.md`
- `.changeset/hey-253-planner-round-read.md`
- `.changeset/hey-255-install-command-the-cli-accepts.md`
- `.changeset/hey-256-unrelated-reply-by-the-workers-app.md`
- `.changeset/hey-259-old-restart-does-not-list-not-starting.md`
- `.changeset/hey-260-stalled-reviewer.md`
- `.changeset/hey-261-ticket-processes.md`
- `.changeset/hey-263-dead-blockers.md`
- `.changeset/lint-burndown-jsdoc-no-types.md`
- `.changeset/quiet-lab-jobs-leftover.md`
- `.changeset/run-host-file.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-22.md
```
