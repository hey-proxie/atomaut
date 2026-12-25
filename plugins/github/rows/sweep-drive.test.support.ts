/**
 * THE AUTO-ARM SWEEP OVER A STAND-IN `gh`, IN THIS PROCESS: the real GitHub plugin, with `deps.exec` answering from a table, and `runSweep` called. No program is started.
 * `src/pulls/auto-arm-sweep-process.test.support.ts` runs the same table as a process, so both ways of driving the sweep answer alike.
 */
import { sweptFrom } from "../../../src/pulls/auto-arm-sweep-process.test.support.ts";
import type { GhCases, GhReply, Swept } from "../../../src/pulls/auto-arm-sweep-process.test.support.types.ts";

export const printed = (text: string): GhReply => ({ out: `${text}\n` });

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
