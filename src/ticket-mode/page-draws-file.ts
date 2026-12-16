// @ts-check
/**
 * The file `ticket:ui` keeps the draw reports in (HEY-30), one JSON line each, beside `page-reports.json`. The rules of a line are `page-draws.ts`'s (PURE); this module writes them. `agent-org doctor` reads the
 * file, so the reports need no key and outlast a restart.
 *
 * A REPORT IS APPENDED, AND THE FILE IS CUT ONLY WHEN IT IS LONG: past `TRIM_ABOVE_LINES` it is rewritten, through a temporary file renamed over it, with the reports of the last `KEPT_MS` and no more than
 * `KEPT_LINES` of them. Writes are chained, so two reports never interleave, and none of them blocks the service's thread.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseDraws, type PageDraw } from "./page-draws.ts";

/** How long the file may grow before it is cut. */
export const TRIM_ABOVE_LINES = 4000;
/** The most reports a cut keeps, the newest. */
export const KEPT_LINES = 2000;
/** How old a report a cut keeps: doctor looks back an hour. */
export const KEPT_MS = 2 * 60 * 60_000;

/** Where the draws are kept for the state directory `stateDir`. */
export const pageDrawsPath = (stateDir: string): string => join(stateDir, "tickets", "page-draws.jsonl");

type Options = Readonly<{ now?: () => number; log?: (line: string) => void }>;

const toStderr = (line: string): void => void process.stderr.write(`ticket:ui: ${line}\n`);

/**
 * The writer of the draws file at `path`. `save` adds a report with the time it arrived, by the clock `now`, and answers whether it was written: it never throws, and a write that fails is said once on `log`.
 */
export function pageDrawsFile(path: string, { now = Date.now, log = toStderr }: Options = {}) {
  const say = (what: string, err: unknown): void => log(`${what}: ${String((err as Error)?.message ?? err)}`);
  const inTurn = chain(appender(path, now, (err) => say(`the draws file ${path} was not cut`, err)));
  const sayUnwritten = (err: unknown): boolean => {
    say(`the draw report was not written to ${path}`, err);
    return false;
  };
  return {
    save: (draw: PageDraw): Promise<boolean> => inTurn(`${JSON.stringify({ ...draw, at: now() })}\n`).then(() => true, sayUnwritten),
  };
}

/**
 * An appender of lines to the file at `path`, which counts them and cuts the file once it is long, by the clock `now`. The function it returns THROWS when a line cannot be written. A cut that fails is told to
 * `uncut` and no more, since the line is in the file; the next line tries it again.
 */
function appender(path: string, now: () => number, uncut: (err: unknown) => void): (line: string) => Promise<void> {
  let lines: number | null = null;
  return async (line) => {
    lines ??= await openedAt(path);
    await appendFile(path, line);
    lines += 1;
    if (lines > TRIM_ABOVE_LINES) lines = await cut(path, now()).catch((err: unknown) => (uncut(err), lines as number));
  };
}

/** Calls `write` with each line after the one before it has ended, whether or not that one was written. */
function chain(write: (line: string) => Promise<void>): (line: string) => Promise<void> {
  let last: Promise<unknown> = Promise.resolve();
  return (line) => {
    const written = last.then(() => write(line));
    last = written.catch(() => undefined);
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
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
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
