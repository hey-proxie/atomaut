// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: batch several small grep/read/gh-jq checks into ONE call -- engineer.md's "batch related small checks into one command rather than several" habit, given a tool to reach for (#2690).
/**
 * This file imports only its own package's copies in `lib/`, never another package, because agent-org imports nothing outside itself.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { rows } from "./plugins/rows.ts";

export type GrepTask = { kind: "grep", pattern: string, paths: string[], flags?: string[] };
export type ReadTask = { kind: "read", path: string, offset?: number, limit?: number };
export type GhTask = { kind: "gh", args: string[] };
/**
 * A task is plain data naming one of the three checks an engineer already runs by hand, so this file never parses a second command language.
 */
export type Task = GrepTask | ReadTask | GhTask;
export type Result = { task: Task, ok: true, output: string } | { task: Task, ok: false, error: string };

/** `Read`'s own default in engineer.md: a whole read only under about 200 lines. */
export const DEFAULT_READ_LIMIT = 200;

/** `gh`'s own output is capped, the same ceiling `prune-tmp.ts`'s neighbours use for a `gh` read. */
const MAX_GH_OUTPUT_BYTES = 8 * 1024 * 1024;

const defaultRun: (cmd: string, args: string[], opts: import("node:child_process").ExecFileSyncOptions) => string = (cmd, args, opts): string => (execFileSync(cmd, args, opts) as string);

function main() {
  refuseUnknownFlags(["--tasks", "--repo"], { entry: import.meta.url, command: "pnpm run survey" });
  const cwd = flagValue(process.argv, "repo") ?? process.cwd();
  process.stdout.write(`${render(survey(tasksFromArgv(), { cwd }))}\n`);
}

/** The task list from `--tasks=<file>`, or piped on stdin when that flag is absent. @returns {Task[]} */
function tasksFromArgv(): Task[] {
  const file = flagValue(process.argv, "tasks");
  const text = file !== undefined ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error("survey: the task list must be a JSON array of { kind: \"grep\" | \"read\" | \"gh\", ... } "
      + "(--tasks=<file>, or piped on stdin when --tasks is absent)");
  }
  return (parsed as Task[]);
}

/**
 * The rendered batch: one heading and body per task, in the order given -- so a batch of five reads as
 * five answers, not one blob a reader has to re-split themselves.
 * @param results the results of the batch's tasks
 * @returns the rendered text
 */
export function render(results: Result[]): string {
  return results.map((r) => `### ${labelOf(r.task)}\n${r.ok ? (r.output || "(no output)") : `ERROR: ${r.error}`}`).join("\n\n");
}

/**
 * One task's own label, so a heading names what ran without reprinting the task JSON beside it.
 * @param task the task to label
 * @returns the label
 */
function labelOf(task: Task): string {
  if (task.kind === "grep") return `grep -e ${task.pattern} -- ${task.paths.join(" ")}`;
  if (task.kind === "read") return `read ${task.path}:${task.offset ?? 1}+${task.limit ?? DEFAULT_READ_LIMIT}`;
  return `gh ${task.args.join(" ")}`;
}

/**
 * Every task, run and returned TOGETHER -- one call answering what would otherwise be N. An unrecognised
 * kind is refused as its OWN task, never thrown: one bad entry in a batch must not discard the rest.
 * `run` starts `git`; a `gh` task goes to the code host's runner, which a test substitutes with the code host.
 * A batch runs N checks in one process, so the accumulated context is re-read once rather than N times; it makes no single check cheaper.
 * @param tasks the checks to run, in order
 * @param args the directory to run in, and the seams a test replaces
 * @param args.cwd the directory the checks run in
 * @param args.run starts `git`, or the default
 * @param args.readFile reads a file, or the default
 */
export function survey(tasks: Task[], { cwd, run = defaultRun, readFile = readFileSync }: { cwd: string; run?: typeof defaultRun; readFile?: typeof readFileSync; }): Result[] {
  return tasks.map((task) => {
    if (task.kind === "grep") return runGrep(task, { cwd, run });
    if (task.kind === "read") return runRead(task, { cwd, readFile });
    if (task.kind === "gh") return runGh(task, { cwd });
    return { task, ok: false, error: `unknown task kind ${JSON.stringify((task as any).kind)}` };
  });
}

/**
 * One `git grep -n` task. Exit 1 is git's OWN "no match" answer, not a failure -- reported `ok: true` with
 * empty output, the same shape a caller reading a grep's silence by hand would see.
 * @param task the grep task
 * @param args the directory to run in and the runner
 * @param args.cwd the directory git runs in
 * @param args.run starts `git`
 * @returns the task's result
 */
export function runGrep(task: GrepTask, { cwd, run }: { cwd: string; run: typeof defaultRun; }): Result {
  try {
    const output = run("git", ["grep", "-n", ...(task.flags ?? []), "-e", task.pattern, "--", ...task.paths],
      { cwd, env: sandboxGitEnv(), encoding: "utf8" });
    return { task, ok: true, output };
  } catch (cause) {
    if ((cause as { status?: number }).status === 1) return { task, ok: true, output: "" };
    return { task, ok: false, error: firstLine(cause) };
  }
}

/**
 * The first line of whatever a caught spawn or read failure says.
 * @param cause the caught failure
 * @returns the failure's first line
 */
function firstLine(cause: unknown): string {
  return String((cause as { message?: unknown })?.message ?? cause).split("\n")[0];
}

/**
 * One file range, matching engineer.md's "Read ranges, not files": 1-indexed `offset`, and never a whole
 * file by default.
 * @param task the read task
 * @param args the directory the file is in and the reader
 * @param args.cwd the directory the path is relative to
 * @param args.readFile reads the file
 * @returns the task's result
 */
export function runRead(task: ReadTask, { cwd, readFile }: { cwd: string; readFile: typeof readFileSync; }): Result {
  try {
    const text = readFile(join(cwd, task.path), "utf8") as string;
    return { task, ok: true, output: numberedRange(text, task) };
  } catch (cause) {
    return { task, ok: false, error: firstLine(cause) };
  }
}

function numberedRange(text: string, task: ReadTask): string {
  const lines = text.split("\n");
  const offset = task.offset ?? 1;
  const limit = task.limit ?? DEFAULT_READ_LIMIT;
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  return slice.map((line, i) => `${offset + i}\t${line}`).join("\n");
}

/**
 * One `gh` call, run exactly as given -- the caller supplies its own `--jq`, matching engineer.md's "No
 * raw `gh` JSON where a projection answers"; this neither adds one nor refuses its absence, because not
 * every `gh` call is a JSON projection. THE PROCESS IS THE CODE HOST'S: the arguments are the caller's and cannot be a named operation of what core asks, so this asks the code host for a runner
 * with the policy it has always run under (the directory the survey was aimed at, the cap on what `gh` may print) and applies no guard, because it has never refused an argument list.
 * @param task the gh task
 * @param args the directory the survey was aimed at
 * @param args.cwd the directory the survey was aimed at
 * @returns the task's result
 */
export function runGh(task: GhTask, { cwd }: { cwd: string; }): Result {
  try {
    const output = rows().runnerWith({ cwd, maxBuffer: MAX_GH_OUTPUT_BYTES })(task.args);
    return { task, ok: true, output };
  } catch (cause) {
    return { task, ok: false, error: firstLine(cause) };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
