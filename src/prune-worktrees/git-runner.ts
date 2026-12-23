/**
 * The git runner the prune uses when a caller names none: one `execFileSync` with the sandboxed git environment, so every git read of a run goes through one spawn.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";

export const defaultRun: (cmd: string, args: string[], opts: { cwd: string; }) => string = (cmd, args, opts): string =>
  execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
