## What

Deletes the 80 changesets that release v0.525.2 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/behaviour-not-source-text.md`
- `.changeset/board-icon.md`
- `.changeset/board-without-wasm-code-collection.md`
- `.changeset/book-the-stated-least.md`
- `.changeset/break-check-copy-keeps-history.md`
- `.changeset/check-changed-in-turn.md`
- `.changeset/check-changed-memory.md`
- `.changeset/checkout-run-version-in-migration-wait.md`
- `.changeset/claim-circle.md`
- `.changeset/doctor-rows-in-the-journal.md`
- `.changeset/error-classes-one.md`
- `.changeset/error-classes-two.md`
- `.changeset/exit-board-pr.md`
- `.changeset/exit-pulls-pr.md`
- `.changeset/exit-readings.md`
- `.changeset/exit-rows-pr.md`
- `.changeset/exit-ticket-pr.md`
- `.changeset/filled-tickets-side-by-side.md`
- `.changeset/folders-board-view-2.md`
- `.changeset/folders-board-view.md`
- `.changeset/folders-break-check.md`
- `.changeset/folders-github-rows.md`
- `.changeset/folders-plugins-2.md`
- `.changeset/folders-plugins.md`
- `.changeset/folders-scripts.md`
- `.changeset/folders-src-modules.md`
- `.changeset/folders-src.md`
- `.changeset/held-start-watch-quota-waiting.md`
- `.changeset/hey-622-review-ask-prompt.md`
- `.changeset/hey-627-dismiss-asks-the-code-host.md`
- `.changeset/hey-635-rerun-red-ticketless-pull.md`
- `.changeset/hey-636-scorecard-page.md`
- `.changeset/hey-638-guidance-interview.md`
- `.changeset/hey-638-project-guidance-in-briefs.md`
- `.changeset/hey-641-competition-rules.md`
- `.changeset/hey-641-two-builders.md`
- `.changeset/hey-645-env-s-whole-command.md`
- `.changeset/hey-648-grafana-provisioning.md`
- `.changeset/hook-guards-read-words.md`
- `.changeset/improve-a-model-writes-the-patch.md`
- `.changeset/improve-ranks-repeated-problems.md`
- `.changeset/improve-tests-a-patch.md`
- `.changeset/install-circles.md`
- `.changeset/instruction-audit-briefs.md`
- `.changeset/instruction-audit.md`
- `.changeset/join-findings-by-place.md`
- `.changeset/journeys-queue-to-closure.md`
- `.changeset/last-two-names.md`
- `.changeset/like-title-keeps-findings-apart.md`
- `.changeset/lint-package-from-npm.md`
- `.changeset/merge-batch-measure.md`
- `.changeset/merge-batch-shadow.md`
- `.changeset/merge-batch-simulate.md`
- `.changeset/more-everyday-rules.md`
- `.changeset/name-the-empty-case.md`
- `.changeset/names-for-what-they-hold.md`
- `.changeset/no-import-circles.md`
- `.changeset/open-files-race.md`
- `.changeset/own-process-wait-not-ci.md`
- `.changeset/plan-download-whole.md`
- `.changeset/plan-reads-first-pass.md`
- `.changeset/plan-reads-off-the-board-thread.md`
- `.changeset/pool-circle.md`
- `.changeset/preload-modules.md`
- `.changeset/provider-outage-wait.md`
- `.changeset/quiet-mice-read-decisions.md`
- `.changeset/quiet-owls-count-minutes.md`
- `.changeset/quiet-owls-keep-score.md`
- `.changeset/quiet-owls-trace-defects.md`
- `.changeset/region-of-a-dotted-repository.md`
- `.changeset/settled-questions.md`
- `.changeset/signalled-worker-named.md`
- `.changeset/small-import-circles.md`
- `.changeset/ticket-eval-capture.md`
- `.changeset/ticket-eval-judge.md`
- `.changeset/ticket-eval-run.md`
- `.changeset/ticket-eval-verdict.md`
- `.changeset/unnamed-leases-give-back.md`
- `.changeset/unread-mark-is-info.md`
- `.changeset/user-journey-catalogue.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2027-01-01.md
```
