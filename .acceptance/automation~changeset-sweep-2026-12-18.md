## What

Deletes the 25 changesets that release v0.422.1 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/hey-105-awaiting-review-names-its-wait.md`
- `.changeset/hey-121-runner-prefix-names-no-owner.md`
- `.changeset/hey-161-write-tickets.md`
- `.changeset/hey-171-merged-pull-request-status.md`
- `.changeset/hey-172-key-runs-by-real-repo.md`
- `.changeset/hey-173-agreement-reads-installed-current.md`
- `.changeset/hey-175-messaging-commands-read-ticket-host.md`
- `.changeset/hey-177-browsers-path-like-playwright.md`
- `.changeset/hey-179-update-writes-new-release-units.md`
- `.changeset/hey-180-final-plugin-refusal-exits-2.md`
- `.changeset/hey-182-dead-background-work.md`
- `.changeset/hey-184-no-new-stacks.md`
- `.changeset/hey-185-closes-none-on-a-plan-step.md`
- `.changeset/hey-50-stall-spans-a11-364-check.md`
- `.changeset/keep-listener-release.md`
- `.changeset/liaison-edit-own-comment.md`
- `.changeset/liaison-list-wait.md`
- `.changeset/liaison-memory-style.md`
- `.changeset/liaison-request-is-the-yes.md`
- `.changeset/liaison-start-line.md`
- `.changeset/liaison-window-compact.md`
- `.changeset/spoken-progress-in-background.md`
- `.changeset/voice-bargein-recheck.md`
- `.changeset/voice-reply-waits.md`
- `.changeset/voice-smart-turn.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-18.md
```
