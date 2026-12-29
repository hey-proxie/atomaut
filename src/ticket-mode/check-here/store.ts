/** The calls of `check_here` (HEY-580), kept in a file of their own: nothing is posted, filed or closed for the ticket that asks. */
// @ts-check
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { isRecord } from "../../lib/values/is-record.ts";
import type { HereCall, HereChange, HereFile, Work } from "./check-here.types.ts";

/** The file the calls are kept in: beside the queue, in the board's tickets directory. */
export const CHECKS_HERE_FILE = "checks-here.json";

/** How long a call is kept after it was asked, as a closed After-merge check is. */
export const HERE_KEPT_MS = 30 * 24 * 60 * 60_000;

/** Where the board of `stateDirectory` keeps its calls. */
export const checksHerePath = (stateDirectory: string): string => join(stateDirectory, "tickets", CHECKS_HERE_FILE);

/** The last read or change of each calls file: each waits for the one before it, so no change is lost between another's read and write. */
const turns = new Map<string, Promise<unknown>>();

/**
 * Read the file, change it, and write it back whole when the change gave a new file, with no other read or change between.
 * @param path the calls file
 * @param change the change to make
 */
export function changeHereCalls(path: string, change: HereChange): Promise<void> {
  return inTurn(path, async () => {
    const before = await readCalls(path);
    const after = change(before);
    if (after !== before) await writeCalls(path, after);
  });
}

/**
 * The calls on disk, or none when there is no file. A file that cannot be read REJECTS: read as empty, it would be written over, and every result in it lost.
 * @param path the calls file
 */
export function loadHereCalls(path: string): Promise<HereFile> {
  return inTurn(path, () => readCalls(path));
}

/** Run `work` once every earlier read and change of the file at `path` has ended, however it ended. */
function inTurn<Answer>(path: string, work: Work<Answer>): Promise<Answer> {
  const turn = following(turns.get(path), work);
  turns.set(path, turn);
  return turn;
}

/** Run `work` once `before` has settled. */
async function following<Answer>(before: Promise<unknown> | undefined, work: Work<Answer>): Promise<Answer> {
  await Promise.allSettled([before]);
  return work();
}

/** The calls the file at `path` holds now. */
async function readCalls(path: string): Promise<HereFile> {
  const text = await textIfThere(path);
  if (text === null) return { calls: [] };
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed.calls) || !parsed.calls.every(isCall)) throw new Error(`${path} is not a record of the checks run here`);
  return { calls: parsed.calls };
}

/** What the file at `path` holds, or null when there is no file. */
async function textIfThere(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Replace the file at `path` whole with `file`: write beside it, then rename over it. */
async function writeCalls(path: string, file: HereFile): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.next`, `${JSON.stringify(file, null, 2)}\n`);
  await rename(`${path}.next`, path);
}

/** Whether `value` is a call as {@link changeHereCalls} writes it. */
const isCall = (value: unknown): value is HereCall => isRecord(value) && typeof value.id === "string" && typeof value.from === "string" && typeof value.askedAt === "number" && typeof value.minutes === "number";

/** The `file` with `call` added, and without the answered calls asked more than {@link HERE_KEPT_MS} before it. PURE. */
export const withCall = (file: HereFile, call: HereCall): HereFile =>
  ({ calls: [...file.calls.filter((each) => each.result === undefined || call.askedAt - each.askedAt <= HERE_KEPT_MS), call] });
