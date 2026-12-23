`check:changed` follows the declarations a change touches, not the files (HEY-298, step 1 of 3). The median selection falls from 51.1% to 19.9% on the 50 merges up to `ae6cfc9c0`. On the 50 merges up to `f2d450ea3`, `main` when this was opened, it is 21.2%: **over the ticket's 20%, so step 1 is not finished on that criterion.** The 50 before those are at 16.8%.

Test files that failed in a `ci.yml` run of those changes (pull request, merge queue, `main`):

- `src/packaging/live-default-seams.test.ts`, run 51079038869, commit `df4175c11`: selected (checked below).
- `src/packaging/suite-slot-signal.test.ts`, run 51086760635, commit `fc46e0555`: flake, "timed out waiting for both slots to be held"; passed 5 of 5 locally at that commit.
- `plugins/voice/helper-send.test.ts`, run 51026517714, commit `6c548ba65`: flake; passed 5 of 5 locally at that commit.
- `src/packaging/suite-slot-signal.test.ts`, run 51197164967, commit `d8c9149f8` (merge queue): the same flake; passed 5 of 5 locally, and selected anyway.

Runs 51187342553 and 51139203423 failed in the leak scan and run 50942503395 in the `ui` job, none of which `check:changed` selects from.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/check-changed*.test.ts src/packaging/selection-*.test.ts
node scripts/selection-bench.ts --merges 50 --base f2d450ea3 | tail -2
node scripts/selection-bench.ts --must-select <(echo "df4175c11b5f2d7be8d364e771a7aa2085b3f296 src/packaging/live-default-seams.test.ts") --base f2d450ea3
```

Mutation: in `planChecksIn` pass no `declarations` to `selectTests`, and the cases in `check-changed-declarations.test.ts` that go through it fail while the median goes back to file-level selection.
