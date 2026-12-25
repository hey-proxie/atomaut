// @ts-check

import { open, readdir, readFile, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { eventsOfCodexSession } from "./codex-turns.ts";
import { type Turn, type TranscriptRead } from "./round-tokens.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How much of a rollout is read to find its first record; a `session_meta` holds the session's instructions, measured at about 19 KB. */
const HEAD_BYTES = 256 * 1024;

/**
 * Where Codex keeps its session rollouts: `$CODEX_HOME/sessions`, else `~/.codex/sessions`.
 * @param env the environment the Codex home is read from, `process.env` by default
 * @param home the user's home folder, used when `CODEX_HOME` is not set
 */
export const codexSessionsDir = (env: Record<string, string | undefined> = process.env, home: string = homedir()): string => join(env.CODEX_HOME || join(home, ".codex"), "sessions");

export type ReviewerSessions = Readonly<{ dir: string; label: string; after: number; now: number }>;

/**
 * The turns the reviewer of seat `label` made after `after` and up to `now`, from every Codex rollout under `dir` that ran in a folder of that name, or why they cannot be read: a rollout of
 * the seat that cannot be read, or no turn at all, since a review that posted a verdict spent tokens. A re-review in the same seat may resume a session, so a turn is counted once, in the review that made it.
 * A review whose turns cannot be found or read is UNREAD, never 0.
 * @param sessions the folder of the Codex sessions, the seat, and the window of turns to read
 * @param sessions.dir the folder the Codex rollouts are under
 * @param sessions.label the seat's label, the last part of its checkout's folder
 * @param sessions.after the time after which a turn is counted
 * @param sessions.now the time up to which a turn is counted
 */
export async function reviewerTurns({ dir, label, after, now }: ReviewerSessions): Promise<TranscriptRead> {
  const turns: Turn[] = [];
  const unreadable = await foldersReadOrReason({ dir, label, after, now, turns });
  if (unreadable !== null) return { unreadable };
  return turns.length === 0 ? { unreadable: `no Codex turn of ${label} was found under ${dir} after ${new Date(after).toISOString()}`, noTurns: true } : { turns };
}

type ReadFoldersPr = ReviewerSessions & { turns: Turn[] };

async function foldersReadOrReason({ dir, label, after, now, turns }: ReadFoldersPr): Promise<string | null> {
  try {
    return await foldersRead({ dir, label, after, now, turns });
  } catch (err) {
    return `the reviewer's Codex sessions under ${dir} could not be read (${(err as Error).message})`;
  }
}

async function foldersRead({ dir, label, after, now, turns }: ReadFoldersPr): Promise<string | null> {
  for (const folder of dayFolders(after, now)) {
    const reason = await readFolder({ dir, folder, label, after, now, turns });
    if (reason !== null) return reason;
  }
  return null;
}

type ReadFolderPr = ReviewerSessions & { folder: string; turns: Turn[] };

async function readFolder({ dir, folder, label, after, now, turns }: ReadFolderPr): Promise<string | null> {
  for (const file of await rolloutsIn(join(dir, folder))) {
    const reason = await addRolloutTurns({ file, label, after, now, turns });
    if (reason !== null) return reason;
  }
  return null;
}

type AddRolloutTurnsPr = Readonly<{ file: string; label: string; after: number; now: number; turns: Turn[] }>;

async function addRolloutTurns({ file, label, after, now, turns }: AddRolloutTurnsPr): Promise<string | null> {
  const read = await turnsOfFile({ file, label, after, now });
  if (typeof read === "string") return read;
  turns.push(...read);
  return null;
}

type TurnsOfFilePr = Readonly<{ file: string; label: string; after: number; now: number; }>;

async function turnsOfFile({ file, label, after, now }: TurnsOfFilePr): Promise<readonly Turn[] | string> {
  if (await sessionFolderOf(file) !== label) return [];
  const read = turnsOfRollout(await readFile(file, "utf8"), file);
  if (typeof read === "string") return read;
  return read.filter(({ at }) => at > after && at <= now);
}

/**
 * The turns of one rollout, or why it cannot be read: a line that is not JSON anywhere but at its end (a live session's last line may be half written) makes it unreadable. It is read with the trace's own Codex reader, so a turn is priced as the trace prices it.
 * @param text the text of the rollout
 * @param file the path of the rollout, named when it cannot be read
 */
function turnsOfRollout(text: string, file: string): readonly Turn[] | string {
  const read = eventsOfCodexSession({ text, file, rowRepo: "" });
  const halfWritten = read.consumed < Buffer.byteLength(text) ? 1 : 0;
  if (read.unreadable > halfWritten) return `the reviewer's Codex session ${file} has a line that is not JSON`;
  return read.events.flatMap(({ id, at, model, tokens }) => (tokens === undefined ? [] : [{ id, at, model: model ?? "unknown", tokens }]));
}

/**
 * The rollouts in one date folder, by path; none when the folder does not exist.
 * @param dir the date folder to list
 */
async function rolloutsIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.startsWith("rollout-") && name.endsWith(".jsonl")).map((name) => join(dir, name));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/**
 * The folder name the rollout at `file` ran in, from its first record, or null when its first record names none. Codex names no rollout after its seat, so the seat is matched by the last part of that folder.
 * @param file the path of the rollout
 */
async function sessionFolderOf(file: string): Promise<string | null> {
  const handle = await open(file, "r");
  try {
    return folderOfFirstRecord(await readHead(handle));
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

async function readHead(handle: FileHandle): Promise<string> {
  const buffer = Buffer.alloc(HEAD_BYTES);
  const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
  return buffer.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0];
}

function folderOfFirstRecord(first: string): string | null {
  const record = JSON.parse(first) as { type?: string; payload?: { cwd?: unknown } };
  return record.type === "session_meta" && typeof record.payload?.cwd === "string" ? basename(record.payload.cwd) : null;
}

/** The date folders, `YYYY/MM/DD` in local time as Codex names them, from the day before `after` to the day after `now`, so a session that crossed midnight in any zone is in one. PURE. */
export function dayFolders(after: number, now: number): string[] {
  const folders: string[] = [];
  for (let at = after - DAY_MS; at <= now + DAY_MS; at += DAY_MS) {
    const day = new Date(at);
    folders.push(join(String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")));
  }
  return [...new Set(folders)];
}
