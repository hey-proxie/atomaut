/**
 * One stop run against its ticket folder: the outcome is read, judged, and what the judgment leaves behind (the refusal count, the waiting mark) is written.
 */
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STOP_ACTIVE_FILE, WAITING_FILE } from "../worker-files/worker-files.ts";
import { ALLOW, refuse } from "./refusal.ts";
import type { HookResult } from "./refusal.types.ts";
import { allowedStopVerdict, currentOutcome, isInteractiveWriter, questionAsked, stopJudgment } from "./stop-judgment.ts";
import { MAX_STOP_REFUSALS } from "./stop-types.ts";
import type { OutcomeRead, StopIo, StopRun } from "./stop-types.types.ts";
import type { RefusedStop } from "./stop-run.types.ts";

export function markStopActive(ticketDirectory: string, io: StopIo): StopIo {
  io.write(join(ticketDirectory, STOP_ACTIVE_FILE), String(Date.now()));
  return io;
}

export function stopOutcome(run: StopRun): HookResult {
  const { ticketDir: ticketDirectory, outcome, counter, io } = run;
  const found = currentOutcome(ticketDirectory, run.readOutcome(outcome), io);
  if (found === null && isInteractiveWriter(ticketDirectory, io)) return waitForPerson(run);
  const judged = stopJudgment({ ticketDir: ticketDirectory, outcome, found, io, lastMessage: run.lastMessage, transcriptPath: run.transcriptPath, read: io.read });
  if ("verdict" in judged) return allowedStopVerdict({ ticketDir: ticketDirectory, counter, found, io, verdict: judged.verdict });
  return refusedStop(run, judged);
}

function waitForPerson(run: StopRun): HookResult {
  const { ticketDir: ticketDirectory, io } = run;
  io.write(run.counter, "0");
  io.write(join(ticketDirectory, WAITING_FILE), `${JSON.stringify({ question: questionAsked(run.lastMessage, run.transcriptPath, io.read), at: Date.now() })}\n`);
  return ALLOW;
}

function refusedStop(run: StopRun, judged: RefusedStop): HookResult {
  const { counter, io } = run;
  // eslint-disable-next-line unicorn/prefer-number-coercion -- parseInt reads the counter's leading digits, which Number would read as 0 once any text follows them
  const refused = io.exists(counter) ? Number.parseInt(io.read(counter), 10) || 0 : 0;
  if (refused >= MAX_STOP_REFUSALS) return { code: 0, say: [`ticket-mode: ${refused} stops in a row ${judged.stuck}.`] };
  io.write(counter, String(refused + 1));
  return refuse(judged.ask);
}

/**
 * Reads the outcome file once. The file is opened and both its text and its mtime come from that open descriptor, so a file the board moves aside after
 * the open is still read. Null only when there is no file at `path`: any other failure is thrown, and the stop is allowed out loud (A11-152).
 */
export function readOutcomeFile(path: string): OutcomeRead | null {
  const fd = openOutcome(path);
  return fd === null ? null : readOpened(fd);
}

function openOutcome(path: string): number | null {
  try {
    return openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function readOpened(fd: number): OutcomeRead {
  try {
    const text = readFileSync(fd, "utf8");
    return { text, mtime: fstatSync(fd).mtimeMs };
  } finally {
    closeSync(fd);
  }
}

