/**
 * THE AUTO-ARM SWEEP OVER A STAND-IN `gh`, in this process or as a process. One table says what `gh` answers, so both ways of driving it answer alike.
 *
 * IN PROCESS: the real GitHub plugin, with `deps.exec` answering from the table, and `runSweep` called. No program is started.
 * AS A PROCESS: the real sweep program, with a `gh` script first on PATH that answers from the same table and records its calls.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What `gh` answers a call: what it prints, or the line it prints on stderr as it exits 1. */
export type GhReply = { out: string } | { fail: string };
/** The calls `gh` answers, first match wins: a pattern over the arguments joined by spaces, `*` standing for any text. A call no pattern matches prints nothing and exits 0. */
export type GhCases = readonly (readonly [pattern: string, reply: GhReply])[];

export const printed = (text: string): GhReply => ({ out: `${text}\n` });

/** What a sweep said, how it ended, and the writes it made. */
export type Swept = { said: string; status: number | null; merged: boolean; commented: string[] };

const sweptFrom = (said: readonly string[], status: number | null, calls: string[]): Swept => ({
  said: said.join(""), status, merged: calls.some((call) => call.startsWith("pr merge")), commented: calls.filter((call) => call.startsWith("pr comment")),
});

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const matches = (pattern: string, asked: string): boolean => new RegExp(`^${pattern.split("*").map(literal).join(".*")}$`, "s").test(asked);

/**
 * The sweep, loaded once. Call it AFTER `ATOMAUT_HOST` is set where the test sets it: the tool resolves its project at import.
 * The returned function sweeps `repo` in this process, with `gh` answering from `cases`.
 */
export async function inProcessSweep() {
  const loaded = await loadTool();
  return (repo: string, cases: GhCases): Swept => sweepHere(loaded, { repo, cases });
}

async function loadTool() {
  const slot = await import("../../../src/plugins/code-host-slot.ts");
  const { createCodeHost } = await import("../code-host/code-host.ts");
  const { runSweep, SWEEP_WAIT_ENV } = await import("../../../src/pulls/auto-arm-sweep.ts");
  return { slot, createCodeHost, runSweep, waitEnv: SWEEP_WAIT_ENV };
}

type Tool = Awaited<ReturnType<typeof loadTool>>;
type Heard = { said: string[]; calls: string[] };

function sweepHere(tool: Tool, { repo, cases }: { repo: string; cases: GhCases }): Swept {
  const record: Heard = { said: [], calls: [] };
  tool.slot.substituteHost(standInHost(tool, { cases, record }));
  return sweepThenForget(tool, { repo, record });
}

function sweepThenForget(tool: Tool, { repo, record }: { repo: string; record: Heard }): Swept {
  try {
    return sweptFrom(record.said, sweepHeard(tool, { repo, said: record.said }), record.calls);
  } finally {
    tool.slot.substituteHost(null);
  }
}

/**
 * The real GitHub plugin, whose `gh` is the table and whose lines are recorded.
 * @param tool the loaded modules
 * @param tool.slot gives the deps a plugin is built with
 * @param tool.createCodeHost makes the plugin
 * @param given what stands in for `gh`
 * @param given.cases the table
 * @param given.record where each call and each line is put
 */
function standInHost({ slot, createCodeHost }: Tool, { cases, record }: { cases: GhCases; record: Heard }) {
  const exec = (_program: string, args: readonly string[]) => {
    record.calls.push(args.join(" "));
    return answer(cases, args.join(" "));
  };
  const light = slot.lightPluginDeps({ env: process.env, stateDir: "", pick: "assigned" });
  return createCodeHost({ ...light, exec, log: (line) => void record.said.push(`${line}\n`), reviewing: {} as never, messaging: slot.NO_MESSAGING_HELPERS, publishing: slot.NO_PUBLISHING_HELPERS });
}

/**
 * What `deps.exec` answers for the call `asked`.
 * @param cases the table
 * @param asked the arguments, joined by spaces
 */
function answer(cases: GhCases, asked: string): { status: number; stdout: string; stderr: string } {
  const reply = cases.find(([pattern]) => matches(pattern, asked))?.[1] ?? { out: "" };
  return "fail" in reply ? { status: 1, stdout: "", stderr: `${reply.fail}\n` } : { status: 0, stdout: reply.out, stderr: "" };
}

/**
 * One sweep with `GITHUB_REPOSITORY` and the zero wait set, and what it writes to `console` recorded; all of it is put back.
 * @param tool the loaded modules
 * @param given what is swept
 * @param given.repo the repository
 * @param given.said where each line is put
 */
function sweepHeard(tool: Tool, { repo, said }: { repo: string; said: string[] }): number {
  const restore = setUp(tool, { repo, said });
  return runThenRestore(tool.runSweep, restore);
}

function setUp({ waitEnv }: Tool, { repo, said }: { repo: string; said: string[] }): () => void {
  const { log, error } = console;
  const before = { GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY, [waitEnv]: process.env[waitEnv] };
  console.log = console.error = (...line: unknown[]) => void said.push(`${line.join(" ")}\n`);
  Object.assign(process.env, { GITHUB_REPOSITORY: repo, [waitEnv]: "0" });
  return () => {
    Object.assign(console, { log, error });
    putBack(before);
  };
}

function runThenRestore(runSweep: Tool["runSweep"], restore: () => void): number {
  try {
    return runSweep([]);
  } finally {
    restore();
  }
}

function putBack(before: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

const SWEEP = fileURLToPath(new URL("../../../src/pulls/auto-arm-sweep.ts", import.meta.url));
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
