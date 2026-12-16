## What

Deletes the 30 changesets that release v0.412.6 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/herdr-restart-check-command.md`
- `.changeset/herdr-upkeep-rows-command.md`
- `.changeset/hey-131-local-review-takes-the-base-rule-from-lib.md`
- `.changeset/hey-132-a-stand-off-round-keeps-the-queue-record.md`
- `.changeset/hey-134-a-trace-turn-names-the-call-its-tool-time-measured.md`
- `.changeset/hey-135-a-decisions-round-takes-the-next-free-slot.md`
- `.changeset/hey-137-a-push-waits-for-check-changed.md`
- `.changeset/hey-138-moved-repository-tickets.md`
- `.changeset/hey-139-the-2-1-348-rm-prompt-is-declined.md`
- `.changeset/hey-140-a-partial-line-means-refs-and-a-step-may-repeat.md`
- `.changeset/hey-141-cap-each-runs-memory.md`
- `.changeset/hey-141-hold-starts-for-memory.md`
- `.changeset/hey-141-restart-lost-reviewers.md`
- `.changeset/hey-143-admit-by-fit.md`
- `.changeset/hey-143-host-jobserver.md`
- `.changeset/hey-143-no-memory-caps.md`
- `.changeset/hey-30-pages-report-their-draws.md`
- `.changeset/hey-31-unheld-pulls-are-brought-up-to-date.md`
- `.changeset/hey-42-the-board-decides-the-loop-hour-check.md`
- `.changeset/liaison-assistant.md`
- `.changeset/quiet-pans-name-board-stops.md`
- `.changeset/state-paths-follow-the-declared-state-dir.md`
- `.changeset/the-board-keeps-a-daily-ci-total.md`
- `.changeset/the-board-keeps-each-days-queued-waits.md`
- `.changeset/the-update-keeps-each-host-check-reading.md`
- `.changeset/voice-helper-no-ducking.md`
- `.changeset/voice-stop-and-enrol.md`
- `.changeset/voice-stop-listening.md`
- `.changeset/voice-stop-sleeps.md`
- `.changeset/voice-voiceprint.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-16.md
```
