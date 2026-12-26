// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * A unit's history as real git tells it: a repository built in a temp directory, and the contract of the stand-in `unit-history-memory.test.support.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import "../host-units-project.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { retiredHere, addedOnSomeRef, orphanOrigin } from "../../host-units/host-drift-findings-and-notes.ts";
import { memoryUnitHistory } from "./unit-history-memory.test.support.ts";
import type { RetirementBody, RetirementWorldMaker } from "./orphaned-unit-retirements.e2e.types.ts";

/**
 * A real repository built in a temp directory: one commit ships two units and the next deletes one, plus a branch `main` has not merged that adds a third. It is built here because a history's depth is whoever cloned it, so only commits made here are a fixture. The unmerged branch sits on the same history as the retirement on purpose, so the precedence between "deleted" and "added on a ref" is exercised, and the unmerged unit must be absent from `main`'s tree or it is not an orphan.
 */
const retirement = copiedRepository("host-units-retirement-", (directory) => {
  const git = (commandArguments: string[]) =>
    String(execFileSync("git", ["-C", directory, ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment() }));
  const host = join(directory, "packages/agent-org/host");
  mkdirSync(host, { recursive: true });
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  writeFileSync(join(host, "a11ign-gone.timer"), "[Timer]\nOnCalendar=daily\n");
  writeFileSync(join(host, "a11ign-stays.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship both units"]);
  rmSync(join(host, "a11ign-gone.timer"));
  git(["add", "-A"]);
  git(["commit", "-qm", "retire one of them"]);
  git(["switch", "-qc", "pending"]);
  writeFileSync(join(host, "a11ign-pending.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship a unit on a branch"]);
  const pendingSha = git(["rev-parse", "HEAD"]).trim();
  git(["switch", "-q", "main"]);
  return { directory, pendingSha };
});

const gitIn = (directory: string) => (commandArguments: string[]) => String(execFileSync("git", ["-C", directory, ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment() }));

const inRetirementRepository = (body: RetirementBody): void => {
  const { directory, pendingSha } = retirement();
  body({ directory, git: gitIn(directory), pendingSha });
};

test("#1993: `retiredHere` reads a real deletion out of a real history, through the real argv", () => {
  inRetirementRepository(({ directory, git }) => {
    const dependencies = { shippedDir: join(directory, "packages/agent-org/host"), git };
    assert.equal(retiredHere("a11ign-gone.timer", dependencies), true,
      "a commit deleted it, so `--diff-filter=D` finds that commit -- and a stub could not have caught a "
      + "wrong flag or a path form git rejects, which is why this one runs the real thing");
    assert.equal(retiredHere("a11ign-stays.timer", dependencies), false,
      "POSITIVE CONTROL: a file still in the tree answers false, not true -- the filter is not matching "
      + "every commit that touched the path");
    assert.equal(retiredHere("a11ign-never-existed.timer", dependencies), false,
      "and a name no commit ever carried answers false, not null: the question was asked and answered, "
      + "which is a different thing from being unanswerable");
  });
});

test("#2013: `addedOnSomeRef` reads a real unmerged branch out of a real history, through the real argv", () => {
  inRetirementRepository(({ directory, git, pendingSha }) => {
    const dependencies = { shippedDir: join(directory, "packages/agent-org/host"), git };
    assert.equal(addedOnSomeRef("a11ign-pending.timer", dependencies), pendingSha,
      "the unit is absent from main's tree and added by a commit only `pending` reaches -- so HEAD's own "
      + "log, which is what `retiredHere` asks, is the one history that CANNOT answer this");
    assert.equal(addedOnSomeRef("a11ign-never-existed.timer", dependencies), "",
      "POSITIVE CONTROL: a name no commit ever carried answers `` and not a sha, so `--all` is not "
      + "matching every commit in the repository");
    assert.equal(addedOnSomeRef("a11ign-stays.timer", dependencies), git(["rev-list", "--max-parents=0", "HEAD"]).trim(),
      "and a unit still in the tree names the commit that ADDED it, not the tip -- `--diff-filter=A` is "
      + "doing the work rather than the pathspec alone");
  });
});

test("#2013: DELETION DECIDES -- a retired unit was also ADDED once, and must not read as pending", () => {
  inRetirementRepository(({ directory, git, pendingSha }) => {
    const dependencies = { shippedDir: join(directory, "packages/agent-org/host"), git };
    assert.notEqual(addedOnSomeRef("a11ign-gone.timer", dependencies), "",
      "THE CONFOUND ITSELF, asserted rather than assumed: some commit DOES add the retired unit, so the "
      + "two questions really are both true here and the precedence really is being exercised");
    assert.deepEqual(orphanOrigin("a11ign-gone.timer", dependencies), { state: "retired" });
    assert.deepEqual(orphanOrigin("a11ign-pending.timer", dependencies), { state: "unmerged", sha: pendingSha });
    assert.deepEqual(orphanOrigin("a11ign-never-existed.timer", dependencies), { state: "never" });
  });
});

const WORLDS: [string, RetirementWorldMaker][] = [
  ["git", () => {
    const { directory, pendingSha } = retirement();
    return { deps: { shippedDir: join(directory, "packages/agent-org/host"), git: gitIn(directory) }, sha: pendingSha };
  }],
  ["memory", () => {
    const sha = "c".repeat(40);
    const git = memoryUnitHistory({ deleted: ["a11ign-gone.timer"], added: { "a11ign-gone.timer": "e".repeat(40), "a11ign-pending.timer": sha } });
    return { deps: { shippedDir: "/repo/packages/agent-org/host", git }, sha };
  }],
];

for (const [name, world] of WORLDS) {
  test(`${name}: a deleted unit is retired, one only another ref added is unmerged, and one no commit carried is never shipped`, () => {
    const { deps, sha } = world();
    assert.deepEqual(["a11ign-gone.timer", "a11ign-pending.timer", "a11ign-never-existed.timer"].map((unit) => orphanOrigin(unit, deps)),
      [{ state: "retired" }, { state: "unmerged", sha }, { state: "never" }]);
  });
}
