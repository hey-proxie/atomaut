/**
 * The real programs, files and clock the launchd check runs over. `src/packaging/launchd-macos/launchd-macos-check.test.ts` hands it fakes in their place.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname } from "node:path";

import type { CheckDependencies, RunResult } from "./check-dependencies.types.ts";

const LAUNCHCTL_UNAVAILABLE = 127;
/** `launchctl print gui/<uid>` can run long; the default 1 MiB buffer would read as "no gui domain". */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * What the check runs over on a runner.
 * @param root this checkout
 * @param tempDir a scratch folder of this run's own
 */
export function realDependencies(root: string, tempDir: string): CheckDependencies {
  return {
    run: runForReal, node: process.execPath, uid: userInfo().uid, user: userInfo().username, home: homedir(), root, tempDir,
    copyTree: copyTreeForReal, readFile: readFileForReal, writeFile: writeFileForReal, say: (line) => console.log(line), pause: pauseForReal,
  };
}

function runForReal(file: string, arguments_: readonly string[], environment: Readonly<Record<string, string>> = {}): RunResult {
  const result = spawnSync(file, [...arguments_], { encoding: "utf8", maxBuffer: MAX_OUTPUT_BYTES, env: { ...process.env, ...environment } });
  if (result.error !== undefined) return { status: LAUNCHCTL_UNAVAILABLE, stdout: "", stderr: result.error.message };
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

function pauseForReal(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeFileForReal(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function readFileForReal(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The checkout, less its history and installed packages: the start of the instance service reads neither.
 * @param from The checkout to copy.
 * @param to The folder the copy is made in.
 */
function copyTreeForReal(from: string, to: string): void {
  cpSync(from, to, { recursive: true, filter: (source) => ![".git", "node_modules"].includes(basename(source)) });
}
