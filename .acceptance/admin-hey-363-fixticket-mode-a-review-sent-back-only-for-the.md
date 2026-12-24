A pull request sent back only for its body is reviewed again with no new commit (`review(restart: true)`, and `follow_pr` by itself), a feedback round queued only for those requested changes is dropped on approval, and `pr:open` no longer sends an empty After merge section (HEY-363).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/body-part.test.ts src/ticket-mode/pull-review-body-change.test.ts src/ticket-mode/decision-rounds/approved-verdict-rounds.test.ts src/ticket-mode/followed-pulls/body-change.test.ts
```

Mutation: make `bodyChangedSinceReview` answer false and the re-review, follow and dropped-round tests fail; return the body unchanged from `withAfterMergePart` when there are no runs and the empty-section tests fail.
