// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories; nothing reaches GitHub
/**
 * A11-375: which names are branches is git's own behaviour, so it is asked of real git: `baseNameRefusal` reads git's rules without running git, and is held to `git check-ref-format` here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultGitAsync, reviewDiffAsync } from "./reviewer-start-async.ts";
import { REVIEW_GIT, baseNameRefusal } from "./reviewer-start-steps.ts";
import { reviewRef } from "./review-checkout.ts";

const PR = 7;

/** An origin whose pull request 7 adds `a.ts` to a `main` that `release+1` and `feat/@x` also name, and a clone of it. */
function world() {
  const root = temporaryDirectory("review-names-");
  const origin = join(root, "origin");
  const clone = join(root, "clone");
  const commit = (file: string) => {
    writeFileSync(join(origin, file), `${file}\n`);
    fixtureGit(origin, "add", "--", file);
    fixtureGit(origin, "commit", "--quiet", "-m", file);
  };
  fixtureGit(root, "init", "--quiet", "--initial-branch=main", origin);
  commit("base.ts");
  fixtureGit(root, "clone", "--quiet", origin, clone);
  for (const odd of ["release+1", "feat/@x"]) fixtureGit(origin, "branch", odd);
  fixtureGit(origin, "checkout", "--quiet", "--detach");
  commit("a.ts");
  fixtureGit(origin, "update-ref", `refs/pull/${PR}/head`, "HEAD");
  return { clone };
}

test("A11-375: every name git takes as a branch is fetched, release+1 and feat/@x among them, and the name check refuses exactly what git refuses", async () => {
  const { clone } = world();
  fixtureGit(clone, ...REVIEW_GIT.fetch(PR, reviewRef(PR)));
  const head = fixtureGit(clone, "rev-parse", reviewRef(PR)).trim();
  for (const odd of ["release+1", "feat/@x"]) {
    const reviewed = await reviewDiffAsync({ git: defaultGitAsync, pr: PR, session: `reviewer-${PR}`, base: odd, head, repoRoot: clone });
    assert.deepEqual("files" in reviewed ? reviewed.files : reviewed, ["a.ts"], odd);
  }
  for (const name of ["main", "a/b", "x+y", "v1.2", "feat/@x", "émoji", "-x", ".x", "x.", "x/", "x.lock", "a//b", "a/.b", "a..b", "a@{1}", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", String.raw`a\b`]) {
    const isGitTakes = spawnSync("git", ["check-ref-format", "--branch", name], { env: sandboxGitEnvironment() }).status === 0;
    assert.equal(baseNameRefusal(PR, name) === null, isGitTakes, name);
  }
});
