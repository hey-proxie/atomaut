/** The run of `pnpm` in a checkout, and what a failed run exited with. */

import { execFileSync } from "node:child_process";

import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import type { ChildFailure } from "../update-primary.types.ts";

/** @param error @returns {string} the child's exit status, or `?` when it has none */
export function exitOf(error: unknown): string {
  const status = (error as ChildFailure).status;
  return String(status ?? "?");
}

/**
 * Runs `argv` in `root`, its first element naming the tool, which is always `pnpm`: it installs and it runs the scripts.
 * It spawns `pnpmCliInvocation`, never a bare `pnpm`: a bare spawn is unsafe on Windows, and `no-npm-spawn.test.ts` refuses one anywhere in the tree.
 * @param root the checkout to run in
 * @param argv the tool and its arguments
 */
export function runTool(root: string, argv: string[]) {
  const [tool, ...commandArguments] = argv;
  if (tool !== "pnpm") throw new Error(`update-primary runs pnpm and nothing else, not \`${tool}\``);
  const invocation = pnpmCliInvocation(commandArguments);
  execFileSync(invocation.command, invocation.args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
}
