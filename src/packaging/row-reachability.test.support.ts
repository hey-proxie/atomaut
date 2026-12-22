/**
 * Split out of `src/packaging/row-reachability.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: DECLARATION, EXECUTABLE, GH_MARKER, REGION_IS_A_DIRECTORY, branchTouching, clear, commitFileIn, defaultRemoteBranchListing, examined, originMainReadable, pathWithRecordingGh, refFloorSkipped, refPopulationVerdict, regionBody, remoteRefsBesidesMain, skipsWithoutOriginMain, syntheticRepo, verdictText.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { startability, subjectAndRegionFacts } from "../row-reachability.ts";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync, chmodSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

export const examined = { paths: 3, symbols: 2, region: 3 };

export const clear = { row: 189, subjectsMissing: [], heldRegions: [], examined };

export /**
 * Checked at RUN time and reported, never as a `{ skip }` option: a skipped test is invisible in an
 * ordinary run and reads as "not applicable", and this one is skipped for a reason a reader needs — the
 * checkout has no `origin/main`, so the real-object-database tests below cannot be asked at all.
 */
function skipsWithoutOriginMain(): boolean {
  if (originMainReadable()) return false;
  console.error("SKIPPED (no `origin/main` in this checkout, as CI's acceptance job has none): this test "
    + "drives the real object database, and a ref it cannot read is not a result it can assert on.");
  return true;
}

export /**
 * #719: `row-reachability` asked "is this symbol in the files the row NAMES" and reported the answer as
 * "is this symbol on `main`" — a different question its own Region cannot always answer, because a row's
 * extracted Region can miss a real file (a bare filename after a full path, a glob) without the row being
 * wrong about anything.
 *
 * THE REGRESSION FIXTURE IS #687's REAL BODY, VERBATIM (`fixtures/issue-687-body.txt`) — the case nobody
 * wrote, and the reason the existing population of hand-built fixtures above never caught this. Its own
 * Region names five things; `regionPathsFromBody` recovers three, and `environmentKey` — real, and on
 * `main` at `packages/lab/src/training/capture-cache.mjs` the entire time — lives in one of the two it
 * misses. `facts()`/`subjectAndRegionFacts()` are the actual mechanism (`startability` above is the pure
 * verdict one level up, already exercised against hand-built facts; this is the layer that computes them).
 *
 * These tests drive `subjectAndRegionFacts` against the real `origin/main` and real remote refs in
 * whatever checkout runs them, exactly as `facts()` does live — no live `gh issue view` in the test itself
 * (the body is a saved snapshot, so an edit to the real #687 cannot make this test flaky), but a real `git
 * grep` against a real, shared object database, the same choice `pre-push-resolve-toward-main.test.ts`
 * makes for the same reason: a guard whose fixture is invented is one nobody has seen bite.
 */
/**
 * Is `origin/main` a readable ref HERE? — #772, and the answer is not always yes.
 *
 * CI's acceptance job checks out the PR's merge ref and has no `origin/main`: measured, `git grep … 
 * origin/main` there is `fatal: ambiguous argument 'origin/main': unknown revision`. The tests below drive
 * the real object database deliberately — a guard whose fixture is invented is one nobody has seen bite —
 * but that choice means the ref they need can be absent, and **before #772 those runs passed anyway**,
 * because an unreadable ref returned the same empty list as a ref that genuinely lacked the symbol. Three
 * assertions in this file were green in CI for that reason, which is the very conflation the row fixes.
 *
 * So they SKIP LOUDLY where the ref is missing, rather than asserting against an environment they do not
 * have — and rather than passing for a reason that has nothing to do with what they claim.
 */
function originMainReadable(): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", "origin/main"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  }
}

/**
 * #1064: THE REF POPULATION, AND WHY ITS FLOOR NEEDS THE SAME TREATMENT `origin/main` GOT.
 *
 * The floor below asserts `examined.refs > 0`, and #772 added it for a reason that is still right: `const
 * refs = []` keeps the spelling, keeps the count, and reports zero for every row for ever. **An empty
 * population must not read as a clean result.**
 *
 * But it was asserting against an environment CI does not have. `actions/checkout` fetches the pull
 * request's ref and its base -- not the other ~290 `origin/agent/*` -- so the count is legitimately zero
 * and the test failed on the checkout rather than on the code. Measured: `docs` was red on #1057 (whose
 * tree predates #1056) and on #1062, both `not ok 2078`, and #1057 MERGED through it.
 *
 * So: the sibling of `skipsWithoutOriginMain`, one population along. A ref population it cannot have is
 * not a result it can assert on either.
 *
 * WHAT MAKES THE READ NON-CIRCULAR, AND MY FIRST ANSWER WAS WRONG. I wrote that this asks "a different
 * question", and it did -- through a BYTE-IDENTICAL invocation and filter:
 *
 *     the subject   git for-each-ref --format=%(refname:short) refs/remotes/origin   (row-reachability.ts)
 *                     .filter(r => r && r !== "origin/main" && !r.startsWith("origin/HEAD"))
 *     the guard     the same command, the same filter
 *
 * worker-capture reviewing #1070: **circular with an extra step, and the step is zero-width.** A defect in
 * `unmergedRefs` -- a wrong refspec, a filter eating too much -- makes the subject see zero AND this
 * report zero available, and the test then SKIPS BY NAME saying the checkout cannot hold a population,
 * when the truth is the function under test cannot see the population that is there. **A skip nobody can
 * second-guess reports as "not applicable".**
 *
 * So it takes a DIFFERENT ROUTE to the same store. `git branch -r` and `for-each-ref refs/remotes/origin`
 * read the same refs and do not agree on how many there are -- measured here, 313 against 302, because
 * `branch -r` renders the `origin/HEAD -> origin/main` symref as a line and formats differently. **The
 * assertion is not that the counts match; it is that a route the subject does not use also finds refs
 * here.** Two commands cannot both be wrong in the same way, which is the only property this needs.
 *
 * The class it protects against is a wrong invocation, not a corrupt ref database -- if the store itself
 * is unreadable both routes return nothing and the skip is then correct.
 *
 * AND A NOTE ON THE NAME, because the message below inherits it. `unmergedRefs()` enumerates
 * `refs/remotes/origin` minus `origin/main` and `origin/HEAD` -- it never asks whether anything is
 * MERGED. A branch fully landed on main is in that list. The floor's own failure text says "this checkout
 * has unmerged remote branches", which is a claim the function does not compute; this file cannot fix the
 * name (out of #1064's Region) and will not repeat it.
 */
export function remoteRefsBesidesMain(
  { run = defaultRemoteBranchListing }: { run?: () => string } = {},
): number {
  try {
    return run().split("\n").map((r) => r.trim())
      .filter((r) => r && r !== "origin/main" && !r.startsWith("origin/HEAD")).length;
  } catch {
    return 0;
  }
}

/** DELIBERATELY NOT the subject's `for-each-ref` -- see the header above for why the difference is the
 *  whole point. `branch -r` indents and renders the HEAD symref as `origin/HEAD -> origin/main`. */
export const defaultRemoteBranchListing = (): string =>
  execFileSync("git", ["branch", "-r"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * #1064: `"skip"` when the checkout cannot hold a population, `"held"` when the floor is satisfied,
 * `"vacuous"` when there is a population to search and the search returned nothing.
 *
 * PURE, so both directions are drivable. A skip proved only by running in an environment that happens to
 * lack refs is a skip proved to be quiet, which is the defect this row is about wearing a different hat.
 */
export function refPopulationVerdict(
  { available, examined }: { available: number; examined: number | undefined },
): "skip" | "held" | "vacuous" {
  if (available === 0) return "skip";
  return examined !== undefined && examined > 0 ? "held" : "vacuous";
}

/**
 * Reported at RUN time and never as a `{ skip }` option, for `skipsWithoutOriginMain`'s reason: a skipped
 * test is invisible in an ordinary run and reads as "not applicable", and this one is skipped for a reason
 * a reader needs.
 */
export function refFloorSkipped(available: number, { warn = console.error } = {}): boolean {
  if (available > 0) return false;
  warn("SKIPPED, ref-population floor only (this checkout holds no remote-tracking branch under "
    + "`origin/` besides main, as a CI checkout does not): a zero here is explained by the checkout, so "
    + "the floor can tell nothing from it. The rest of this test still ran.");
  return true;
}

export /**
 * #1566: THE WALK OVER REAL REFS NEVER SPAWNS `gh` -- proved with a branch that makes it try.
 *
 * worker-capture's local CI selection on #1513 logged three `gh pr list` calls from this file under a refusing
 * shim, and the suite still passed: `prState` turns a refused call into "PR state unreadable". Whether the calls
 * happened depended on who had pushed what -- #1513's branch changed a file #687's Region declares. So the branch
 * is BUILT here, under a disposable ref, and a `gh` that records being run is first on `PATH`.
 */
const GH_MARKER = join(tmpdir(), `a11y-1566-gh-ran.${process.pid}`);

export /** Owner read/write/execute, group and others read/execute: a script `PATH` can run. */
const EXECUTABLE = 0o755;

export /** A `PATH` whose first entry holds a `gh` that records being run and fails, as the refusing shim does. */
function pathWithRecordingGh(): string {
  const dir = tmpDir("a11y-1566-");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$*" >> ${GH_MARKER}\nexit 97\n`);
  chmodSync(join(dir, "gh"), EXECUTABLE);
  return `${dir}:${process.env.PATH ?? ""}`;
}

export /** A real git repository with a real `origin/main`, so the two-diff conjunction is exercised, not faked. */
function syntheticRepo(): { repo: string; run: (args: string[]) => string; cleanup: () => void } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "a11y-region-walk-")));
  const run = (args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: sandboxGitEnv(), stdio: "pipe" });
  run(["init", "--quiet", "-b", "main"]);
  run(["config", "user.email", "t@t"]);
  run(["config", "user.name", "t"]);
  mkdirSync(resolve(repo, "docs"));
  writeFileSync(resolve(repo, "docs/guide.md"), "one\n");
  writeFileSync(resolve(repo, "elsewhere.mjs"), "export const a = 1;\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", "base"]);
  run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return { repo, run, cleanup: () => rmSync(repo, { recursive: true, force: true }) };
}

export /** Writes `file` with `text` into the fixture's repository and commits it with `message`, on whatever branch is checked out. */
function commitFileIn(fixture: { repo: string, run: (args: string[]) => string }, spec: { file: string, text: string, message: string }) {
  writeFileSync(resolve(fixture.repo, spec.file), spec.text);
  fixture.run(["add", "-A"]);
  fixture.run(["commit", "--quiet", "-m", spec.message]);
}

export /** A branch off `origin/main` that changes `path`, left unmerged. */
function branchTouching(run: (args: string[]) => string, repo: string, name: string, path: string): void {
  run(["checkout", "--quiet", "-b", name, "origin/main"]);
  writeFileSync(resolve(repo, path), "changed\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", `touch ${path}`]);
  run(["checkout", "--quiet", "main"]);
}

export const REGION_IS_A_DIRECTORY = "## Region\n\n```\ndocs/\n```\n";

export // #2177: THREE REGION STATES, THREE SENTENCES. `row-file` demands `its deliverable is not a commit` from a
// row with no files; this reader used to branch on the COUNT alone, so a row that had declared it got told
// to "check the section names files" -- advice that would have `row-file` reserve paths that do not exist.
// Driven from the body through `subjectAndRegionFacts`, the seam that sees both, never from a hand-built
// `examined`, so a fix that only reached `startability` would leave these red.
const DECLARATION = "Its deliverable is not a commit: a host action. Nothing in this tree changes.";

export const regionBody = (region: string | null) => (region === null
  ? "## What it is\nx\n\n## Acceptance\nn/a\n"
  : `## What it is\nx\n\n## Region\n${region}\n\n## Acceptance\nn/a\n`);

export const verdictText = (body: string) => {
  const facts = subjectAndRegionFacts(body, { run: () => "", refs: () => [], state: () => "no PR" });
  return startability({ row: 2177, ...facts, state: "OPEN" }).lines.join("\n");
};
