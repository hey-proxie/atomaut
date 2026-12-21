## What

Deletes the 13 changesets that release v0.423.30 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/hey-225-merged-partial-continues.md`
- `.changeset/hey-232-check-changed-overlaps-stages.md`
- `.changeset/hey-233-late-repeat-wakes.md`
- `.changeset/hey-238-doctor-warns-of-missing-jq.md`
- `.changeset/hey-239-page-installs-telegram-with-its-files.md`
- `.changeset/hey-240-hook-refuses-ticket-pair.md`
- `.changeset/hey-243-restart-check-exposure.md`
- `.changeset/hey-244-end-what-a-finished-run-left.md`
- `.changeset/hey-245-dispute-reply-is-a-decision.md`
- `.changeset/hey-246-admit-jobs-by-memory.md`
- `.changeset/hey-247-project-checkout-follows-main.md`
- `.changeset/lint-burndown-complexity.md`
- `.changeset/lint-burndown-max-depth.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-21.md
```
