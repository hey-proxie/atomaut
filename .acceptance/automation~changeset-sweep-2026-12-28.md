## What

Deletes the 80 changesets that release v0.499.6 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-break-checks-copies-count-in-its-peak.md`
- `.changeset/await-running-work.md`
- `.changeset/board-thread-off-the-drive.md`
- `.changeset/board-thread-waits-for-no-file.md`
- `.changeset/bottleneck-figures.md`
- `.changeset/break-check-asks-between-copies.md`
- `.changeset/break-check-changed-tests-first.md`
- `.changeset/break-check-gives-cores-back.md`
- `.changeset/break-check-inside-its-lease.md`
- `.changeset/break-check-pnpm-and-failing-command.md`
- `.changeset/break-check-waiting-copies.md`
- `.changeset/chat-on-starts-the-liaison.md`
- `.changeset/code-host-says-nothing-one-way.md`
- `.changeset/collector-memory-batches.md`
- `.changeset/declared-wait-outlasts-standing-review.md`
- `.changeset/delete-the-gates-leftovers.md`
- `.changeset/delete-the-work-gate.md`
- `.changeset/delete-unused-commands.md`
- `.changeset/delete-work-wake.md`
- `.changeset/empty-ended-run-folders-beside-the-pass.md`
- `.changeset/errors-keep-their-cause.md`
- `.changeset/filled-commands-go-last.md`
- `.changeset/filled-tickets-give-way.md`
- `.changeset/fresh-head-reads-in-pr-open.md`
- `.changeset/gone-memory-folder.md`
- `.changeset/hey-385-checks-of-a-ticket-with-no-pull-request.md`
- `.changeset/hey-493-park-a-person-check.md`
- `.changeset/hey-497-claude-allowance.md`
- `.changeset/hey-503-one-line-per-outage.md`
- `.changeset/hey-507-no-kept-store-connection.md`
- `.changeset/hey-522-no-wrapper-check-without-a-project.md`
- `.changeset/hey-530-merged-step-ends-its-run.md`
- `.changeset/hey-531-settled-flow-reads.md`
- `.changeset/hey-532-box-waits.md`
- `.changeset/hey-535-verdict-search.md`
- `.changeset/hey-536-ci-installs-from-the-lock-file.md`
- `.changeset/hey-537-pool-work-settled.md`
- `.changeset/hey-537-pool-work-step-2.md`
- `.changeset/hey-543-settled-pull.md`
- `.changeset/hey-544-checkpoint-thread-end.md`
- `.changeset/hey-545-unstarted-removals.md`
- `.changeset/hook-reads-once.md`
- `.changeset/how-work-flows.md`
- `.changeset/idle-cores-go-back.md`
- `.changeset/idle-slot-holders-hey-506.md`
- `.changeset/last-lint-ignores.md`
- `.changeset/link-moved-folders.md`
- `.changeset/lint-group-two.md`
- `.changeset/lint-one-recommended-preset.md`
- `.changeset/lint-optional-method.md`
- `.changeset/lint-test-globals.md`
- `.changeset/listed-dashboard-files.md`
- `.changeset/memory-replay-disk.md`
- `.changeset/merged-end-refresh-settled.md`
- `.changeset/modules-load-in-any-order.md`
- `.changeset/name-board-thread-holds.md`
- `.changeset/needs-read-from-code.md`
- `.changeset/one-empty-value-board.md`
- `.changeset/one-empty-value-queue.md`
- `.changeset/one-empty-value-stored.md`
- `.changeset/one-observer-no-global.md`
- `.changeset/parts-finish-step.md`
- `.changeset/pr-open-main-options.md`
- `.changeset/project-dashboards.md`
- `.changeset/published-reader-takes-the-author.md`
- `.changeset/quiet-disk-mark.md`
- `.changeset/record-check-tool.md`
- `.changeset/refused-writes-fail-plainly.md`
- `.changeset/retry-after-plan-stop.md`
- `.changeset/set-aside-in-inode-order.md`
- `.changeset/slot-freed-a-moment-later.md`
- `.changeset/stalled-act-names-accepted-calls.md`
- `.changeset/start-on-the-pushed-branch.md`
- `.changeset/step-paperwork-own-paths.md`
- `.changeset/store-memory-and-settings.md`
- `.changeset/store-restarts-said.md`
- `.changeset/test-folders-in-memory.md`
- `.changeset/test-runs-start-wide.md`
- `.changeset/throwaway-board-own-temp-folders.md`
- `.changeset/unused-memory-goes-back.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-28.md
```
