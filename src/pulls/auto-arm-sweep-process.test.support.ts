/**
 * THE AUTO-ARM SWEEP AS A PROCESS: the real program, with a `gh` script first on PATH that answers from a table and records its calls. The rows' `sweep-drive.test.support.ts` answers the same table in the test's process.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What `gh` answers a call: what it prints, or the line it prints on stderr as it exits 1. */
export type GhReply = { out: string } | { fail: string };
/** The calls `gh` answers, first match wins: a pattern over the arguments joined by spaces, `*` standing for any text. A call no pattern matches prints nothing and exits 0. */
export type GhCases = readonly (readonly [pattern: string, reply: GhReply])[];

/** What a sweep said, how it ended, and the writes it made. */
export type Swept = { said: string; status: number | null; merged: boolean; commented: string[] };

/** What the `calls` a sweep made to `gh` come to, with what it `said` and its exit `status`. */
export const sweptFrom = (said: readonly string[], status: number | null, calls: string[]): Swept => ({
  said: said.join(""), status, merged: calls.some((call) => call.startsWith("pr merge")), commented: calls.filter((call) => call.startsWith("pr comment")),
});

const SWEEP = fileURLToPath(new URL("./auto-arm-sweep.ts", import.meta.url));
/** The sweep's own name for its wait override, written out so this file imports nothing of the tool before a test has set its host file. */
const WAIT_ENV = "ATOMAUT_SWEEP_WAIT_MS";

/**
 * The real sweep program over `repo`, with a `gh` script answering from `cases`.
 * @param repo the repository swept
 * @param cases the table
 * @param env variables added to this process's, such as the host file
 */
export function processSweep(repo: string, cases: GhCases, env: Record<string, string> = {}): Swept {
  const dir = mkdtempSync(join(tmpdir(), "arm-sweep-"));
  try {
    writeGh(dir, cases);
    return sweepProgram(dir, { ...env, GITHUB_REPOSITORY: repo });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeGh(dir: string, cases: GhCases): void {
  mkdirSync(join(dir, "bin"));
  const arms = cases.map((arm, index) => bashArm(dir, arm, index)).join("\n");
  writeFileSync(join(dir, "bin", "gh"), `#!/bin/bash\necho "$*" >> "${dir}/calls"\ncase "$*" in\n${arms}\nesac\n`);
  chmodSync(join(dir, "bin", "gh"), 0o755);
}

function bashArm(dir: string, [pattern, reply]: GhCases[number], index: number): string {
  if ("fail" in reply) return `  ${bashPattern(pattern)}) echo ${quoted(reply.fail)} >&2; exit 1 ;;`;
  writeFileSync(join(dir, `reply-${index}`), reply.out);
  return `  ${bashPattern(pattern)}) cat "${dir}/reply-${index}" ;;`;
}

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
const bashPattern = (pattern: string): string => pattern.split("*").map((part) => (part === "" ? "" : quoted(part))).join("*");

function sweepProgram(dir: string, env: Record<string, string>): Swept {
  const run = spawnSync(process.execPath, [SWEEP], { encoding: "utf8", env: { ...process.env, ...env, [WAIT_ENV]: "0", PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
  const calls = readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return sweptFrom([run.stdout, run.stderr], run.status, calls);
}
