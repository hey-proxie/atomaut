## What

Deletes the 42 changesets that release v0.387.4 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-capped-operator-run-works-needs-attention-every-30-minutes.md`
- `.changeset/a-closes-none-reason-naming-a-pull-request-is-not-a-row.md`
- `.changeset/a-comment-marker-in-a-string-hides-no-code.md`
- `.changeset/a-false-premise-in-a-plan-decision-asks-a-person.md`
- `.changeset/a-feedback-round-that-does-nothing-goes-to-a-person.md`
- `.changeset/a-hand-made-stack-follows-the-branch-below.md`
- `.changeset/a-run-or-pull-request-with-no-new-event-is-listed-as-stalled.md`
- `.changeset/a-stopped-run-is-not-restacked.md`
- `.changeset/a-tickets-worktree-is-held-while-the-board-has-it.md`
- `.changeset/a-voice-can-be-the-messaging-provider.md`
- `.changeset/a-working-liaison-takes-chat-and-a-stop-halts-it.md`
- `.changeset/a11-549-an-approved-pull-request-with-a-post-approval-push.md`
- `.changeset/an-opened-pull-is-taken-from-a-line-of-its-own.md`
- `.changeset/chained-ticket-stacks-on-blockers-open-step.md`
- `.changeset/changeset-names-are-read-from-the-git-tree.md`
- `.changeset/doctor-and-onboarding-create-what-the-tracker-lacks.md`
- `.changeset/doctor-checks-the-project-boards-and-app-installations.md`
- `.changeset/every-check-names-its-runner.md`
- `.changeset/fleet-batch-now-asks-the-allowance.md`
- `.changeset/generated-files-are-not-overlap.md`
- `.changeset/idle-fill-from-ready-backlog.md`
- `.changeset/messaging-check-is-a-command.md`
- `.changeset/messaging-contract-1-2-for-a-voice-provider.md`
- `.changeset/overlap-reservation.md`
- `.changeset/pause-the-step-above-on-changes-requested.md`
- `.changeset/project-settings-kept-apart-from-the-checkout.md`
- `.changeset/prompt-session-asks-the-allowance-before-typing.md`
- `.changeset/readings-reach-the-announcements-channel.md`
- `.changeset/release-call-holds-attestations-write.md`
- `.changeset/restack-a-stack-the-board-did-not-record.md`
- `.changeset/review-link-follows-repo-shape.md`
- `.changeset/row-mode-leaves-the-import-cycle.md`
- `.changeset/stack-instead-of-wait.md`
- `.changeset/the-board-files-tickets-for-detector-items-and-workers-findings.md`
- `.changeset/the-boards-own-tickets-come-from-settings.md`
- `.changeset/the-import-walk-follows-an-import-after-a-comment-marker.md`
- `.changeset/the-mcp-starts-and-restarts-a-review.md`
- `.changeset/the-mcp-types-into-a-runs-pane.md`
- `.changeset/the-reviewer-gate-leaves-row-mode.md`
- `.changeset/the-test-runner-never-sees-the-real-host.md`
- `.changeset/the-tool-lives-at-hey-proxie-atomaut.md`
- `.changeset/units-start-a-node-the-host-has.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-15.md
```
