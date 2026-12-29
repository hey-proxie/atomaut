/** The worker's headless run: its folder made ready, what it spent, and why it failed when it did. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ErroredRun, Worked, WorkerRun } from "../readings/run-eval.types.ts";
import { BRIEF_FILE } from "../ticket-mode/worker-files/worker-files.ts";
import { firstLine } from "./command-line.ts";
import { offlineEnvironment, writeStandIns } from "./sandbox.ts";
import { nameOf } from "./ticket-place.ts";
import { evalBrief, evalSettings, resultOf, tokensOfResult, workerArguments } from "./worker.ts";

/** Where a failed worker's output is kept, beside its stand-ins' record, so why it failed (a spent allowance, say) can be read after the run. */
export const WORKER_FAILED_FILE = "worker-failed.txt";

/**
 * The worker's run, `claude` headless and offline in its prepared folder. Returns its tokens and wall time, and a note when it failed: a failed run is still scored.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 */
export async function runWorker(work: WorkerRun): Promise<Worked> {
  const { entry, deps, options, place } = work;
  const started = deps.now();
  try {
    const stdout = await deps.work({ cwd: place.folder, args: workerArguments({ name: `eval-${entry.ticket}`, model: options.model, effort: options.effort, ticketDir: place.ticketDir }), env: offlineEnvironment(deps.env, place) });
    return workerFinished(work, stdout, started);
  } catch (error) {
    return workerFailed(work, error, started);
  }
}

/**
 * A worker that printed its result: the result is kept in the record, and its tokens and wall time are the run's.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 * @param stdout what the worker printed
 * @param started when the run began, in epoch milliseconds
 */
function workerFinished(work: WorkerRun, stdout: string, started: number): Worked {
  writeFileSync(join(work.place.record, "worker-result.json"), stdout);
  return { tokens: tokensOfResult(stdout), wallMs: work.deps.now() - started };
}

/**
 * A worker that exits non-zero may still have printed its result: its tokens were spent, and the token cap must count them. One killed for its time printed none, and is unknown.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 * @param error what the run threw
 * @param started when the run began, in epoch milliseconds
 */
function workerFailed(work: WorkerRun, error: unknown, started: number): Worked {
  const { place, deps } = work;
  const { stdout: printed, stderr } = error as ErroredRun;
  const why = failureOf(printed, stderr);
  mkdirSync(place.record, { recursive: true });
  writeFileSync(join(place.record, WORKER_FAILED_FILE), `${typeof printed === "string" ? printed : ""}\n--- stderr ---\n${typeof stderr === "string" ? stderr : ""}`);
  return { tokens: typeof printed === "string" ? tokensOfResult(printed) : null, wallMs: deps.now() - started, note: `worker failed: ${firstLine(error)}${why === null ? "" : ` -- ${why}`}` };
}

/**
 * Why a worker failed, in one line, from what it printed: its result's error text (`claude -p` prints a usage limit that way), else the first line of its stderr; null when it said
 * neither. PURE.
 * @param stdout what the worker printed
 * @param stderr what the worker wrote to its error stream
 */
export function failureOf(stdout: unknown, stderr: unknown): string | null {
  const result = typeof stdout === "string" ? resultOf(stdout) : null;
  if (result?.is_error === true && typeof result.result === "string" && result.result.trim() !== "") return result.result.trim().split("\n", 1)[0];
  const said = typeof stderr === "string" ? stderr.split("\n").find((line) => line.trim() !== "") : undefined;
  return said === undefined ? null : said.trim();
}

/**
 * The worker's folder made ready: the ticket, its parent and their attachments read, its brief and settings written, and the stand-ins put in place.
 * @param work the ticket, what the eval reads and runs, the run's options and the ticket's folder
 */
export async function prepareWorker(work: WorkerRun): Promise<void> {
  const { entry, deps, options, place } = work;
  const { ticket, attachments, parent } = await deps.readTicket(entry.ticket, place.ticketDir);
  writeFileSync(join(place.dir, "ticket.md"), `# ${ticket.key}: ${ticket.title}\n\n${ticket.description}\n`);
  writeFileSync(join(place.ticketDir, BRIEF_FILE), evalBrief({ ticket, attachments, parent, place, host: deps.host, repo: nameOf(entry.repo), now: deps.now() }));
  mkdirSync(join(place.folder, ".claude"), { recursive: true });
  writeFileSync(join(place.folder, ".claude", "settings.local.json"), `${JSON.stringify(evalSettings({ model: options.model, place, host: deps.host }), null, 2)}\n`);
  writeStandIns(place.standIns, { record: place.record, clones: place.clones, folder: place.folder, branch: ticket.branch,
    reviewer: [...deps.reviewer, "--ticket-dir", place.ticketDir, "--record", place.record] });
}
