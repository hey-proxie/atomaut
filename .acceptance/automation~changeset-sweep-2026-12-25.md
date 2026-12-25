## What

Deletes the 65 changesets that release v0.468.14 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/body-red-watching.md`
- `.changeset/check-changed-counts-programs.md`
- `.changeset/clone-only-picked.md`
- `.changeset/codex-limits-said-early.md`
- `.changeset/doctor-reads-with-a-token.md`
- `.changeset/failed-timer-service.md`
- `.changeset/funnel-hang-up-is-info.md`
- `.changeset/held-decision-dismissed.md`
- `.changeset/held-decision-session.md`
- `.changeset/hey-363-body-only-rereview.md`
- `.changeset/hey-368-disarm.md`
- `.changeset/hey-371-review-hold.md`
- `.changeset/hey-372-last-false-errors.md`
- `.changeset/hey-373-monitoring-runners-refuse.md`
- `.changeset/hey-373-tests-change-no-real-service.md`
- `.changeset/hey-374-listener-rests.md`
- `.changeset/hey-377-awaiting-review-title.md`
- `.changeset/hey-380-planner-round-decision.md`
- `.changeset/hey-387-process-environment.md`
- `.changeset/hey-388-every-recent-reading.md`
- `.changeset/hey-390-set-aside-cache-folder.md`
- `.changeset/hey-391-review-a-head-the-boards-hold-keeps-from-green.md`
- `.changeset/hey-392-ask-push-access.md`
- `.changeset/hey-394-rerun-unacquired-jobs.md`
- `.changeset/hey-395-cannot-start.md`
- `.changeset/hey-396-unqueued.md`
- `.changeset/hey-397-second-review-engine.md`
- `.changeset/hey-399-host-file-format.md`
- `.changeset/hey-399-unknown-host-settings.md`
- `.changeset/hey-400-doctor-host-tool.md`
- `.changeset/hey-401-shared-fleet-reads.md`
- `.changeset/hook-base-flag.md`
- `.changeset/hook-board-database.md`
- `.changeset/hook-wrapper-flags.md`
- `.changeset/host-file-from-host-install-units.md`
- `.changeset/installed-layout-pack-list.md`
- `.changeset/installed-tool-has-typescript.md`
- `.changeset/linear-connect-and-archived-reopen.md`
- `.changeset/link-is-not-work.md`
- `.changeset/lint-adopt-fourth.md`
- `.changeset/lint-adopt-second.md`
- `.changeset/lint-adopt-third.md`
- `.changeset/one-worker-beside-a-reading.md`
- `.changeset/overdue-reboot-deferral.md`
- `.changeset/owed-reviewer-look.md`
- `.changeset/owed-runs-after-restart.md`
- `.changeset/page-reads-own-time.md`
- `.changeset/paperwork-before-review.md`
- `.changeset/plain-lines-are-no-errors.md`
- `.changeset/prune-asks-one-port.md`
- `.changeset/prune-gone-folders-hey-364.md`
- `.changeset/queue-removal-requeued.md`
- `.changeset/quick-look-timing.md`
- `.changeset/quiet-error-panels-hey-364.md`
- `.changeset/quiet-holds-speak.md`
- `.changeset/region-of-the-whole-ticket.md`
- `.changeset/region-read-only-with-a-section.md`
- `.changeset/reviewer-settings-reach.md`
- `.changeset/stalled-background-command.md`
- `.changeset/status-paths-nul.md`
- `.changeset/teardown-verdict-files.md`
- `.changeset/test-program-limit.md`
- `.changeset/unit-tests-start-nothing.md`
- `.changeset/verdict-door-mistyped-commit.md`
- `.changeset/wake-dead-shell-and-resume-menu.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-25.md
```
