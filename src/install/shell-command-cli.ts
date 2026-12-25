// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: command:check -- check that the `atomaut` your shell runs is the installed tool, and with `--fix` replace what is not (an alias, a function or a file on PATH) with the installed shim, keeping a backup of the file
import { closeSync, openSync, readSync, realpathSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { fixShellCommand } from "./shell-command/shell-command-fix.ts";
import type { FixDependencies } from "./shell-command/shell-command-fix.types.ts";
import { judgeShellCommand, readShellCommand, realShellDependencies, shellContext, isSyntaxOk } from "./shell-command/shell-command.ts";
import type { CommandCheck, ShellContext, ShellDependencies } from "./shell-command/shell-command.types.ts";
import { hostFilePath, readOrNull, type Env } from "./paths.ts";

const OK = 0;
const NOT_OK = 1;
const REFUSED = 2;
const MAX_PASSES = 3;
const ANSWERED_NO = /^\s*n/i;
const PROMPT = "Replace it with the installed command? A backup is kept. [Y/n] ";

/**
 * Checks this machine as the command line asks, prints the outcome, and answers the exit code.
 * `install.sh` and `onboard` run this at the end of every install, and the install does not report success while the person's `atomaut` would run another copy.
 * The fix is meant to be run as `node <tool>/current/src/bin.ts command:check --fix`, since the `atomaut` a person types may be the very thing that is wrong.
 */
async function checkFromCommandLine(): Promise<number> {
  const { values } = parseArgs({ args: process.argv.slice(2), strict: true, options: { fix: { type: "boolean" }, ask: { type: "boolean" } } });
  const home = homedir();
  const context = shellContext(process.env, home, readOrNull(hostFilePath(process.env, home, readOrNull)));
  const io: CheckIo = { shell: realShellDependencies(process.env, home, context.tool), context, fix: fixDepsFor(context, process.env, () => new Date()), confirm: confirmOnTerminal };
  const outcome = await checkCommand({ fix: values.fix === true, ask: values.ask === true }, io);
  console.log(outcomeLines(outcome).join("\n"));
  return outcome.after.ok ? OK : NOT_OK;
}

/**
 * What the fix needs of this machine: the context's folders, the clock, and the person's shell to accept an edited start-up file.
 * @param context this machine's folders, installed tool and org host
 * @param env the environment, whose `SHELL` names the person's shell
 * @param now the clock the fix uses
 */
export const fixDepsFor = (context: ShellContext, env: Env, now: () => Date): FixDependencies => ({
  home: context.home, binDir: context.binDir, tool: context.tool, now, orgHost: context.orgHost, accepts: (file) => isSyntaxOk(env.SHELL ?? "", file),
});

export type CheckIo = Readonly<{
  shell: ShellDependencies;
  context: ShellContext;
  fix: FixDependencies;
  /** Asks the person; true to go on, false to stop, null when there is nobody to ask. */
  confirm: () => boolean | null | Promise<boolean | null>;
}>;

/** What a run found and did. `before` is the row as the shell showed it, `after` the row once the fix was tried (the same row when nothing was fixed). */
export type CheckOutcome = Readonly<{
  before: CommandCheck;
  after: CommandCheck;
  /** One line for each change made. */
  fixed: string[];
  /** Why the fix stopped, or null. */
  refused: string | null;
  /** The person was asked and said no. */
  declined: boolean;
  /** `--ask` was given and there was nobody to ask, so the fix went ahead without asking. */
  unasked: boolean;
}>;

/** Asks on the terminal itself (not stdin, which `curl | bash` has taken). Null when there is no terminal. */
export function confirmOnTerminal(): boolean | null {
  const tty = openTerminal();
  return tty === null ? null : askOn(tty);
}

function openTerminal(): number | null {
  try {
    return openSync("/dev/tty", "r+");
  } catch {
    return null;
  }
}

/** Prompts on the open terminal `tty` and closes it; anything but an answer that starts with `n` is a yes. */
function askOn(tty: number): boolean {
  try {
    writeSync(tty, PROMPT);
    return !ANSWERED_NO.test(readAnswer(tty));
  } finally {
    closeSync(tty);
  }
}

function readAnswer(tty: number): string {
  const buffer = Buffer.alloc(64);
  return buffer.toString("utf8", 0, readSync(tty, buffer, 0, buffer.length, null));
}

const judged = (io: CheckIo): CommandCheck => judgeShellCommand(readShellCommand(io.shell), io.context);

/**
 * Reads what the shell runs; with `fix`, replaces what is not the installed tool (asking first with `ask`) and reads again. A row that is a warning passes.
 * @param options how the check runs
 * @param options.fix whether to replace what is not the installed tool
 * @param options.ask whether to ask the person before replacing it
 * @param io the shell to read, its context, the fix's dependencies and the way to ask
 */
export async function checkCommand({ fix, ask }: Readonly<{ fix: boolean; ask: boolean }>, io: CheckIo): Promise<CheckOutcome> {
  const before = judged(io);
  const none = { after: before, fixed: [], refused: null, declined: false, unasked: false };
  if (before.ok || !fix) return { before, ...none };
  const answer = ask ? await io.confirm() : true;
  if (answer === false) return { before, ...none, declined: true };
  return { before, ...fixUntilOk(io, before), declined: false, unasked: ask && answer === null };
}

/**
 * Fixes until the row is ok, a pass refuses, or the passes run out: an alias first, then the file on PATH it was hiding.
 * @param io the shell, its context and the fix's dependencies
 * @param first the row as the shell showed it before any fix
 */
function fixUntilOk(io: CheckIo, first: CommandCheck): FixProgress {
  let progress: FixProgress = { after: first, fixed: [], refused: null };
  for (let pass = 0; pass < MAX_PASSES && !progress.after.ok; pass += 1) {
    progress = fixPass(io, progress);
    if (progress.refused !== null) break;
  }
  return progress;
}

type FixProgress = Pick<CheckOutcome, "after" | "fixed" | "refused">;

/** One fix of what the shell runs now, added to `progress`; the row is read again through `io` unless the fix was refused. */
function fixPass(io: CheckIo, progress: FixProgress): FixProgress {
  const result = fixShellCommand(readShellCommand(io.shell), io.fix);
  const fixed = [...progress.fixed, ...result.done];
  return { after: result.refused === null ? judged(io) : progress.after, fixed, refused: result.refused };
}

/**
 * The lines the command prints for an outcome.
 * @param outcome what a run found and did
 * @param outcome.before the row as the shell showed it
 * @param outcome.after the row once the fix was tried
 * @param outcome.fixed one line for each change made
 * @param outcome.refused why the fix stopped, or null
 * @param outcome.declined whether the person was asked and said no
 * @param outcome.unasked whether there was nobody to ask
 */
export function outcomeLines({ before, after, fixed, refused, declined, unasked }: CheckOutcome): string[] {
  return [
    ...rowLines(before),
    ...(unasked ? ["  no terminal to ask on, so it is replaced without asking"] : []),
    ...fixed.map((line) => `  fixed: ${line}`),
    ...(declined ? ["  left as it is"] : []),
    ...(refused === null ? [] : [`  refused: ${refused}`]),
    ...(after === before ? [] : rowLines(after)),
  ];
}

/**
 * The row as lines a person (or `install.sh`) reads: a mark, the detail, and the fix under a failing one.
 * @param row the check's own line
 */
function rowLines(row: CommandCheck): string[] {
  const mark = row.ok ? (row.warning === true ? "!" : "✓") : "✗";
  return [`${mark} ${row.name}: ${row.detail}`, ...(row.ok && row.warning !== true ? [] : [`    fix: ${row.fix ?? ""}`])];
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    process.exitCode = await checkFromCommandLine();
  } catch (cause) {
    console.error(`command:check: ${(cause as Error).message}`);
    process.exitCode = REFUSED;
  }
}
