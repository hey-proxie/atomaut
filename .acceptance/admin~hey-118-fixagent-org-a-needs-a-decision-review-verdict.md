HEY-118: a reviewer's `needs a decision` note leaves the card (1) at the first watch that records the head approved, with no reviewer look in between, and (2) at the first watch that reads the pull request merged or closed, although the tracker still lists it open. A pull request that is open and not read yet (a restart) keeps the note. The verdict door posts a `needs-decision` once for a head and body: a repeat with an equal body (the wrapper's trailing `decided-by` line and trailing whitespace aside) posts no review, sets no attribution status, finishes the review claim on the head and exits 0, while a different body, a `convinced`, and a question at another commit still post.

The door's tests run `gh` as a stub and need `jq` on `PATH`.

On the base, the approval case, the merge case and the three repeat cases fail; every control passes there too.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/decision-verdict.test.ts src/ticket-mode/pool-decision-verdict.test.ts src/packaging/door-refuses-repeat-decision.test.ts src/packaging/door-refuses-second-review.test.ts src/packaging/door-refuses-stale-head.test.ts
```

Mutation: in `answeredSince`, drop the `recorded.review === "approved"` branch and the approval case fails; in `flagReadNote`, use `entry` where it uses `live` and the merge case fails; in `refuse_repeat_decision`, make the `question_of` comparison always true or never true, and the repeat cases (or the controls) fail.
