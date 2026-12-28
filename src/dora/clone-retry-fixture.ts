/**
 * Test support for the DORA fixtures' own helpers: a clone that is made again when its directory was removed under git, and a child that leaves a temporary directory to be removed.
 */
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { CloneFailure, CloneMaker, RetryAttempt } from "./clone-retry-fixture.types.ts";

/** `git clone --no-tags` of `from` into `to`. */
export const cloneNoTags = (from: string, to: string): void => void execFileSync("git", ["clone", "-q", "--no-tags", from, to], { cwd: dirname(to), env: sandboxGitEnvironment(), stdio: ["ignore", "ignore", "pipe"] });

/**
 * The directory can be removed while git writes it, so a clone that fails only that way is made again once; any other failure, or a second one, is thrown as it is.
 * @param from the full clone the history is copied from
 * @param to the directory the clone is made in
 * @param clone makes the clone; the default runs `git clone --no-tags`
 */
export function cloneWithoutTags(from: string, to: string, clone: CloneMaker = cloneNoTags): void {
  for (let attempt = 1; ; attempt += 1) {
    rmSync(to, { recursive: true, force: true });
    try { clone(from, to); return; } catch (error) {
      rethrowUnlessRetryable(attempt, error);
    }
  }
}

/**
 * Rethrows `error` unless `attempt` is still under the retry budget and the clone directory was removed under git -- the only retry `isRetryAfterRemovedClone` allows.
 * @param attempt the clone's attempt number, counted from 1
 * @param error what the clone threw
 */
function rethrowUnlessRetryable(attempt: number, error: unknown): void {
  if (!isRetryAfterRemovedClone({ attempt, error })) throw error;
}

function isRetryAfterRemovedClone({ attempt, error }: RetryAttempt): boolean {
  const isRemovedUnderIt = /failed to copy file to .*: No such file or directory/.test(String((error as CloneFailure).stderr ?? error));
  return attempt < 2 && isRemovedUnderIt;
}

const FIXTURE = fileURLToPath(new URL("../lib/temporary-fixture.ts", import.meta.url));

/**
 * A child that makes a `temporaryDirectoryForFile` directory with a file in it and exits through `process.exit`, so the helper's `after` never gets to run. Returns the directory it made.
 * @param scratch where the script and the child's temporary folder are
 * @param name the child script's name, without its extension
 * @param exitFallback `kept` to keep the helper's exit fallback, `removed` to take it away
 */
export function childMakingADirectory(scratch: string, name: string, exitFallback: "kept" | "removed"): string {
  const script = join(scratch, `${name}.ts`);
  writeFileSync(script, childScript(exitFallback));
  return execFileSync("node", [script], { env: { ...sandboxGitEnvironment(), PATH: process.env.PATH, TMPDIR: scratch }, encoding: "utf8" }).trim();
}

const childScript = (exitFallback: "kept" | "removed"): string => `import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from ${JSON.stringify(FIXTURE)};
const dir = temporaryDirectoryForFile("fixture-exit-");
writeFileSync(join(dir, "kept"), "1");
console.log(dir);
${exitFallback === "kept" ? "" : "process.removeAllListeners('exit');"}
process.exit(0);
`;
