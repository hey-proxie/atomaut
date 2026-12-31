/**
 * #1433: A WORKER SHELL WITHOUT `ATOMAUT_HOST` IN A CLONE'S WORKTREE. The refusal names the host declaration whose `clones` map names that clone, and the
 * value to set. Its controls: a declaration that names another checkout is not named, a sibling file that cannot be read is skipped, and a directory in no
 * repository still refuses without a path.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { ProjectDeclarationRefusalError, resolveHomeCheckout } from "./project-config.ts";
import type { ClonesDeclaration } from "./project-config.types.ts";

const git = (cwd: string, arguments_: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...arguments_], { cwd, env: sandboxGitEnvironment(), stdio: "ignore" });

/** A clone `agent-org` with a linked worktree, built once; each case has a copy of its own, so it starts no `git` to make one. */
const repository = copiedRepository("project-config-clone-", (root) => {
  const clone = join(root, "agent-org");
  mkdirSync(clone);
  git(clone, ["init", "-q"]);
  git(clone, ["commit", "-q", "--allow-empty", "-m", "root"]);
  const worktree = join(root, "wt-agent-org-1433");
  git(clone, ["worktree", "add", "-q", "--detach", worktree]);
  return { root, clone, worktree };
});

/** A copy of {@link repository} beside a sibling checkout `a11y-witness` whose host declaration carries the `clones` that `declares` returns. */
function cloneWithWorktree(declares: ClonesDeclaration) {
  const { root, clone, worktree } = repository();
  const host = join(root, "a11y-witness", ".agent-org", "host.json");
  mkdirSync(dirname(host), { recursive: true });
  const checkout = dirname(dirname(host));
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "a11ign", projects: [{ id: "a11ign", checkout }], clones: declares(clone) }));
  return { root, clone, worktree, host };
}
/**
 * The standalone layout with the variable unset: a tool that is not installed, and nothing declared beside it.
 * @param cwd the directory the tool is run from
 * @param beside the directory whose siblings are searched for a host declaration, a fresh one by default
 */
const standaloneFrom = (cwd: string, beside = scratch()) => resolveHomeCheckout({ env: {}, toolDir: scratch(), beside, cwd });

function scratch(): string {
  return realpathSync(temporaryDirectory("project-config-clone-"));
}

for (const where of ["worktree", "clone"] as const) {
  test(`#1433 POSITIVE CONTROL: unset ATOMAUT_HOST from the ${where} of a clone the host declaration names REFUSES and names that declaration's path, with the value to set`, () => {
    const fixture = cloneWithWorktree((clone) => ({ "agent-org": clone }));
    const cwd = where === "worktree" ? fixture.worktree : fixture.clone;
    assert.throws(() => standaloneFrom(cwd), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusalError);
      assert.equal((error as ProjectDeclarationRefusalError).field, "ATOMAUT_HOST");
      assert.ok(error.message.includes(fixture.host), `the declaration's path is not named:\n${error.message}`);
      assert.ok(error.message.includes(`ATOMAUT_HOST=${fixture.host}`), `the value to set is not named:\n${error.message}`);
      return true;
    });
  });
}

test("#1433 CONTROL: a declaration whose clones name another checkout is not named, and the refusal still names the path it guessed", () => {
  const fixture = cloneWithWorktree((clone) => ({ "agent-org": join(dirname(clone), "elsewhere") }));
  const beside = scratch();
  assert.throws(() => standaloneFrom(fixture.worktree, beside), (error: unknown) => {
    assert.ok(error instanceof ProjectDeclarationRefusalError);
    assert.ok(!error.message.includes(fixture.host), `a declaration that names no clone of this one is named:\n${error.message}`);
    assert.ok(error.message.includes(beside), `the guessed path is not named:\n${error.message}`);
    return true;
  });
});

test("#1433 CONTROL: a sibling host file that cannot be parsed is skipped, and the declaration that names the clone is still found", () => {
  const fixture = cloneWithWorktree((clone) => ({ "agent-org": clone }));
  mkdirSync(join(fixture.root, "a-broken", ".agent-org"), { recursive: true });
  writeFileSync(join(fixture.root, "a-broken", ".agent-org", "host.json"), "{");
  assert.throws(() => standaloneFrom(fixture.worktree), (error: unknown) => {
    assert.ok(error instanceof ProjectDeclarationRefusalError);
    assert.ok(error.message.includes(fixture.host), `the declaration is not named past the broken file:\n${error.message}`);
    return true;
  });
});

test("#1433 CONTROL: a directory in no repository refuses without naming a declaration, and the refusal does not throw from the hint", () => {
  const directory = scratch();
  assert.throws(() => standaloneFrom(directory), (error: unknown) => {
    assert.ok(error instanceof ProjectDeclarationRefusalError);
    assert.ok(!error.message.includes("clones"), `a hint with no clone is named:\n${error.message}`);
    return true;
  });
});
