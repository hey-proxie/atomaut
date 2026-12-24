/**
 * a11ign/agent-org#3640 (found on a11ign#3623): THE DOOR REFUSES A VERDICT HEADED AT ONE COMMIT THAT GITHUB WOULD ATTACH TO ANOTHER, AND READS A
 * REVIEW'S COMMIT FROM ITS BODY.
 *
 * `gh pr review` has no commit option: it attaches to whatever the head is when it runs. #3623's head moved at 07:45:36Z, the approval headed
 * `61389c15` was submitted at 07:46:04Z and GitHub recorded it on `0af5fe4a`, a patch the text did not describe (`git patch-id --stable`:
 * 6394ec2b98ac vs 7317a73c3bfb). The door then refused the right review of the real head as "already has a review at an equal patch", because
 * it compared the review's `commit_id` (the head) and not the commit its body names. Both halves are one hole.
 *
 * NO CAPABILITY DECLARATION: nothing here reaches the network. `gh` is a stub first on `PATH`, answering from files by running the door's OWN `--jq`
 * over API-shaped JSON, and `git patch-id` is real, so the fixtures are real unified diffs. THE CASES ARE FUNCTIONS OF THE DOOR'S PATH, so the same
 * cases run against the door and against each mutant of it: a mutant that breaks only its own case is the proof the case can fail, and a
 * mutation whose marker is not in the door fails here, so a rewording of the door cannot leave a mutant that mutates nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { skipUnlessProgram } from "../lib/needs-program.ts";
import { DIFFS, MOVED_ON, REVIEWED, REVIEWED_PLUS_MAIN, writeCheckout } from "./door-stale-head/stale-head-fixture.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the door's --jq filters with it");

const DOOR = fileURLToPath(new URL("../../plugins/github/reviewer/pr-review-verdict.sh", import.meta.url));
/**
 * The declaration the door reads its repository from when `GH_REPO` is unset: each mutant's copy links it beside itself, so a case fails on its mutation and not on a missing declaration.
 */
const PROJECT_CONFIG = fileURLToPath(new URL("../project/project-config.ts", import.meta.url));
const PROJECT_LIB = fileURLToPath(new URL("../lib", import.meta.url));

const EXIT_MALFORMED = 2;
const EXIT_SECOND_REVIEW = 3;
const EXIT_UNDETERMINED = 4;
/** The new, documented code: the head moved since you reviewed it. Not 0, not any of the codes above. */
const EXIT_HEAD_MOVED = 5;

const short = (sha: string): string => sha.slice(0, 8);
/**
 * The verdict line, naming `named` the way the brief tells a reviewer to.
 * @param named the full commit the verdict names; the line shows its first 8 characters
 */
const openerNaming = (named: string): string => `**Review of #7 at \`${short(named)}\`, by reviewer-7: convinced (CI run 41)**`;

interface Review { when: string; state: string; commit: string; body: string }
/**
 * A review the door could have posted: `commit` is where GitHub attached it, `named` what its body says it read (default: the same).
 * @param given the review to build
 * @param given.commit the commit GitHub attached the review to
 * @param given.named the commit the review's body says it read
 * @param given.when when the review was submitted
 */
const reviewAt = ({ commit, named = commit, when }: { commit: string; named?: string; when: string }): Review =>
  ({ commit, when, state: "APPROVED", body: `${openerNaming(named)}\n\nbody` });

interface Scenario {
  head: string;
  /** The line the verdict file opens with. */
  opener: string;
  reviews?: Review[];
  /** The compare read fails. */
  compareFails?: boolean;
  /** The commit read fails with something that is not GitHub's "No commit found". */
  commitReadFails?: boolean;
  /** The commit the folder the door runs in is checked out at, or null for a folder that is no checkout. */
  checkout?: string | null;
  /** The verdict file cannot be written. */
  readOnlyVerdict?: boolean;
  /** `GIT_DIR` names another checkout, at this commit. */
  gitDirAt?: string;
  /** The `bash` compatibility level the door runs at. */
  bashCompat?: string;
}
/** `verdictAfter` is the verdict file when the door ended, and `kept` its `refused-` copy. */
interface Run { status: number | null; calls: string[]; stderr: string; verdictAfter: string; kept: string | null }

/**
 * The door's `gh` calls that WRITE. Everything else it asks is a read.
 * @param calls the `gh` calls the door made, in order
 */
const posted = (calls: string[]): string[] => calls.filter((c) => c.startsWith("pr review"));
const compares = (calls: string[]): string[] => calls.filter((c) => c.includes("/compare/"));

type Case = (door: string) => void;

/**
 * (a) CONTROL, FIRST: the verdict names the head, so it posts, and nothing needed comparing.
 * @param door the door script the case runs against
 */
const namedIsHead: Case = (door) => {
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
 * Runs the door once against a stub `gh` that answers from files in a temporary directory.
 * The stub resolves an abbreviated sha as `gh` does, since the door reads the commit a body names, which is 8 characters.
 * @param door the door script to run
 * @param scenario the head, the verdict's opener, the reviews and whether the compare read fails
 */
function runDoor(door: string, scenario: Scenario): Run {
  const dir = mkdtempSync(join(tmpdir(), "door-stale-"));
  try {
    writeStubFixtures(dir, scenario);
    return runStubbedDoor(dir, door, scenario);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Writes the verdict, the pull request, the reviews, the diffs and the stand-in `gh` into `dir`.
 *
 * @param dir the empty temporary directory the fixtures go in
 * @param scenario the head, the verdict's opener, the reviews and whether the compare read fails
 */
function writeStubFixtures(dir: string, scenario: Scenario): void {
  writeFileSync(join(dir, "verdict.md"), `${scenario.opener}\n\nbody\n`);
  writeFileSync(join(dir, "pr.json"), JSON.stringify({ head: { sha: scenario.head }, base: { ref: "main" } }));
  writeFileSync(join(dir, "reviews.json"), JSON.stringify((scenario.reviews ?? []).map((r) => ({
    submitted_at: r.when, state: r.state, commit_id: r.commit, html_url: `https://example/pull/7#review-${r.when}`, body: r.body }))));
  for (const [sha, diff] of Object.entries(DIFFS)) writeFileSync(join(dir, `diff-${sha}`), diff);
  if (scenario.compareFails) writeFileSync(join(dir, "fail-compare"), "");
  if (scenario.commitReadFails) writeFileSync(join(dir, "fail-commit"), "");
  if (scenario.readOnlyVerdict) chmodSync(join(dir, "verdict.md"), 0o444);
  if (scenario.checkout !== undefined) writeCheckout(join(dir, "checkout"), scenario.checkout);
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash
D="${dir}"
a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "$D/log"
jq_arg=""; prev=""
for x in "$@"; do [[ "$prev" == --jq ]] && jq_arg="$x"; prev="$x"; done
case "$a" in
  "pr review"*|*"--method POST"*) exit 0 ;;
  *"/check-runs"*) echo '{"check_runs":[]}' | jq -r "$jq_arg" ;;
  *"/commits/"*) [[ ! -f "$D/fail-commit" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
    sha="\${a##*/commits/}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*)
    [[ -f "\${f[0]}" ]] || { echo "gh: No commit found for SHA: $sha (HTTP 422)" >&2; exit 1; } ;;
  *"/compare/"*) [[ ! -f "$D/fail-compare" ]] || exit 1
    sha="\${a##*...}"; sha="\${sha%% *}"; f=("$D"/diff-"$sha"*); cat "\${f[0]}" ;;
  *"/pulls/7/reviews?"*"select("*) jq -r "$jq_arg" "$D/reviews.json" ;;
  *"/pulls/7/reviews?"*) jq --rawfile b "$D/verdict.md" '. + [{html_url: "https://example/review/1", commit_id: "deadbeef", body: ($b | rtrimstr("\\n"))}]' \\
    "$D/reviews.json" | jq -r "$jq_arg" ;;
  *"/pulls/7 "*) jq -r "$jq_arg" "$D/pr.json" ;;
esac
`, { mode: 0o755 });
}

/**
 * Runs the door once against the stand-in `gh` written by `writeStubFixtures`, and reads back the calls it made.
 *
 * @param dir the directory holding the fixtures and the stand-in `gh`
 * @param door the door script to run
 * @param scenario where the door runs and what its environment adds
 * @param scenario.checkout the folder the door runs in; undefined leaves it the test's own
 * @param scenario.gitDirAt the commit of the checkout `GIT_DIR` names
 * @param scenario.bashCompat the `bash` compatibility level
 */
function runStubbedDoor(dir: string, door: string, { checkout, gitDirAt, bashCompat }: Scenario): Run {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH}`, A11Y_REVIEWER_SESSION: "reviewer-7" };
  delete env.GH_REPO;
  if (bashCompat !== undefined) env.BASH_COMPAT = bashCompat;
  if (gitDirAt !== undefined) {
    writeCheckout(join(dir, "elsewhere"), gitDirAt);
    env.GIT_DIR = join(dir, "elsewhere", ".git");
  }
  const cwd = checkout === undefined ? undefined : join(dir, "checkout");
  const run = spawnSync("bash", [door, "7", "convinced", join(dir, "verdict.md")], { cwd, env, encoding: "utf8" });
  const log = join(dir, "log");
  const kept = join(dir, "refused-verdict.md");
  return { status: run.status, calls: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [], stderr: run.stderr,
    verdictAfter: readFileSync(join(dir, "verdict.md"), "utf8"), kept: existsSync(kept) ? readFileSync(kept, "utf8") : null };
}

/**
 * (b) the verdict names an earlier head with a DIFFERENT patch: nothing posts, and the exit says the head moved.
 * @param door the door script the case runs against
 */
const namedIsAnEarlierDifferentPatch: Case = (door) => {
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
const namedDiffWillNotRead: Case = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(REVIEWED), compareFails: true });
  assert.equal(status, EXIT_UNDETERMINED);
  assert.deepEqual(posted(calls), []);
};

/**
 * (c) the verdict names an earlier head whose patch EQUALS the head's (a merge of `main`, #3033): the work is the same, so it posts.
 * @param door the door script the case runs against
 */
const namedIsAnEarlierEqualPatch: Case = (door) => {
  const { status, calls, stderr } = runDoor(door, { head: REVIEWED_PLUS_MAIN, opener: openerNaming(REVIEWED) });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1);
};

/**
 * (d) a review HEADED at an old commit but attached to the new head does not block a fresh review of the new head, the patches differing.
 * @param door the door script the case runs against
 */
const secondReviewReadsTheNamedCommit: Case = (door) => {
  const attachedToTheNewHead = reviewAt({ commit: MOVED_ON, named: REVIEWED, when: "2026-10-05T07:46:04Z" });
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON), reviews: [attachedToTheNewHead] });
  assert.equal(status, 0, stderr);
  assert.equal(posted(calls).length, 1, "the fresh review of the real head posted");
};

/**
 * (d) CONTROL: a review that names the head AND sits on it is the duplicate the refusal exists for.
 * @param door the door script the case runs against
 */
const secondReviewAtTheHeadIsRefused: Case = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON),
    reviews: [reviewAt({ commit: MOVED_ON, when: "2026-10-05T07:46:04Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * (d) CONTROL: a review whose body names an EARLIER commit of an equal patch is a second review at one patch, wherever GitHub attached it.
 * @param door the door script the case runs against
 */
const secondReviewAtAnEqualNamedPatchIsRefused: Case = (door) => {
  const { status, calls } = runDoor(door, { head: REVIEWED_PLUS_MAIN, opener: openerNaming(REVIEWED_PLUS_MAIN),
    reviews: [reviewAt({ commit: REVIEWED_PLUS_MAIN, named: REVIEWED, when: "2026-10-05T07:46:04Z" })] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * (d) FALLBACK: a body that names no commit is read at `commit_id`, so the old refusal still stands for it.
 * @param door the door script the case runs against
 */
const bodyNamingNothingFallsBackToCommitId: Case = (door) => {
  const { status, calls } = runDoor(door, { head: MOVED_ON, opener: openerNaming(MOVED_ON),
    reviews: [{ commit: MOVED_ON, state: "APPROVED", when: "2026-10-05T07:46:04Z", body: "**Review of #7 at head: convinced**\n\nbody" }] });
  assert.equal(status, EXIT_SECOND_REVIEW);
  assert.deepEqual(posted(calls), []);
};

/**
 * A verdict that names no commit cannot be shown to be about the head, and the gate would never count it: refused before any `gh` call.
 * @param door the door script the case runs against
 */
const namingNothingIsMalformed: Case = (door) => {
  const { status, calls, stderr } = runDoor(door, { head: MOVED_ON, opener: "**Review of #7 at head, by reviewer-7: convinced**" });
  assert.equal(status, EXIT_MALFORMED, stderr);
  assert.deepEqual(calls, [], "nothing was sent to `gh`");
  assert.match(stderr, /names no commit/);
};

/** (e) `GH_REPO` unset: the door reads the repository from the declaration beside its parent. The fixture names a repository that is NOT the
 * literal the door used to carry (`a11ign/a11ign`), so a door that falls back to that literal posts to the wrong repository and fails here. */
const DECLARED_FIXTURE = "fixture-owner/declared-repo";

const postsToTheDeclaredRepository: Case = (door) => {
  const { copy, dir } = doorBeside(door, DECLARED_FIXTURE);
  try {
    assertPostsToDeclaredRepository(copy);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
function doorBeside(door: string, declared: string | undefined): { copy: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "door-repo-"));
  mkdirSync(join(dir, "reviewer"));
  const copy = join(dir, "reviewer", "pr-review-verdict.sh");
  writeFileSync(copy, readFileSync(door, "utf8"));
  if (declared !== undefined) writeFileSync(join(dir, "project-config.ts"), `export function homeProjectDeclaration() { return { tracker: [{ repo: "${declared}" }] }; }\n`);
  return { copy, dir };
}

const refusesWithoutADeclaration: Case = (door) => {
  const { copy, dir } = doorBeside(door, undefined);
  try {
    assertRefusesWithoutDeclaration(copy);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

const CASES: Record<string, Case> = {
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
const CASES_WITHOUT_JQ: ReadonlySet<Case> = new Set([namingNothingIsMalformed, refusesWithoutADeclaration]);
for (const [name, assertCase] of Object.entries(CASES)) test(name, { skip: CASES_WITHOUT_JQ.has(assertCase) ? false : NEEDS_JQ }, () => assertCase(DOOR));

test("the new code is its own: not 0, and none of the codes the door already had", () => {
  for (const other of [0, EXIT_MALFORMED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED]) assert.notEqual(EXIT_HEAD_MOVED, other);
  assert.match(readFileSync(DOOR, "utf8"), new RegExp(`EXIT_HEAD_MOVED=${EXIT_HEAD_MOVED}\\b`), "and the door says 5 by the same name");
  assert.match(readFileSync(DOOR, "utf8"), /^#\s+5\s+REFUSED: the head moved since you reviewed it/m, "and documents it in its header");
});

/** HEY-370: the head with one `4` dropped, as a model typed it, so no commit and no prefix of the head. */
const MISTYPED = "0af5feab";
const mistypedOpener = `${openerNaming(MISTYPED)} — ✓`;
const mistypedFile = `${mistypedOpener}\n\nbody\n`;
const mendedOpener = mistypedOpener.replace(MISTYPED, MOVED_ON);
const mistyped = (more: Partial<Scenario>): Run => runDoor(DOOR, { head: MOVED_ON, opener: mistypedOpener, checkout: MOVED_ON, ...more });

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
function assertUnmended(run: Run, status: number, ids: string[]): void {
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
  assertUnmended(mistyped({ checkout: null }), EXIT_HEAD_MOVED, ["NOT POSTED.", MISTYPED, "is not a git checkout", "/checkout,", MOVED_ON]);
});

test("a commit read that fails some other way is could-not-tell, never a mend", { skip: NEEDS_JQ }, () => {
  assertUnmended(mistyped({ commitReadFails: true }), EXIT_UNDETERMINED, [MISTYPED, MOVED_ON]);
});

test("a mended verdict refused as a second review is kept under the head's id", { skip: NEEDS_JQ }, () => {
  const { status, stderr, kept } = mistyped({ reviews: [reviewAt({ commit: MOVED_ON, when: "2026-10-05T07:46:04Z" })] });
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

const AT_DOOR = (name: string): string => Object.keys(CASES).find((k) => k.includes(name)) as string;

interface Mutant { name: string; from: string; to: string; breaks: string[] }
const MUTANTS: Mutant[] = [
  { name: "the stale-head check never runs", from: "\nrefuse_stale_head\n", to: "\n:\n",
    breaks: [AT_DOOR("(b) the named sha is an earlier head"), AT_DOOR("diff will not read")] },
  { name: "any named sha other than the head is refused, whatever its patch", from: '[[ "$named_pid" != "$HEAD_PID" ]] || return 0', to: ":",
    breaks: [AT_DOOR("(c) the named sha")] },
  { name: "the head is refused as moved even when the verdict names it", from: 'same_commit "$named" "$PR_HEAD" && return 0', to: 'same_commit "$named" "$PR_HEAD" && exit 5',
    breaks: Object.keys(CASES).filter((k) => /\(a\)|\(d\) (a review headed|CONTROL|FALLBACK)|\(e\) GH_REPO unset: the review posts/.test(k)) },
  { name: "the named commit is compared only when it is spelt exactly as the head", from: 'local a="${1,,}" b="${2,,}"', to: 'local a="$1" b="$2"; [[ "$a" == "$b" ]] && return 0; return 1',
    breaks: [AT_DOOR("(a) the named sha equals the head")] },
  { name: "the second-review refusal reads commit_id, not the body", from: '((.body | split("\\n")[0] | capture("(^|[^A-Za-z0-9_])(at|of)\\\\s+`(?<sha>[0-9a-fA-F]{7,40})`")? | .sha) // .commit_id)', to: ".commit_id",
    breaks: [AT_DOOR("(d) a review headed at an old commit")] },
  { name: "a body that names no commit is read at nothing", from: "// .commit_id", to: '// ""',
    breaks: [AT_DOOR("(d) FALLBACK")] },
  { name: "a verdict line naming no commit is posted unchecked", from: '[[ -n "$named" ]] ||', to: "true ||",
    breaks: [AT_DOOR("naming no commit is malformed")] },
  { name: "GH_REPO unset falls back to the literal the door used to carry", from: 'REPO="${GH_REPO:-}"', to: 'REPO="${GH_REPO:-a11ign/a11ign}"',
    breaks: [AT_DOOR("(e) GH_REPO unset: the review posts"), AT_DOOR("(e) GH_REPO unset: a declaration")] },
  { name: "a named diff that will not read counts as unchanged", from: "|| { settle_unreadable_commit; return 0; }", to: "|| return 0",
    breaks: [AT_DOOR("diff will not read")] },
];

test("every mutant's marker is in the door exactly once, so none mutates nothing", () => {
  const source = readFileSync(DOOR, "utf8");
  for (const { name, from } of MUTANTS) assert.equal(source.split(from).length - 1, 1, `${name}: marker not found exactly once`);
});

/**
 * Links the declaration and the library beside a copy of the door, under `dir/reviewer`.
 *
 * @param dir the empty temporary directory the copy is made in
 */
function linkDoorFixtures(dir: string): void {
  mkdirSync(join(dir, "reviewer"));
  symlinkSync(PROJECT_CONFIG, join(dir, "project-config.ts"));
  symlinkSync(PROJECT_LIB, join(dir, "lib"));
}

/**
 * Writes the door with one mutation and checks that exactly the cases which guard that place fail.
 *
 * @param dir the directory holding the copy of the door
 * @param source the text of the real door
 * @param mutant the mutation and the case names it must break
 */
function assertMutantBreaksItsCases(dir: string, source: string, mutant: Mutant): void {
  const mutated = join(dir, "reviewer", "pr-review-verdict.sh");
  writeFileSync(mutated, source.replace(mutant.from, () => mutant.to));
  const failing = Object.entries(CASES).filter(([, run]) => {
    try { run(mutated); return false; } catch { return true; }
  }).map(([caseName]) => caseName).sort();
  assert.deepEqual(failing, [...new Set(mutant.breaks)].sort(), `mutant "${mutant.name}"`);
}

test("each mutant breaks exactly the cases that guard its place, and the cases pass on the real door", { skip: NEEDS_JQ }, () => {
  const source = readFileSync(DOOR, "utf8");
  const dir = mkdtempSync(join(tmpdir(), "door-mutant-"));
  try {
    linkDoorFixtures(dir);
    for (const mutant of MUTANTS) assertMutantBreaksItsCases(dir, source, mutant);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
