// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- starts only `git` and `rstest` on a fixture project this file writes; nothing reaches GitHub
/**
 * HEY-147: `pull-review-route.test.ts` seeded its pull request under one owner, so a run whose declared project had another waited for ever for a read the sweep never made. This runs that file as such a run does, under an owner
 * that is not the fixture's. The owner is fixed when the gate loads, so it takes a run of its own.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { layFixtureProject } from "../../test-host/test-host.ts";
import { PROJECT_TREE_ENV } from "../../test-host/test-host-project-tree.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RSTEST = join(ROOT, "node_modules", "@rstest", "core", "bin", "rstest.js");
/** Below the suite's limit for one test, so that a run that hangs is ended and said here. */
const RUN_LIMIT_MS = 240_000;

/** A checkout of the fixture project whose repositories are all `owner`'s. */
function projectOwnedBy(owner: string): string {
  const tree = temporaryDirectory("route-owner-");
  layFixtureProject(ROOT, tree);
  const declaration = join(tree, ".agent-org", "project.json");
  writeFileSync(declaration, readFileSync(declaration, "utf8").replaceAll("a11ign", () => owner));
  const committer = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  const git = spawnSync("git", [...committer.flatMap((setting) => ["-c", setting]), "commit", "-qam", `owned by ${owner}`], { cwd: tree, env: sandboxGitEnvironment(), encoding: "utf8" });
  assert.equal(git.status, 0, git.stderr);
  return tree;
}

test("HEY-147: the pull request route's tests end, and pass, in a run whose declared project has another owner", () => {
  const environment = { ...process.env, [PROJECT_TREE_ENV]: projectOwnedBy("acme") };
  const arguments_ = [RSTEST, "run", "--config", "scripts/rstest/rstest.config.ts", "src/ticket-mode/pull-routes/pull-review-route.test.ts"];
  const run = spawnSync(process.execPath, arguments_, { cwd: ROOT, env: environment, encoding: "utf8", timeout: RUN_LIMIT_MS });
  assert.equal(run.status, 0, `ended with ${run.signal ?? run.status}:\n${run.stdout.slice(-4000)}\n${run.stderr.slice(-4000)}`);
});
