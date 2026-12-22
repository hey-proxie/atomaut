`check:changed` follows the declarations a change touches, not the files (HEY-298, step 1 of 3). Over the last 50 merges at `ae6cfc9c0` the median selection is 19.9% of the suite, down from 51.1% on the same merges.

Test files that failed in a `ci.yml` run of those 50 changes (pull request, merge queue, `main`):

- `src/packaging/live-default-seams.test.ts`, run 51079038869, commit `df4175c11`: selected (checked below).
- `src/packaging/suite-slot-signal.test.ts`, run 51086760635, commit `fc46e0555`: flake, "timed out waiting for both slots to be held"; passed 5 of 5 locally at that commit.
- `plugins/voice/helper-send.test.ts`, run 51026517714, commit `6c548ba65`: flake; passed 5 of 5 locally at that commit.

Runs 51187342553 and 51139203423 failed in the leak scan and run 50942503395 in the `ui` job, none of which `check:changed` selects from.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/check-changed*.test.ts src/packaging/selection-*.test.ts
node scripts/selection-bench.ts --merges 50 --base ae6cfc9c0 | tail -2
node scripts/selection-bench.ts --must-select <(echo "df4175c11b5f2d7be8d364e771a7aa2085b3f296 src/packaging/live-default-seams.test.ts") --base ae6cfc9c0
```

Mutation: in `planChecksIn` pass no `declarations` to `selectTests`, and the cases in `check-changed-declarations.test.ts` that go through it fail while the median goes back to file-level selection.
