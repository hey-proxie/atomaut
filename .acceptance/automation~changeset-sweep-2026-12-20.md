## What

Deletes the 33 changesets that release v0.423.17 consumed (A11-540). Nothing reads a consumed changeset: the release script tells released from unreleased by what a release tag deleted, not by what `main` holds. It touches no other path.

## Swept

- `.changeset/hey-187-fleet-wait-reads-the-real-client.md`
- `.changeset/hey-188-merge-queue-refusal-holds-nothing.md`
- `.changeset/hey-189-archive-sooner-near-the-limit.md`
- `.changeset/hey-193-block-comment-no-token-declaration.md`
- `.changeset/hey-194-a-pass-keeps-its-records-when-the-run-moves-on.md`
- `.changeset/hey-195-planner-round-keeps-worker-briefing.md`
- `.changeset/hey-197-review-gate-reads-the-shell.md`
- `.changeset/hey-198-reread-a-rerun-by-its-attempt.md`
- `.changeset/hey-200-guide-repeating-step-partial.md`
- `.changeset/hey-201-read-ci-once-more-after-merge.md`
- `.changeset/hey-202-closes-wins-over-sibling-partial.md`
- `.changeset/hey-203-release-age-hold-and-clone-install.md`
- `.changeset/hey-208-exempt-own-scope-from-release-age.md`
- `.changeset/hey-209-fleet-box-needs-you-items.md`
- `.changeset/hey-211-held-needs-you-leaves-with-its-ticket.md`
- `.changeset/hey-212-whose-present-scopes.md`
- `.changeset/hey-213-gate-reads-the-playbooks-lab-job-records.md`
- `.changeset/hey-214-blocked-pane-read-logged.md`
- `.changeset/hey-215-navigation-means-the-tab-held-the-page.md`
- `.changeset/hey-217-detector-items-of-a-moved-repository.md`
- `.changeset/hey-218-owning-board-searches-before-filing.md`
- `.changeset/hey-220-verifier-read-again.md`
- `.changeset/hey-222-pr-open-free-acceptance-file.md`
- `.changeset/hey-223-budget-run-refuses-to-nest.md`
- `.changeset/lint-burndown-jsdoc-check-param-names.md`
- `.changeset/lint-burndown-no-complex-condition.md`
- `.changeset/migrate-toolchain-to-hey-proxie.md`
- `.changeset/rename-cache-state-dir-to-atomaut.md`
- `.changeset/rename-env-vars-to-atomaut.md`
- `.changeset/rename-host-units-to-atomaut.md`
- `.changeset/rename-local-state-dir-to-atomaut.md`
- `.changeset/rename-package-and-cli-to-atomaut.md`
- `.changeset/rename-tool-home-to-atomaut.md`

## Acceptance

```bash
node scripts/changeset-sweep-gone.ts --file=.acceptance/automation~changeset-sweep-2026-12-20.md
```
