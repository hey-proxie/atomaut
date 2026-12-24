/**
 * One stop run against its ticket folder: the outcome is read, judged, and what the judgment leaves behind (the refusal count, the waiting mark) is written.
 */
import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STOP_ACTIVE_FILE, WAITING_FILE } from "../worker-files/worker-files.ts";
import { ALLOW, refuse, type HookResult } from "./refusal.ts";
import { allowedStopVerdict, currentOutcome, interactiveWriter, questionAsked, stopJudgment } from "./stop-judgment.ts";
import { MAX_STOP_REFUSALS, type OutcomeRead, type StopIo, type StopRun } from "./stop-types.ts";

export function markStopActive(ticketDir: string, io: StopIo): StopIo {
  io.write(join(ticketDir, STOP_ACTIVE_FILE), String(Date.now()));
  return io;
}

export function stopOutcome(run: StopRun): HookResult {
  const { ticketDir, outcome, counter, io } = run;
  const found = currentOutcome(ticketDir, run.readOutcome(outcome), io);
  if (found === null && interactiveWriter(ticketDir, io)) return waitForPerson(run);
  const judged = stopJudgment({ ticketDir, outcome, found, io, lastMessage: run.lastMessage, transcriptPath: run.transcriptPath, read: io.read });
  if ("verdict" in judged) return allowedStopVerdict({ ticketDir, counter, found, io, verdict: judged.verdict });
  return refusedStop(run, judged);
}

function waitForPerson(run: StopRun): HookResult {
  const { ticketDir, io } = run;
  io.write(run.counter, "0");
  io.write(join(ticketDir, WAITING_FILE), `${JSON.stringify({ question: questionAsked(run.lastMessage, run.transcriptPath, io.read), at: Date.now() })}\n`);
  return ALLOW;
}

function refusedStop(run: StopRun, judged: Readonly<{ ask: string; stuck: string }>): HookResult {
  const { counter, io } = run;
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
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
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

