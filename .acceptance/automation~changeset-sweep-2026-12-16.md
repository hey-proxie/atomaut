## What

Deletes the 66 changesets that release v0.407.8 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/a-page-left-open-reports-what-it-showed-through-an-update.md`
- `.changeset/a-pause-mid-sentence-does-not-cut-a-spoken-message.md`
- `.changeset/a-prebuilt-web-ui-release-is-current.md`
- `.changeset/a-refused-start-of-the-board-is-not-restarted.md`
- `.changeset/a-row-can-name-the-agent-that-takes-it.md`
- `.changeset/a-run-can-read-a-board-card.md`
- `.changeset/a-run-can-read-onboards-whole-flow-for-linux-and-macos.md`
- `.changeset/a-run-can-read-the-macos-herdr-move.md`
- `.changeset/a-run-can-read-which-ui-the-board-serves.md`
- `.changeset/a-run-can-see-onboard-install-herdr-on-a-scratch-machine.md`
- `.changeset/a-spoken-reply-starts-after-a-short-silence.md`
- `.changeset/a-stopped-run-gets-no-blocker-merge.md`
- `.changeset/a-ticket-host-liaison-can-be-reached-and-can-reply.md`
- `.changeset/a-ticket-host-listener-reads-no-project-json.md`
- `.changeset/a-ticket-host-listener-starts-without-a-github-account.md`
- `.changeset/a-ticket-only-host-sets-messaging-in-host-json.md`
- `.changeset/a-time-budget-for-a-runs-evidence.md`
- `.changeset/a11-605-a-workflow-fixed-off-a-stuck-trigger-stops-being-reported.md`
- `.changeset/a11-618-ticketless-cancelled-gate-rerun.md`
- `.changeset/an-answered-needs-a-decision-gets-a-fresh-review.md`
- `.changeset/an-approved-head-or-a-merged-pull-request-ends-a-decision-note.md`
- `.changeset/an-expired-claude-login-holds-the-board-and-raises-one-item.md`
- `.changeset/cost-tracing-leaves-row-mode.md`
- `.changeset/doctor-reads-the-event-loop-and-the-page-reads.md`
- `.changeset/doctor-reports-the-herdr-plugin-copies-a-reinstall-left.md`
- `.changeset/every-test-run-takes-a-suite-slot.md`
- `.changeset/failed-dependency-requests-clear-themselves.md`
- `.changeset/hey-103-seat-session-from-host.md`
- `.changeset/hey-106-partial-merge-queues-the-next-step.md`
- `.changeset/hey-108-adopt-a-persons-pull-request.md`
- `.changeset/hey-113-a-blocked-run-is-not-stalled.md`
- `.changeset/hey-122-ci-hold-backfill-public-live-budget.md`
- `.changeset/hey-126-idle-watch-reads-the-transcript.md`
- `.changeset/hey-93-stop-hook-counts-background-agents.md`
- `.changeset/hey-94-board-reads-background-work-from-transcript.md`
- `.changeset/hold-repository-after-lost-push-or-transfer.md`
- `.changeset/liaison-own-transcripts.md`
- `.changeset/liaison-tier-and-conversation.md`
- `.changeset/org-host-launcher-exports-agent-org-home.md`
- `.changeset/prompt-session-leaves-row-mode.md`
- `.changeset/remove-refuses-a-run-it-cannot-remove.md`
- `.changeset/seat-drain-leaves-row-mode.md`
- `.changeset/spoken-say-first.md`
- `.changeset/the-board-asks-to-arm-an-unarmed-approved-pull-request.md`
- `.changeset/the-board-keeps-a-ticket-host-liaison-seat.md`
- `.changeset/the-board-watches-for-a-stacked-pull-request-a-bot-settles.md`
- `.changeset/the-import-walk-reads-jsx-text-as-text.md`
- `.changeset/the-liaison-answers-spoken-messages-for-the-ear.md`
- `.changeset/the-publish-protocol-leaves-worker-files.md`
- `.changeset/the-runs-page-is-sent-a-merge-note.md`
- `.changeset/the-services-guide-lists-the-listener.md`
- `.changeset/the-tick-import-walk-reads-strings.md`
- `.changeset/the-voice-helper-hears-again.md`
- `.changeset/the-voice-helper-records-from-inputdevice.md`
- `.changeset/the-voice-listener-can-say-it-took-a-message.md`
- `.changeset/the-voice-listener-runs-as-a-macos-service.md`
- `.changeset/the-voice-microphone-defaults-to-the-systems-input.md`
- `.changeset/the-voice-plugin-can-cancel-echo-on-speakers.md`
- `.changeset/ticket-only-host-valid-for-every-command.md`
- `.changeset/units-run-installed-tool.md`
- `.changeset/update-says-it-pointed-the-launcher-at-current.md`
- `.changeset/voice-first-sentence-first.md`
- `.changeset/voice-front.md`
- `.changeset/voice-hey-claude-in-one-breath.md`
- `.changeset/voice-mark-talked-over.md`
- `.changeset/voice-quick-end-of-turn.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-16.md
```
