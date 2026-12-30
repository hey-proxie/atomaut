/**
 * The start-up check of the installed `gh` wrapper (A11-84): the child program that checks it, and the runner that starts that child, so the instance never stops silent.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { hasBareShape, hasTicketOnlyShape } from "../settings/ticket-only-shape.ts";
import type { GhWrapperCheckOptions, ProgramOutcome, ProgramOutcomeHandler } from "./start-up-check.types.ts";

/**
 * The child's program (A11-84): activate the code host plugin (the wrapper is its), load the host module and run the start-up check of the routing wrapper. A process boundary keeps the gate's closure out of this instance, as
 * `work-gate.ts` does for `host:check`, and a host the module cannot load on (no declaration of its project) is one line on stderr, never a stack: the instance starts anyway.
 */
const STARTUP_PROGRAM = `import(${JSON.stringify(new URL("../../plugins/activation/activate-host.ts", import.meta.url).href)})`
  + ".then((activation) => activation.activateCodeHost())"
  + `.then(() => import(${JSON.stringify(new URL("../../host-units/gh-wrapper-and-notes/wrapper-start-up.ts", import.meta.url).href)}))`
  + ".then((host) => host.startupGhWrapper())"
  + ".catch((cause) => { process.stderr.write(`ERROR gh wrapper: cannot be checked (${String(cause?.message ?? cause).split(\"\\n\")[0]})\\n`); });";

const runStartupProgram = (program: string): Promise<ProgramOutcome> => runNodeProgram(program, 120_000);

/**
 * Runs `program` as a module in a child of this Node, and answers how it ended. Not a synchronous spawn, so the board thread's loop is not held while the child works. Never rejects.
 *
 * @param program the module source the child runs
 * @param timeoutMs how long the child may run, in milliseconds
 */
export function runNodeProgram(program: string, timeoutMs: number): Promise<ProgramOutcome> {
  return new Promise((done) => {
    try {
      reportEnd(startChild(program, timeoutMs), done, timeoutMs);
    } catch (error) {
      done({ status: null, error: Error.isError(error) ? error : new Error(String(error)) });
    }
  });
}

function startChild(program: string, timeoutMs: number): ChildProcess {
  return spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "inherit", "inherit"], timeout: timeoutMs });
}

function reportEnd(child: ChildProcess, done: ProgramOutcomeHandler, timeoutMs: number): void {
  child.once("error", (error) => done({ status: null, error }));
  child.once("close", (status, signal) => done(signal === null ? { status } : { status: null, error: new Error(`the check was ended by ${signal} (it is given ${timeoutMs / 1000} s)`) }));
}

/**
 * THE `gh` WRAPPER AT START-UP (A11-84): the installed wrapper is checked before the pool is made, because every worker's `gh` and the reviewer's token mint depend on
 * it. The check logs a divergence LOUDLY and re-renders the wrapper through the one guarded writer, and a refused re-render is logged and the instance starts anyway.
 * A child that cannot be run at all is logged here, so the instance never runs silent.
 * A host file that declares no project (ticket-only or bare) is not checked and logs nothing: the child's reader requires a project, so it would report an error on a valid host (HEY-522).
 *
 * @param given the check's optional host file, writer of its report and runner of the start-up program
 * @param given.hostPath the host file the instance's settings come from
 * @param given.err where each line of the report is written
 * @param given.run runs the start-up program and answers how it ended
 */
export async function checkGhWrapperAtStart({ hostPath = hostFilePath(), err: writeLine = (line: string) => process.stderr.write(line), run = runStartupProgram }: GhWrapperCheckOptions = {}): Promise<void> {
  if (await isHostWithoutProject(hostPath)) return;
  const child = await run(STARTUP_PROGRAM);
  if (child.error === undefined && child.status === 0) return;
  const why = child.error?.message ?? `the check exited ${child.status}`;
  writeLine(`ERROR gh wrapper: cannot be checked (${why.split("\n", 1)[0]}), so the instance does not know its App identity is in place\n`);
}

/** Whether the host file at `hostPath` declares no project. A file that cannot be read or parsed is not known to, so the check runs and reports it. */
async function isHostWithoutProject(hostPath: string): Promise<boolean> {
  try {
    const host: unknown = JSON.parse(await readFile(hostPath, "utf8"));
    return hasTicketOnlyShape(host) || hasBareShape(host);
  } catch {
    return false;
  }
}
