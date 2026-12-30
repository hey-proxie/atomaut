/**
 * a11ign/agent-org#3640 (found on a11ign#3623): THE DOOR REFUSES A VERDICT HEADED AT ONE COMMIT THAT GITHUB WOULD ATTACH TO ANOTHER, AND READS A
 * REVIEW'S COMMIT FROM ITS BODY.
 *
 * `gh pr review` has no commit option: it attaches to whatever the head is when it runs. #3623's head moved at 07:45:36Z, the approval headed
 * `61389c15` was submitted at 07:46:04Z and GitHub recorded it on `0af5fe4a`, a patch the text did not describe (`git patch-id --stable`:
 * 6394ec2b98ac vs 7317a73c3bfb). The door then refused the right review of the real head as "already has a review at an equal patch", because
 * it compared the review's `commit_id` (the head) and not the commit its body names. Both halves are one hole.
 *
 * The cases, the stand-in `gh` and the mutants are in `../door-stale-head/stale-head-cases-fixture.ts`. The other mutants run in `door-stale-head-mutants-*.e2e.test.ts`: one file may start at most 50 programs, and a
 * mutant runs every case.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CASES, CASES_WITHOUT_JQ, DOOR, EXIT_HEAD_MOVED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED, mendedOpener, MISTYPED, mistyped, mistypedFile, NEEDS_JQ, openerNaming, posted, reviewAt } from "../door-stale-head/stale-head-cases-fixture.ts";
import { runDoor } from "../door-stale-head/stale-head-cases-fixture/door-run-fixture.ts";
import { assertMutantsBreakTheirCases, UNREADABLE_MUTANTS } from "../door-stale-head/stale-head-cases-fixture/mutants-fixture.ts";
import { MOVED_ON, REVIEWED } from "../door-stale-head/stale-head-fixture.ts";
import type { DoorRun } from "./door-refuses-stale-head.types.ts";

for (const [name, assertCase] of Object.entries(CASES)) test(name, { skip: CASES_WITHOUT_JQ.has(assertCase) ? false : NEEDS_JQ }, () => assertCase(DOOR));

test("an unknown commit with the checkout at the head: the verdict posts and is kept under the checkout's id", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr, verdictAfter } = mistyped({ bashCompat: "42" });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
  assert.ok(posted(calls)[0].includes(`--body ${mendedOpener}  body`), posted(calls)[0]);
  assert.equal(verdictAfter, `${mendedOpener}\n\nbody\n`, "only the id changed in the file");
  assert.match(stderr, new RegExp(`GitHub knows no commit ${MISTYPED};.*now names ${MOVED_ON}`));
});

test("a real commit with another patch is not mended, though the checkout is at the head", { skip: NEEDS_JQ }, () => {
  const { status, calls, stderr, verdictAfter } = runDoor(DOOR, { head: MOVED_ON, opener: openerNaming(REVIEWED), checkout: MOVED_ON });
  assert.equal(status, EXIT_HEAD_MOVED, stderr);
  assert.deepEqual(posted(calls), []);
  assert.equal(verdictAfter, `${openerNaming(REVIEWED)}\n\nbody\n`);
  assert.match(stderr, /head moved since you reviewed it/);
});

/**
 * Nothing posted, the file as it was, and every id in the last line, which is the one the board shows.
 *
 * @param run the door's run
 * @param status the exit expected
 * @param ids what the last line of stderr must say
 */
function assertUnmended(run: DoorRun, status: number, ids: string[]): void {
  assert.equal(run.status, status, run.stderr);
  assert.deepEqual(posted(run.calls), []);
  assert.equal(run.verdictAfter, mistypedFile);
  const last = run.stderr.trimEnd().split("\n").at(-1) as string;
  for (const id of ids) assert.ok(last.includes(id), `${id} in: ${last}`);
}

test("an unknown commit with the checkout behind the head is refused, naming all three ids", { skip: NEEDS_JQ }, () => {
  assertUnmended(mistyped({ checkout: REVIEWED, gitDirAt: MOVED_ON }), EXIT_HEAD_MOVED, ["NOT POSTED.", MISTYPED, `checkout is at ${REVIEWED}`, MOVED_ON]);
});

test("an unknown commit with no checkout is refused", { skip: NEEDS_JQ }, () => {
  assertUnmended(mistyped({ checkout: { missing: true } }), EXIT_HEAD_MOVED, ["NOT POSTED.", MISTYPED, "is not a git checkout", "/checkout,", MOVED_ON]);
});

test("a commit read that fails some other way is could-not-tell, never a mend", { skip: NEEDS_JQ }, () => {
  assertUnmended(mistyped({ commitReadFails: true }), EXIT_UNDETERMINED, [MISTYPED, MOVED_ON]);
});

test("a mended verdict refused as a second review is kept under the head's id", { skip: NEEDS_JQ }, () => {
  const { status, stderr, kept } = mistyped({ reviews: [reviewAt({ commit: MOVED_ON })] });
  assert.equal(status, EXIT_SECOND_REVIEW, stderr);
  assert.equal(kept, `${mendedOpener}\n\nbody\n`);
});

const skipUnwritable = process.getuid?.() === 0 ? "root writes a read-only file" : NEEDS_JQ;
test("a verdict file that cannot be written still posts the mended text, and says so", { skip: skipUnwritable }, () => {
  const { status, calls, stderr, verdictAfter } = mistyped({ readOnlyVerdict: true });
  assert.equal(status, 0, stderr);
  assert.ok(posted(calls)[0].includes(MOVED_ON));
  assert.equal(verdictAfter, mistypedFile);
  assert.match(stderr, /still names 0af5feab/);
});

test("each mutant breaks exactly the cases that guard its place, and the cases pass on the real door", { skip: NEEDS_JQ }, () => {
  assertMutantsBreakTheirCases(UNREADABLE_MUTANTS);
});
