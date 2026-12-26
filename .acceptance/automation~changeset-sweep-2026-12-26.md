## What

Deletes the 52 changesets that release v0.469.36 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-long-process-listing-is-read.md`
- `.changeset/closed-input-for-commands.md`
- `.changeset/closed-pane-in-scope-pass.md`
- `.changeset/collectors-last-cursor.md`
- `.changeset/fakes-folders.md`
- `.changeset/find-a-prompt-behind-a-working-pane.md`
- `.changeset/group-findings-for-another-board.md`
- `.changeset/hey-379-held-decision-late-merge.md`
- `.changeset/hey-381-stop-the-loop.md`
- `.changeset/hey-384-ticket-only-state-dir.md`
- `.changeset/hey-406-board-records-ask-nothing.md`
- `.changeset/hey-410-calls-cut-by-the-stop.md`
- `.changeset/hey-417-dropped-review-ask.md`
- `.changeset/hey-418-log-silent-phase-changes.md`
- `.changeset/hey-422-time-and-env-argv0.md`
- `.changeset/hey-423-brief-outranks-old-house-notes.md`
- `.changeset/hey-426-prompt-refusal-levels.md`
- `.changeset/hey-428-wrapper-only-from-the-hosts-tool.md`
- `.changeset/hey-431-one-core-start.md`
- `.changeset/hey-433-absent-test-file.md`
- `.changeset/hey-435-requeue-watched.md`
- `.changeset/hold-a-parked-runs-pull-request.md`
- `.changeset/hook-reads-a-long-pipeline-once.md`
- `.changeset/kept-worktrees-are-no-error.md`
- `.changeset/lib-git-and-versions.md`
- `.changeset/lib-helpers-by-subject.md`
- `.changeset/lib-test-helpers-by-subject.md`
- `.changeset/lint-the-other-rules.md`
- `.changeset/logout-without-utmp-is-info.md`
- `.changeset/mcp-by-subject.md`
- `.changeset/merged-run-waits-for-its-declaration.md`
- `.changeset/nested-sandbox-is-no-error.md`
- `.changeset/null-stays-at-the-edge.md`
- `.changeset/one-core-for-one-process.md`
- `.changeset/one-journal-line-per-message.md`
- `.changeset/one-missed-host-read-is-no-error.md`
- `.changeset/only-release-ends-the-tunnel.md`
- `.changeset/plant-a-failing-unit.md`
- `.changeset/receiver-port-stays-open.md`
- `.changeset/review-tokens-after-seat-closed.md`
- `.changeset/sandboxed-locale.md`
- `.changeset/scripts-are-thin.md`
- `.changeset/started-files-are-programs.md`
- `.changeset/started-units-are-no-errors.md`
- `.changeset/tell-a-waiting-run-of-its-paperwork.md`
- `.changeset/tmp-set-aside-entries.md`
- `.changeset/too-large-merged-pull.md`
- `.changeset/trace-by-subject.md`
- `.changeset/trace-store-index.md`
- `.changeset/untold-session-answers.md`
- `.changeset/waiting-review-is-no-error.md`
- `.changeset/without-keys-in-values.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-26.md
```
