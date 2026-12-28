/**
 * Shared scaffolding for the row-reachability walk tests: a real git repository with a real `origin/main`, the guard that skips when the checkout has no `origin/main`, and the branch commits the walk tests build on.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GitRunner } from "./index.types.ts";
import type { BranchSpec, CommitFileSpec, RepositoryRunner, SyntheticRepository } from "./row-reachability-fixture.types.ts";

/**
 * Checked at RUN time and reported, never as a `{ skip }` option: a skipped test is invisible in an
 * ordinary run and reads as "not applicable", and this one is skipped for a reason a reader needs — the
 * checkout has no `origin/main`, so the real-object-database tests below cannot be asked at all.
 */
export function skipsWithoutOriginMain(): boolean {
  if (originMainReadable()) return false;
  console.error("SKIPPED (no `origin/main` in this checkout, as CI's acceptance job has none): this test "
    + "drives the real object database, and a ref it cannot read is not a result it can assert on.");
  return true;
}

/**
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
 * A real git repository with a real `origin/main`, so the two-diff conjunction is exercised, not faked.
 * It also keeps the test off the checkout's own `origin/main`, which a fresh clone may lack.
 */
export function syntheticRepository(): SyntheticRepository {
  const scratch = mkdtempSync(join(tmpdir(), "a11y-region-walk-"));
  const repository = realpathSync(scratch);
  const run = gitRunnerFor(repository);
  writeBaseCommit(repository, run);
  return { repo: repository, run, cleanup: () => rmSync(repository, { recursive: true, force: true }) };
}

function gitRunnerFor(repository: string): GitRunner {
  return (arguments_: string[]) =>
    execFileSync("git", ["-C", repository, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment(), stdio: "pipe" });
}

function writeBaseCommit(repository: string, run: GitRunner): void {
  run(["init", "--quiet", "-b", "main"]);
  run(["config", "user.email", "t@t"]);
  run(["config", "user.name", "t"]);
  mkdirSync(resolve(repository, "docs"));
  writeFileSync(resolve(repository, "docs/guide.md"), "one\n");
  writeFileSync(resolve(repository, "elsewhere.mjs"), "export const a = 1;\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", "base"]);
  run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
}

/**
 * Writes `file` with `text` into the fixture's repository and commits it with `message`, on whatever branch is checked out.
 * @param fixture the repository to commit in, with the git runner for it
 * @param fixture.repo the repository's path
 * @param fixture.run the git runner for that repository
 * @param spec the file, its text and the commit message
 * @param spec.file the path to write, relative to the repository
 * @param spec.text the contents to write
 * @param spec.message the commit message
 */
export function commitFileIn(fixture: RepositoryRunner, spec: CommitFileSpec) {
  writeFileSync(resolve(fixture.repo, spec.file), spec.text);
  fixture.run(["add", "-A"]);
  fixture.run(["commit", "--quiet", "-m", spec.message]);
}

/**
 * A branch off `origin/main` that changes `path`, left unmerged.
 * @param given the branch to make
 * @param given.run the git runner for the fixture's repository
 * @param given.repo the fixture's repository path
 * @param given.name the branch to create
 * @param given.path the file the branch changes
 */
export function branchTouching({ run, repo, name, path }: BranchSpec): void {
  run(["checkout", "--quiet", "-b", name, "origin/main"]);
  writeFileSync(resolve(repo, path), "changed\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", `touch ${path}`]);
  run(["checkout", "--quiet", "main"]);
}
