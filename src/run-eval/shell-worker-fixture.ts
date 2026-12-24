/**
 * Test support for the eval end to end: a source repository with a base and a merged answer, and the worker, a shell script standing for `claude`, run in the folder and environment the eval gives it.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../lib/git-fixture.ts";

/**
 * Runs `script` with `sh`, and throws with what it wrote to its error stream when it fails.
 * @param script the shell script the worker is
 * @param place the folder it runs in and its environment
 * @param place.cwd the folder
 * @param place.env the environment
 */
export function runShellWorker(script: string, { cwd, env }: { cwd: string; env: Record<string, string> }): void {
  const ran = spawnSync("sh", ["-c", script], { cwd, env, encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`the fake worker failed: ${ran.stderr}`);
}

/**
 * A source repository at `source` whose commits name `name`, so no two share a sha: the base, the merged answer, and the diff between them.
 * @param source where the repository is made
 * @param name what its commit messages name
 */
export function buildSource(source: string, name: string): { baseSha: string; merged: string } {
  fixtureGit(join(source, ".."), "init", "--quiet", "--initial-branch=main", source);
  const baseSha = commitAll(source, "one\n", `${name}: base`);
  const answer = commitAll(source, "one\ntwo\n", `${name}: answer`);
  return { baseSha, merged: fixtureGit(source, "diff", baseSha, answer) };
}

function commitAll(repo: string, text: string, message: string): string {
  writeFileSync(join(repo, "a.ts"), text);
  fixtureGit(repo, "add", "--all");
  fixtureGit(repo, "commit", "--quiet", "-m", message);
  return fixtureGit(repo, "rev-parse", "HEAD").trim();
}
