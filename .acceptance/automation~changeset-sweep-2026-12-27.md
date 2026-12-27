## What

Deletes the 78 changesets that release v0.484.1 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-gone-scope-is-no-error.md`
- `.changeset/a-process-that-ends-while-it-is-read.md`
- `.changeset/a-queued-message-is-tried-again.md`
- `.changeset/a-seat-that-is-not-there-is-said-once.md`
- `.changeset/after-merge-work-tickets.md`
- `.changeset/answered-review-question.md`
- `.changeset/auto-answer-replay-by-kind.md`
- `.changeset/automatic-answers-never-list.md`
- `.changeset/automatic-answers-reviewer-asks.md`
- `.changeset/break-check-any-repository.md`
- `.changeset/break-check-in-the-brief.md`
- `.changeset/break-check.md`
- `.changeset/browser-profiles-in-memory.md`
- `.changeset/check-in-lists-automatic-answers.md`
- `.changeset/check-in-names-forced-saves.md`
- `.changeset/commands-are-thin.md`
- `.changeset/commands-keep-to-their-cores.md`
- `.changeset/confined-load-holds-nothing.md`
- `.changeset/delete-the-ticks-leftovers.md`
- `.changeset/delete-the-work-tick-program.md`
- `.changeset/disarm-keeps-review.md`
- `.changeset/every-137-says-why.md`
- `.changeset/gate-status-child-ends-with-the-gate.md`
- `.changeset/gone-scope-no-refusal.md`
- `.changeset/held-announcements-in-full.md`
- `.changeset/hey-462-quoted-region-path.md`
- `.changeset/hey-473-stop-by-the-clock.md`
- `.changeset/hey-480-refuse-other-copy-first.md`
- `.changeset/hey-482-reviewers-refuse-wide-searches.md`
- `.changeset/hook-wrapper-options.md`
- `.changeset/host-and-worktree-named-reads.md`
- `.changeset/host-tests-in-ci.md`
- `.changeset/late-plugin-check-is-not-an-error.md`
- `.changeset/late-reaped-child-bytes.md`
- `.changeset/learnt-command-memory.md`
- `.changeset/merge-guard-named-reads.md`
- `.changeset/moved-paths-hold-nothing.md`
- `.changeset/narrowed-lines-on-the-ticket.md`
- `.changeset/no-login-guess.md`
- `.changeset/no-token-comments-gone.md`
- `.changeset/one-command-table.md`
- `.changeset/one-empty-value.md`
- `.changeset/open-pull-rounds-first.md`
- `.changeset/org-health-named-reads.md`
- `.changeset/pr-open-lets-edit-through.md`
- `.changeset/pressure-watch-keeps-refused-processes.md`
- `.changeset/private-tmp-backstop.md`
- `.changeset/programs-are-thin.md`
- `.changeset/quiet-checks-start-early.md`
- `.changeset/quiet-no-fault-lines.md`
- `.changeset/quiet-repeated-reads.md`
- `.changeset/quiet-send-backs-gone-units.md`
- `.changeset/read-notice-names-the-asked-command.md`
- `.changeset/readings-named-reads.md`
- `.changeset/reasons-in-empty-blocks.md`
- `.changeset/refuse-wide-searches.md`
- `.changeset/refused-run-records-no-pass.md`
- `.changeset/releases-say-when-a-merge-is-out.md`
- `.changeset/remove-the-tick-service.md`
- `.changeset/respond-on-open-partial.md`
- `.changeset/resume-menu-every-run.md`
- `.changeset/retire-the-shadow-window.md`
- `.changeset/retro-says-where-the-time-went.md`
- `.changeset/reviewer-missing.md`
- `.changeset/reviewer-posts-its-verdict.md`
- `.changeset/runs-hold-what-they-use.md`
- `.changeset/serve-check-off-the-loop.md`
- `.changeset/ssh-client-gone-is-info.md`
- `.changeset/step-still-to-come.md`
- `.changeset/terminal-gone-pane-is-info.md`
- `.changeset/thawed-run-baseline.md`
- `.changeset/tmp-share-of-the-sweep.md`
- `.changeset/unreadable-command-dialog.md`
- `.changeset/update-tool-migrates-host-file.md`
- `.changeset/verifier-evidence-is-the-ticket-record.md`
- `.changeset/verifier-run-has-an-hour.md`
- `.changeset/voice-folders.md`
- `.changeset/waiting-run-holds-no-slot.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-27.md
```
