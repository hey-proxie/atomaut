## What

Deletes the 44 changesets that release v0.459.5 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/after-merge-how-and-by-whom.md`
- `.changeset/fleet-box-reason.md`
- `.changeset/follow-pr.md`
- `.changeset/hey-267-old-record-path.md`
- `.changeset/hey-281-herdr-events.md`
- `.changeset/hey-288-changed-tickets.md`
- `.changeset/hey-300-ledger-reruns.md`
- `.changeset/hey-341-two-messages.md`
- `.changeset/hey-344-drained-reboot-knows-its-host.md`
- `.changeset/hey-348-held-decisions.md`
- `.changeset/hey-349-capture-the-workers-branch.md`
- `.changeset/hey-350-capture-host-ticket-only.md`
- `.changeset/hey-351-reaped-disk-bytes.md`
- `.changeset/hey-352-own-app-comments.md`
- `.changeset/hey-356-test-titles.md`
- `.changeset/installed-by-merge-commit.md`
- `.changeset/later-arguments-as-one-object.md`
- `.changeset/leftover-folder-cause.md`
- `.changeset/lint-adopt-smallest.md`
- `.changeset/lint-package.md`
- `.changeset/load-test-late-writer-herdr.md`
- `.changeset/loose-files-comments-off-the-ignore-list.md`
- `.changeset/mcp-check-in.md`
- `.changeset/mcp-tool-reads.md`
- `.changeset/oversize-body-answer.md`
- `.changeset/prune-outside-a-repository.md`
- `.changeset/queue-a-steps-next-part.md`
- `.changeset/refused-suite-slot-stops-the-run.md`
- `.changeset/request-with-dollar-signs.md`
- `.changeset/reviewer-test-temp.md`
- `.changeset/small-functions-engineer.md`
- `.changeset/small-functions-gates.md`
- `.changeset/small-functions-host-units.md`
- `.changeset/small-functions-last.md`
- `.changeset/small-functions-packaging.md`
- `.changeset/small-functions-plugins.md`
- `.changeset/small-functions-plugins5.md`
- `.changeset/small-functions-rows-board.md`
- `.changeset/small-functions-trace-messaging.md`
- `.changeset/small-functions-ui-tools.md`
- `.changeset/small-functions-ui.md`
- `.changeset/small-functions-ui2.md`
- `.changeset/ticket-mode-comments-off-the-ignore-list.md`
- `.changeset/typecheck-refuses-compiled-syntax.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-24.md
```
