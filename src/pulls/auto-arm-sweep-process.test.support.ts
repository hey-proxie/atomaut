/**
 * THE AUTO-ARM SWEEP AS A PROCESS: the real program, with a `gh` script first on PATH that answers from a table and records its calls. The rows' `sweep-drive.test.support.ts` answers the same table in the test's process.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GhCases, Swept } from "./auto-arm-sweep-process.test.support.types.ts";

/** What the `calls` a sweep made to `gh` come to, with what it `said` and its exit `status`. */
export const sweptFrom = (said: readonly string[], status: number | null, calls: string[]): Swept => ({
  said: said.join(""), status, merged: calls.some((call) => call.startsWith("pr merge")), commented: calls.filter((call) => call.startsWith("pr comment")),
});

const SWEEP = fileURLToPath(new URL("./auto-arm-sweep.ts", import.meta.url));
/** The sweep's own name for its wait override, written out so this file imports nothing of the tool before a test has set its host file. */
const WAIT_ENV = "ATOMAUT_SWEEP_WAIT_MS";

/**
 * The real sweep program over `repo`, with a `gh` script answering from `cases`.
 * @param repository the repository swept
 * @param cases the table
 * @param environment variables added to this process's, such as the host file
 */
export function processSweep(repository: string, cases: GhCases, environment: Record<string, string> = {}): Swept {
  const directory = mkdtempSync(join(tmpdir(), "arm-sweep-"));
  try {
    writeGh(directory, cases);
    return sweepProgram(directory, { ...environment, GITHUB_REPOSITORY: repository });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeGh(directory: string, cases: GhCases): void {
  mkdirSync(join(directory, "bin"));
  const arms = cases.map((arm, index) => bashArm(directory, arm, index)).join("\n");
  writeFileSync(join(directory, "bin", "gh"), `#!/bin/bash\necho "$*" >> "${directory}/calls"\ncase "$*" in\n${arms}\nesac\n`);
  chmodSync(join(directory, "bin", "gh"), 0o755);
}

function bashArm(directory: string, [pattern, reply]: GhCases[number], index: number): string {
  if ("fail" in reply) return `  ${bashPattern(pattern)}) echo ${quoted(reply.fail)} >&2; exit 1 ;;`;
  writeFileSync(join(directory, `reply-${index}`), reply.out);
  return `  ${bashPattern(pattern)}) cat "${directory}/reply-${index}" ;;`;
}

const quoted = (text: string): string => `'${text.replaceAll("'", String.raw`'\''`)}'`;
const bashPattern = (pattern: string): string => pattern.split("*").map((part) => (part === "" ? "" : quoted(part))).join("*");

function sweepProgram(directory: string, environment: Record<string, string>): Swept {
  const run = spawnSync(process.execPath, [SWEEP], { encoding: "utf8", env: { ...process.env, ...environment, [WAIT_ENV]: "0", PATH: `${join(directory, "bin")}:${process.env.PATH}` } });
  const calls = readFileSync(join(directory, "calls"), "utf8").split("\n").filter(Boolean);
  return sweptFrom([run.stdout, run.stderr], run.status, calls);
}
