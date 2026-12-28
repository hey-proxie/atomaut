/**
 * A new worktree gets its dependencies before the worker's first check (HEY-298). Without them `check:changed` stops at once with ERR_MODULE_NOT_FOUND.
 *
 * The store of the host normally holds the packages, so `--offline` goes first, and the install a worker would do by hand goes second. Both share {@link INSTALL_BUDGET_MS}, which ends
 * `ticket:worktree` inside the two minutes a worker's shell call gets by default. A failure is a line in the command's output and never its exit code: the worktree is there either way.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";

import { messageOf } from "../../lib/attempt.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import type { Finish, InstallSeams, OutputOf, Overrun, PnpmChild, PnpmResult, RunPnpm, RunWhere } from "./install.types.ts";

/** How long both installs may take together. */
export const INSTALL_BUDGET_MS = 90_000;

const INSTALL = ["install", "--frozen-lockfile"] as const;
/** pnpm 11 and later fail an install that leaves an unapproved build script unrun, with the packages in place. That dependency's script runs in neither case; this only takes the failure away. */
const UNBUILT_IS_NO_FAILURE = "--config.strict-dep-builds=false";
const UNBUILT = /Ignored build scripts|awaiting approval/;
const OUTPUT_LIMIT = 64 * 1024;
const ENDING_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Install the dependencies of the worktree at `worktree`, when its root has a `pnpm-lock.yaml`.
 * @param worktree the worktree's folder
 * @param seams how pnpm is run and how long it has, for a test
 * @param seams.run runs pnpm
 * @param seams.budgetMs what both installs may take together
 * @returns the line that says how it went, or null for a repository that is left alone
 */
export async function installDependencies(worktree: string, { run = runPnpm, budgetMs = INSTALL_BUDGET_MS }: InstallSeams = {}): Promise<string | null> {
  if (!existsSync(join(worktree, "pnpm-lock.yaml"))) return null;
  const deadline = Date.now() + budgetMs;
  const attempt = (commandArguments: string[]): Promise<PnpmResult> => attemptRun(run, commandArguments, { cwd: worktree, timeoutMs: Math.max(deadline - Date.now(), 1) });
  const offline = await attempt([...INSTALL, UNBUILT_IS_NO_FAILURE, "--offline"]);
  const last = offline.ok || Date.now() >= deadline ? offline : await attempt([...INSTALL, UNBUILT_IS_NO_FAILURE]);
  return last.ok ? installedLine(last.output) : `dependencies not installed: ${firstError(last.output)}. Run pnpm ${[...INSTALL, UNBUILT_IS_NO_FAILURE].join(" ")} there.`;
}

/**
 * One pnpm run, which a failure to start turns into a failed result rather than a throw.
 * @param run runs pnpm
 * @param commandArguments pnpm's arguments
 * @param where the folder it runs in, and the time it is given
 * @param where.cwd the folder it runs in
 * @param where.timeoutMs the time it is given
 */
async function attemptRun(run: RunPnpm, commandArguments: string[], where: RunWhere): Promise<PnpmResult> {
  try {
    return await run(commandArguments, where.cwd, where.timeoutMs);
  } catch (error) {
    return { ok: false, output: messageOf(error) };
  }
}

/** The line for an install that passed, which says when `output` shows that a build script was not run. PURE. */
function installedLine(output: string): string {
  return UNBUILT.test(output) ? "dependencies installed (pnpm ran no build script of a package that is not approved)" : "dependencies installed";
}

/** The first line of `output` that names an error, else its last line, without a closing full stop. PURE. */
function firstError(output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  const found = lines.find((line) => /ERR_|\bERR\b|\berror\b/i.test(line)) ?? lines.at(-1) ?? "pnpm printed nothing";
  return found.replace(/\.$/, "");
}

/**
 * pnpm as the workers resolve it, in a process group of its own, so that the time limit ends what pnpm started too: a child that outlived it would hold the pipes open.
 * @param commandArguments pnpm's arguments
 * @param cwd where it runs
 * @param timeoutMs when the group is killed
 * @returns how it ended
 */
export async function runPnpm(commandArguments: string[], cwd: string, timeoutMs: number): Promise<PnpmResult> {
  const invocation = pnpmCliInvocation(commandArguments);
  const child = spawn(invocation.command, invocation.args, { cwd, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"], detached: true });
  return endedWithThisProcess(child, resultOf(child, timeoutMs));
}

/** `result`, and until it is there, a signal that ends this process ends the run of `child` too: its group is its own, so the signal does not reach it, and nothing else would time it. */
function endedWithThisProcess(child: PnpmChild, result: Promise<PnpmResult>): Promise<PnpmResult> {
  const stop = (signal: NodeJS.Signals): void => {
    endRun(child);
    ignoreSignals();
    process.kill(process.pid, signal);
  };
  const ignoreSignals = (): void => {
    for (const signal of ENDING_SIGNALS) process.off(signal, stop);
  };
  for (const signal of ENDING_SIGNALS) process.on(signal, stop);
  return untilSettled(result, ignoreSignals);
}

/**
 * The outcome of `result`, after `done` has run whether it passed or failed.
 * @param result the outcome to wait for
 * @param done what runs once it has settled
 */
async function untilSettled(result: Promise<PnpmResult>, done: Finish): Promise<PnpmResult> {
  try {
    return await result;
  } finally {
    done();
  }
}

/** How `child` ends: by itself, or killed with its group after `timeoutMs`. */
async function resultOf(child: PnpmChild, timeoutMs: number): Promise<PnpmResult> {
  const { overrun, cancel } = overrunAfter(child, timeoutMs);
  try {
    return await Promise.race([endOf(child), overrun]);
  } finally {
    cancel();
  }
}

/**
 * A run that is ended, with its group, once `timeoutMs` has passed, and the way to stop that timer when the run ends by itself.
 * @param child the run's child process
 * @param timeoutMs when the group is killed
 */
function overrunAfter(child: PnpmChild, timeoutMs: number): Overrun {
  let timer: NodeJS.Timeout | undefined;
  const overrun = new Promise<PnpmResult>((resolve) => {
    timer = setTimeout(() => {
      endRun(child);
      resolve({ ok: false, output: `error: the install ran out of time after ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
  });
  return { overrun, cancel: () => clearTimeout(timer) };
}

/** How `child` ends by itself. */
function endOf(child: PnpmChild): Promise<PnpmResult> {
  const output = tailOf([child.stdout, child.stderr]);
  return new Promise((resolve) => {
    child.on("error", (error) => resolve({ ok: false, output: error.message }));
    child.on("close", (code) => resolve({ ok: code === 0, output: output() }));
  });
}

/** What the `streams` have printed so far, its last {@link OUTPUT_LIMIT} characters. */
function tailOf(streams: readonly Readable[]): OutputOf {
  let text = "";
  for (const stream of streams) stream.on("data", (chunk: Buffer) => { text = (text + chunk.toString()).slice(-OUTPUT_LIMIT); });
  return () => text;
}

/** Kill the process group `child` leads, and stop reading its pipes. */
function endRun(child: PnpmChild): void {
  if (child.pid !== undefined) killGroup(child.pid);
  child.stdout.destroy();
  child.stderr.destroy();
}

/** Kill the process group `pid` leads. One that has already ended is no error. */
function killGroup(pid: number): void {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
