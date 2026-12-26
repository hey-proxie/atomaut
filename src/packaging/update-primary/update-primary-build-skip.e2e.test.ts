// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every command is `git`, in a throwaway checkout this test makes and removes
/** #3566: what real `git status` says of the build stamp. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { updatePrimary } from "../../update-primary-program.ts";
import { buildablePrimary } from "./update-primary-fixture.ts";
import type { DistributionOptions, PrimaryBody } from "./update-primary-build-skip.types.ts";

const SHA = "abc123";
const STAMP = join(".git", "primary-build-stamp.json");

/**
 * Runs `body` with a primary checkout made by `primaryWithDistribution`, and removes it.
 * @param body the steps of the test, given the checkout's root
 * @param given the options `primaryWithDistribution` is made with
 * @param given.dist whether the built package's output is written, true by default
 */
function inPrimaryWithDistribution(body: PrimaryBody, given: DistributionOptions = {}) {
  const root = primaryWithDistribution(given);
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * A primary checkout holding one built package (`packages/cli/dist`), unless `dist: false`.
 * @param given the options
 * @param given.dist whether the built package's output is written, true by default
 */
function primaryWithDistribution({ dist: hasDistribution = true }: DistributionOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), "a11y-primary-skip-"));
  buildablePrimary(root);
  if (hasDistribution) {
    mkdirSync(join(root, "packages", "cli", "dist"), { recursive: true });
    writeFileSync(join(root, "packages", "cli", "dist", "index.js"), "x");
  }
  return root;
}

/**
 * One tick of `primary:update` at `root`, returning how many builds it ran and how many it was asked for.
 * @param root the primary checkout to tick
 * @param given the options
 * @param given.before the sha HEAD was at before the move
 * @param given.failBuild whether the build throws
 */
function tick(root: string, { before = SHA, failBuild = false } = {}) {
  let builds = 0;
  const attempt = () => {
    updatePrimary(root, { run: gitAnswering(before), runAt: () => { builds += 1; if (failBuild) throw new Error("boom"); }, changed: () => [] });
  };
  if (failBuild) assert.throws(attempt, /primary moved, but `pnpm run build` failed/);
  else attempt();
  return builds;
}

/** A `run` that answers `before` to the first `rev-parse HEAD` (the checkout before the move) and `SHA` to everything else. */
function gitAnswering(before: string) {
  let heads = 0;
  return (arguments_: string[]) => (arguments_[0] === "rev-parse" && arguments_[1] === "HEAD" && heads++ === 0 ? `${before}\n` : `${SHA}\n`);
}

test("#3566 the stamp lives inside .git: it is not a tracked file and `git status` cannot report it", () => {
  inPrimaryWithDistribution((root) => {
    execFileSync("git", ["init", "-q"], { cwd: root, env: sandboxGitEnvironment() });
    tick(root);
    assert.ok(existsSync(join(root, STAMP)));
    assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" })
      .split("\n").filter((line) => line.includes("primary-build-stamp")).length, 0);
  });
});
