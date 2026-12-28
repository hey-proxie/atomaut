/**
 * Test support for the eval end to end: a source repository with a base and a merged answer, and the worker, a shell script standing for `claude`, run in the folder and environment the eval gives it.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import type { BuiltSource, ShellWorkerOptions } from "./shell-worker-fixture.types.ts";

/**
 * Runs `script` with `sh`, and throws with what it wrote to its error stream when it fails.
 * @param script the shell script the worker is
 * @param options the folder it runs in and its environment
 * @param options.cwd the folder
 * @param options.env the environment
 */
export function runShellWorker(script: string, { cwd, env: environment }: ShellWorkerOptions): void {
  const ran = spawnSync("sh", ["-c", script], { cwd, env: environment, encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`the fake worker failed: ${ran.stderr}`);
}

/**
 * A source repository at `source` whose commits name `name`, so no two share a sha: the base, the merged answer, and the diff between them.
 * @param source where the repository is made
 * @param name what its commit messages name
 */
export function buildSource(source: string, name: string): BuiltSource {
  fixtureGit(join(source, ".."), "init", "--quiet", "--initial-branch=main", source);
  const baseSha = commitAll(source, "one\n", `${name}: base`);
  const answer = commitAll(source, "one\ntwo\n", `${name}: answer`);
  return { baseSha, merged: fixtureGit(source, "diff", baseSha, answer) };
}

function commitAll(repository: string, text: string, message: string): string {
  writeFileSync(join(repository, "a.ts"), text);
  fixtureGit(repository, "add", "--all");
  fixtureGit(repository, "commit", "--quiet", "-m", message);
  return fixtureGit(repository, "rev-parse", "HEAD").trim();
}
