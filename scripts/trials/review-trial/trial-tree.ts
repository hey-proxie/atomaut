/** HEY-678: what both review trials do to a case's tree, and how they count a session. */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../../src/lib/git-environment.ts";
import { unitsOf } from "../../../src/ticket-mode/skill-cost/units.ts";
import type { Fault, Git, SessionAnswer } from "./run-trial.types.ts";

const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Runs git in `folder`. */
export const gitIn = (folder: string): Git => (...commandArguments: string[]): string =>
  execFileSync("git", ["-c", "user.name=trial", "-c", "user.email=trial@example.com", "-c", "core.hooksPath=/dev/null", ...commandArguments], { cwd: folder, encoding: "utf8", env: sandboxGitEnvironment() });

/** The units of a session, its helpers included, from its `modelUsage`. */
export const unitsIn = ({ modelUsage }: SessionAnswer): number => Math.round(Object.values(modelUsage).reduce((sum, used) => sum + unitsOf({
  input: used.inputTokens, cacheWrite5m: 0, cacheWrite1h: used.cacheCreationInputTokens, cacheRead: used.cacheReadInputTokens, output: used.outputTokens,
}), 0));

/** Makes the repository of `git` hold `commit` of this one on `main`, and no remote. */
export function checkOutBase(git: Git, commit: string): void {
  git("init", "--quiet", "--initial-branch=main");
  git("fetch", "--quiet", "--depth=1", `file://${REPOSITORY}`, commit);
  git("reset", "--quiet", "--hard", "FETCH_HEAD");
  git("update-ref", "refs/remotes/origin/main", "main");
}

/** Puts `fault` into its file under `tree`. */
export function replaceOnce(tree: string, fault: Pick<Fault, "ticket" | "path" | "old" | "new">): void {
  const path = join(tree, fault.path);
  const text = readFileSync(path, "utf8");
  if (text.split(fault.old).length !== 2) throw new Error(`${fault.ticket}: the fault's text is not found exactly once in ${fault.path}`);
  writeFileSync(path, text.replace(fault.old, () => fault.new));
}
