// @ts-check
/**
 * The file `ticket:ui` keeps the draw reports in (HEY-30), one JSON line each, beside `page-reports.json`. The rules of a line are `page-draws.ts`'s (PURE); this module writes them. `atomaut doctor` reads the
 * file, so the reports need no key and outlast a restart.
 *
 * A REPORT IS APPENDED, AND THE FILE IS CUT ONLY WHEN IT IS LONG: past `TRIM_ABOVE_LINES` it is rewritten, through a temporary file renamed over it, with the reports of the last `KEPT_MS` and no more than
 * `KEPT_LINES` of them. Writes are chained, so two reports never interleave, and none of them blocks the service's thread.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parseDraws } from "./page-draws.ts";
import type { PageDraw } from "./page-draws.types.ts";
import type { Options } from "./page-draws-file.types.ts";
import type { AppendLine, NoteFailure, ReadTime, Unwritten } from "./page-draws-file.types.ts";

/** How long the file may grow before it is cut. */
export const TRIM_ABOVE_LINES = 4000;
/** The most reports a cut keeps, the newest. */
export const KEPT_LINES = 2000;
/** How old a report a cut keeps: doctor looks back an hour. */
export const KEPT_MS = 2 * 60 * 60_000;

/**
 * Where the draws are kept for the state directory `stateDir`.
 * @param stateDirectory the state directory the draws file is kept in
 */
export const pageDrawsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "page-draws.jsonl");

const toStderr = (line: string): void => void process.stderr.write(`ticket:ui: ${line}\n`);

/**
 * The line a draw is written as, with the time it arrived by the clock `now`. PURE.
 * @param draw the draw to write
 * @param now the clock that gives the time it arrived
 */
const lineOf = (draw: PageDraw, now: ReadTime): string => `${JSON.stringify({ ...draw, at: now() })}\n`;

/**
 * The writer of the draws file at `path`. `save` adds a report with the time it arrived, by the clock `now`, and answers whether it was written: it never throws, and a write that fails is said once on `log`.
 */
export function pageDrawsFile(path: string, { now = Date.now, log = toStderr }: Options = {}) {
  const say = (what: string, error: unknown): void => log(`${what}: ${String((error as Error)?.message ?? error)}`);
  const inTurn = chain(appender(path, now, (error) => say(`the draws file ${path} was not cut`, error)));
  const didSayUnwritten = (error: unknown): boolean => {
    say(`the draw report was not written to ${path}`, error);
    return false;
  };
  return {
    save: (draw: PageDraw): Promise<boolean> => isWrittenOr(inTurn(lineOf(draw, now)), didSayUnwritten),
  };
}

/**
 * An appender of lines to the file at `path`, which counts them and cuts the file once it is long, by the clock `now`. The function it returns THROWS when a line cannot be written. A cut that fails is told to
 * `uncut` and no more, since the line is in the file; the next line tries it again.
 */
function appender(path: string, now: ReadTime, uncut: NoteFailure): AppendLine {
  let lines: number | null = null;
  return async (line) => {
    lines ??= await openedAt(path);
    await appendFile(path, line);
    lines += 1;
    if (lines > TRIM_ABOVE_LINES) lines = await cutOr(cut(path, now()), uncut, lines);
  };
}

/** Calls `write` with each line after the one before it has ended, whether or not that one was written. */
/**
 * What a call ends with: null when it answers, else the error it fails with.
 * @param call the call to wait for
 */
const failureOf = async (call: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await call;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

/**
 * Whether `write` ends without failing: true, or else what `onUnwritten` says of the failure.
 * @param write the write to wait for
 * @param onUnwritten what says the write was not written, by its error
 */
const isWrittenOr = async (write: Promise<unknown>, onUnwritten: Unwritten): Promise<boolean> => {
  try {
    await write;
    return true;
  } catch (error: unknown) {
    return onUnwritten(error);
  }
};

/**
 * The line count after a cut: the cut's own count, or the count it had when the cut failed.
 * @param cutting the cut of the file
 * @param uncut what is told when the cut fails
 * @param lines the count the file had before the cut
 */
const cutOr = async (cutting: Promise<number>, uncut: NoteFailure, lines: number): Promise<number> => {
  try {
    return await cutting;
  } catch (error: unknown) {
    uncut(error);
    return lines;
  }
};

const writeAfter = async (before: Promise<unknown>, write: AppendLine, line: string): Promise<void> => {
  await before;
  await write(line);
};

function chain(write: AppendLine): AppendLine {
  let last: Promise<unknown> = Promise.resolve();
  return (line) => {
    const written = writeAfter(last, write, line);
    last = failureOf(written);
    return written;
  };
}

/** Make `path` ready to append to, and count its lines. A last line a crash left unfinished is ended, so the next report has a line of its own. THROWS when the file cannot be read or made. */
async function openedAt(path: string): Promise<number> {
  await mkdir(dirname(path), { recursive: true });
  const text = await textAt(path);
  if (text !== "" && !text.endsWith("\n")) await appendFile(path, "\n");
  return text.split("\n").filter((line) => line !== "").length;
}

/** What the file at `path` holds, or nothing when there is none. THROWS when it cannot be read. */
async function textAt(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** Rewrite the file at `path` with the newest reports of the last `KEPT_MS` before `now`, and answer how many it holds. THROWS when it cannot. */
async function cut(path: string, now: number): Promise<number> {
  const kept = parseDraws(await textAt(path)).filter((draw) => draw.at > now - KEPT_MS).slice(-KEPT_LINES);
  const next = `${path}.${process.pid}.tmp`;
  await writeFile(next, kept.map((draw) => `${JSON.stringify(draw)}\n`).join(""));
  await rename(next, path);
  return kept.length;
}
