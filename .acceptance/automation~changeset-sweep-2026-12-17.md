## What

Deletes the 31 changesets that release v0.416.2 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/hey-145-retry-unposted-rereview-verdict.md`
- `.changeset/hey-146-refused-decision-answered-by-session.md`
- `.changeset/hey-148-count-workflow-and-background-skill.md`
- `.changeset/hey-149-ticket-only-blank-root.md`
- `.changeset/hey-151-install-readers-ticket-only-shape.md`
- `.changeset/hey-152-repository-moves-settle-every-pull-lookup.md`
- `.changeset/hey-155-review-a-waited-own-pull-request.md`
- `.changeset/hey-156-calm-host-reserve.md`
- `.changeset/hey-157-ticketless-hand-off.md`
- `.changeset/hey-158-no-runs-for-done-tickets.md`
- `.changeset/hey-159-board-one-runs-search-starves-the-host.md`
- `.changeset/hey-160-held-filings-lane-and-tools.md`
- `.changeset/hey-43-log-each-wake.md`
- `.changeset/hey-48-span-record-a11-347-check.md`
- `.changeset/hey-49-no-start-counts-from-startable.md`
- `.changeset/liaison-writes-with-confirm.md`
- `.changeset/listener-restart-when-quiet.md`
- `.changeset/quiet-hung-runs-end.md`
- `.changeset/quiet-pans-wait.md`
- `.changeset/spoken-one-at-a-time.md`
- `.changeset/spoken-reply-free-text.md`
- `.changeset/ticket-only-host-says-so.md`
- `.changeset/tmp-entry-history.md`
- `.changeset/voice-acknowledged-persona.md`
- `.changeset/voice-enrol-helper.md`
- `.changeset/voice-forward-minted.md`
- `.changeset/voice-front-ack-no-repeat.md`
- `.changeset/voice-helper-reopen-engine.md`
- `.changeset/voice-helper-stall.md`
- `.changeset/voice-progress-line.md`
- `.changeset/voiceprint-capture-source.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-17.md
```
