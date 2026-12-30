/**
 * The door cases of a11ign/agent-org#3640 and HEY-370, and the mutants of the door that prove each can fail, shared by `door-refuses-stale-head.e2e.test.ts`, its two `door-stale-head-mutants-*.e2e.test.ts`
 * files and the text checks in `door-refuses-stale-head.test.ts`.
 *
 * NO CAPABILITY DECLARATION: nothing here reaches the network. `gh` is a stub first on `PATH`, answering from files by running the door's OWN `--jq`
 * over API-shaped JSON, and `git patch-id` is real, so the fixtures are real unified diffs. THE CASES ARE FUNCTIONS OF THE DOOR'S PATH, so the same
 * cases run against the door and against each mutant of it: a mutant that breaks only its own case is the proof the case can fail, and a
 * mutation whose marker is not in the door fails in the text check, so a rewording of the door cannot leave a mutant that mutates nothing.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { skipUnlessProgram } from "../../lib/test-runs/needs-program.ts";
import type { DoorCase, DoorCopy, DoorRun, DoorScenario, Review, ReviewPlacement } from "../door/door-refuses-stale-head.types.ts";
import { runDoor } from "./stale-head-cases-fixture/door-run-fixture.ts";
import { MOVED_ON, REVIEWED, REVIEWED_PLUS_MAIN } from "./stale-head-fixture.ts";

export const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the door's --jq filters with it");

export const DOOR = fileURLToPath(new URL("../../../plugins/github/reviewer/pr-review-verdict.sh", import.meta.url));
/**
 * The declaration the door reads its repository from when `GH_REPO` is unset: each mutant's copy links it beside itself, so a case fails on its mutation and not on a missing declaration.
 */
export const PROJECT_CONFIG = fileURLToPath(new URL("../../project/project-config.ts", import.meta.url));
export const PROJECT_LIB = fileURLToPath(new URL("../../lib", import.meta.url));

export const EXIT_MALFORMED = 2;
export const EXIT_SECOND_REVIEW = 3;
export const EXIT_UNDETERMINED = 4;
/** The new, documented code: the head moved since you reviewed it. Not 0, not any of the codes above. */
export const EXIT_HEAD_MOVED = 5;

const short = (sha: string): string => sha.slice(0, 8);
/**
 * The verdict line, naming `named` the way the brief tells a reviewer to.
 * @param named the full commit the verdict names; the line shows its first 8 characters
 */
export const openerNaming = (named: string): string => `**Review of #7 at \`${short(named)}\`, by reviewer-7: convinced (CI run 41)**`;

/**
 * A review the door could have posted: `commit` is where GitHub attached it, `named` what its body says it read (default: the same).
 * @param given the review to build
 * @param given.commit the commit GitHub attached the review to
 * @param given.named the commit the review's body says it read
 */
export const reviewAt = ({ commit, named = commit }: ReviewPlacement): Review =>
  ({ commit, when: "2026-10-05T07:46:04Z", state: "APPROVED", body: `${openerNaming(named)}\n\nbody` });

/**
 * The door's `gh` calls that WRITE. Everything else it asks is a read.
 * @param calls the `gh` calls the door made, in order
 */
export const posted = (calls: string[]): string[] => calls.filter((c) => c.startsWith("pr review"));
const compares = (calls: string[]): string[] => calls.filter((c) => c.includes("/compare/"));

/**
 * (a) CONTROL, FIRST: the verdict names the head, so it posts, and nothing needed comparing.
 * @param door the door script the case runs against
 */
const namedIsHead: DoorCase = (door) => {
  for (const named of [MOVED_ON, short(MOVED_ON)]) assertVerdictNamingHeadPosts(door, named);
};

/**
 * A verdict naming the head, in the full sha or in its short form, posts and compares nothing.
 *
 * @param door the door script the case runs against
 * @param named the commit the verdict names, in full or short form
 */
function assertVerdictNamingHeadPosts(door: string, named: string): void {
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: openerNaming(named) });
  assert.equal(status, 0, `${named}: ${stderr}`);
  assert.equal(posted(calls).length, 1, `${named}: the review posted`);
  assert.deepEqual(compares(calls), [], `${named}: the same commit is not compared with itself`);
}


/**
 * (b) the verdict names an earlier head with a DIFFERENT patch: nothing posts, and the exit says the head moved.
 * @param door the door script the case runs against
 */
const namedIsAnEarlierDifferentPatch: DoorCase = (door) => {
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: openerNaming(REVIEWED) });
  assert.equal(status, EXIT_HEAD_MOVED, stderr);
  assert.deepEqual(posted(calls), [], "NOTHING was posted");
  assert.deepEqual(calls.filter((c) => c.includes("/statuses/")), [], "and nothing was attributed");
  assert.match(stderr, /head moved since you reviewed it/);
  assert.ok(stderr.includes(`Review \`${MOVED_ON}\``), `it names the FULL head to review: ${stderr}`);
};

/**
 * (b), when the diff of the commit it names will not read: COULD-NOT-TELL, never "unchanged".
 * @param door the door script the case runs against
 */
const namedDiffWillNotRead: DoorCase = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(REVIEWED), compareFails: true });
  assert.equal(status, EXIT_UNDETERMINED);
  assert.deepEqual(posted(calls), []);
};

/**
 * (c) the verdict names an earlier head whose patch EQUALS the head's (a merge of `main`, #3033): the work is the same, so it posts.
 * @param door the door script the case runs against
 */
const namedIsAnEarlierEqualPatch: DoorCase = (door) => {
  const { status, calls, stderr } = runDoor(door, { head: REVIEWED_PLUS_MAIN, opener: openerNaming(REVIEWED) });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
};

/**
 * (d) a review HEADED at an old commit but attached to the new head does not block a fresh review of the new head, the patches differing.
 * @param door the door script the case runs against
 */
const secondReviewReadsTheNamedCommit: DoorCase = (door) => {
  const attachedToTheNewHead = reviewAt({ commit: MOVED_ON, named: REVIEWED });
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON), reviews: [attachedToTheNewHead] });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the fresh review of the real head posted");
};

/**
 * (d) CONTROL: a review that names the head AND sits on it is the duplicate the refusal exists for.
 * @param door the door script the case runs against
 */
const secondReviewAtTheHeadIsRefused: DoorCase = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON),
    reviews: [reviewAt({ commit: MOVED_ON })] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * (d) CONTROL: a review whose body names an EARLIER commit of an equal patch is a second review at one patch, wherever GitHub attached it.
 * @param door the door script the case runs against
 */
const secondReviewAtAnEqualNamedPatchIsRefused: DoorCase = (door) => {
  const { status, calls } = runDoor(door, { head: REVIEWED_PLUS_MAIN, opener: openerNaming(REVIEWED_PLUS_MAIN),
    reviews: [reviewAt({ commit: REVIEWED_PLUS_MAIN, named: REVIEWED })] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * (d) FALLBACK: a body that names no commit is read at `commit_id`, so the old refusal still stands for it.
 * @param door the door script the case runs against
 */
const bodyNamingNothingFallsBackToCommitId: DoorCase = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON),
    reviews: [{ commit: MOVED_ON, state: "APPROVED", when: "2026-10-05T07:46:04Z", body: "**Review of #7 at head: convinced**\n\nbody" }] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * A verdict that names no commit cannot be shown to be about the head, and the gate would never count it: refused before any `gh` call.
 * @param door the door script the case runs against
 */
const namingNothingIsMalformed: DoorCase = (door) => {
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: "**Review of #7 at head, by reviewer-7: convinced**" });
  assert.equal(status, EXIT_MALFORMED, stderr);
  assert.deepEqual(calls, [], "nothing was sent to `gh`");
  assert.match(stderr, /names no commit/);
};

/** (e) `GH_REPO` unset: the door reads the repository from the declaration beside its parent. The fixture names a repository that is NOT the
 * literal the door used to carry (`a11ign/a11ign`), so a door that falls back to that literal posts to the wrong repository and fails here. */
const DECLARED_FIXTURE = "fixture-owner/declared-repo";

const postsToTheDeclaredRepository: DoorCase = (door) => {
  assertPostsToDeclaredRepository(doorBeside(door, DECLARED_FIXTURE).copy);
};

/**
 * With `GH_REPO` unset, the review posts to the repository the copied door's declaration names.
 *
 * @param copy the door script copied beside the declaration
 */
function assertPostsToDeclaredRepository(copy: string): void {
  const { status, calls, stderr } = runDoor(copy, { head: MOVED_ON, opener: openerNaming(MOVED_ON) });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the review posted");
  assert.match(posted(calls)[0], new RegExp(`^pr review 7 --repo ${DECLARED_FIXTURE} `), "to the repository the declaration names");
}

/**
 * Copies the door under `<tmp>/reviewer/`, beside a `project-config.ts` that names `declared` (and no such file when `declared` is undefined).
 * @param door the door script to copy
 * @param declared the repository the declaration names, or undefined for no declaration
 */
function doorBeside(door: string, declared: string | undefined): DoorCopy {
  const directory = temporaryDirectory("door-repo-");
  mkdirSync(join(directory, "reviewer"));
  const copy = join(directory, "reviewer", "pr-review-verdict.sh");
  writeFileSync(copy, readFileSync(door, "utf8"));
  if (declared !== undefined) writeFileSync(join(directory, "project-config.ts"), `export function homeProjectDeclaration() { return { tracker: [{ repo: "${declared}" }] }; }\n`);
  return { copy, directory };
}

const refusesWithoutADeclaration: DoorCase = (door) => {
  assertRefusesWithoutDeclaration(doorBeside(door, undefined).copy);
};

/**
 * With no declaration beside the copied door, it refuses before sending anything to `gh`.
 *
 * @param copy the door script copied beside no declaration
 */
function assertRefusesWithoutDeclaration(copy: string): void {
  const { status, calls, stderr } = runDoor(copy, { head: MOVED_ON, opener: openerNaming(MOVED_ON) });
  assert.equal(status, EXIT_MALFORMED, stderr);
  assert.match(stderr, /the project declaration cannot be read/);
  assert.deepEqual(calls, [], "nothing was sent to `gh`");
}

export const CASES: Record<string, DoorCase> = {
  "(a) the named sha equals the head, so the review posts": namedIsHead,
  "(b) the named sha is an earlier head with a different patch: refused, exit 5, names the head": namedIsAnEarlierDifferentPatch,
  "(b) the named commit's diff will not read: could not tell, exit 4": namedDiffWillNotRead,
  "(c) the named sha is an earlier head with an equal patch id: posts": namedIsAnEarlierEqualPatch,
  "(d) a review headed at an old commit but attached to the new head does not block a fresh review": secondReviewReadsTheNamedCommit,
  "(d) CONTROL: a review that names and sits on the head still refuses a second": secondReviewAtTheHeadIsRefused,
  "(d) CONTROL: a review naming an equal-patch commit refuses a second wherever it was attached": secondReviewAtAnEqualNamedPatchIsRefused,
  "(d) FALLBACK: a body naming no commit is read at commit_id": bodyNamingNothingFallsBackToCommitId,
  "a verdict line naming no commit is malformed and sends nothing": namingNothingIsMalformed,
  "(e) GH_REPO unset: the review posts to the repository the declaration names, not a literal": postsToTheDeclaredRepository,
  "(e) GH_REPO unset: a declaration that cannot be read refuses, exit 2, and sends nothing": refusesWithoutADeclaration,
};

/** The cases that end before the door reads anything, so they run with no `jq`. */
export const CASES_WITHOUT_JQ: ReadonlySet<DoorCase> = new Set([namingNothingIsMalformed, refusesWithoutADeclaration]);

/** HEY-370: the head with one `4` dropped, as a model typed it, so no commit and no prefix of the head. */
export const MISTYPED = "0af5feab";
const mistypedOpener = `${openerNaming(MISTYPED)} — ✓`;
export const mistypedFile = `${mistypedOpener}\n\nbody\n`;
export const mendedOpener = mistypedOpener.replace(MISTYPED, () => MOVED_ON);
export const mistyped = (more: Partial<DoorScenario>): DoorRun => runDoor(DOOR, { head: MOVED_ON, opener: mistypedOpener, checkout: MOVED_ON, ...more });
