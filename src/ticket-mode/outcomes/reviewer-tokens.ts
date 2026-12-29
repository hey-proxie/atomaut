// @ts-check

import { type FileHandle, open, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { eventsOfCodexSession } from "./codex-turns.ts";
import type { CutLine, TranscriptRead, Turn } from "./index.types.ts";
import { isMostlyUnreadable } from "./jsonl-records.ts";
import type { FileTurnsInput, FolderReadInput, FoldersReadInput, ReviewerSessions, RolloutMeta, RolloutRead, RolloutTurnsInput } from "./reviewer-tokens.types.ts";
import { cutLines } from "./round-tokens.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How much of a rollout is read to find its first record; a `session_meta` holds the session's instructions, measured at about 19 KB. */
const HEAD_BYTES = 256 * 1024;

/**
 * Where Codex keeps its session rollouts: `$CODEX_HOME/sessions`, else `~/.codex/sessions`.
 * @param environment the environment the Codex home is read from, `process.env` by default
 * @param home the user's home folder, used when `CODEX_HOME` is not set
 */
export const codexSessionsDirectory = (environment: Record<string, string | undefined> = process.env, home: string = homedir()): string => join(environment.CODEX_HOME || join(home, ".codex"), "sessions");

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
  const skipped: CutLine[] = [];
  const unreadable = await foldersReadOrReason({ dir, label, after, now, turns, skipped });
  if (unreadable !== null) return { unreadable };
  if (turns.length > 0) return { turns, skipped };
  const none = `no Codex turn of ${label} was found under ${dir} after ${new Date(after).toISOString()}`;
  return skipped.some(({ canHoldUsage }) => canHoldUsage) ? { unreadable: `${none}, and ${skipped.length} line(s) that are not JSON were skipped` } : { unreadable: none, noTurns: true };
}

async function foldersReadOrReason({ dir, label, after, now, turns, skipped }: FoldersReadInput): Promise<string | null> {
  try {
    return await foldersRead({ dir, label, after, now, turns, skipped });
  } catch (error) {
    return `the reviewer's Codex sessions under ${dir} could not be read (${(error as Error).message})`;
  }
}

async function foldersRead({ dir, label, after, now, turns, skipped }: FoldersReadInput): Promise<string | null> {
  for (const folder of dayFolders(after, now)) {
    const reason = await readFolder({ dir, folder, label, after, now, turns, skipped });
    if (reason !== null) return reason;
  }
  return null;
}

async function readFolder({ dir, folder, label, after, now, turns, skipped }: FolderReadInput): Promise<string | null> {
  const rollouts = await rolloutsIn(join(dir, folder));
  for (const file of rollouts) {
    const reason = await addRolloutTurns({ file, label, after, now, turns, skipped });
    if (reason !== null) return reason;
  }
  return null;
}

async function addRolloutTurns({ file, label, after, now, turns, skipped }: RolloutTurnsInput): Promise<string | null> {
  const read = await turnsOfFile({ file, label, after, now });
  if (typeof read === "string") return read;
  turns.push(...read.turns);
  skipped.push(...read.skipped);
  return null;
}

async function turnsOfFile({ file, label, after, now }: FileTurnsInput): Promise<RolloutRead | string> {
  if (await sessionFolderOf(file) !== label) return { turns: [], skipped: [] };
  const read = turnsOfRollout(await readFile(file, "utf8"), file);
  if (typeof read === "string") return read;
  const isInWindow = ({ at }: Pick<Turn, "at">): boolean => at > after && at <= now;
  return { turns: read.turns.filter(isInWindow), skipped: read.skipped.filter(isInWindow) };
}

/**
 * The turns of one rollout and the lines it skipped, or why it cannot be read: it is mostly cut ({@link isMostlyUnreadable}). It is read with the trace's own Codex reader, so a turn is priced as the trace prices it.
 * @param text the text of the rollout
 * @param file the path of the rollout, named when it cannot be read
 */
function turnsOfRollout(text: string, file: string): RolloutRead | string {
  const read = eventsOfCodexSession({ text, file, rowRepo: "" });
  if (isMostlyUnreadable(read)) return `the reviewer's Codex session ${file} cannot be read: ${read.skipped.length} of its ${read.lines} lines are not JSON`;
  const turns: Turn[] = [];
  for (const { id, at, model = "unknown", tokens } of read.events) if (tokens !== undefined) turns.push({ id, at, model, tokens });
  return { turns, skipped: cutLines(read.skipped, file, "token_usage_record") };
}

/**
 * The rollouts in one date folder, by path; none when the folder does not exist.
 * @param directory the date folder to list
 */
async function rolloutsIn(directory: string): Promise<string[]> {
  try {
    const names = await readdir(directory);
    return names.filter((name) => name.startsWith("rollout-") && name.endsWith(".jsonl")).map((name) => join(directory, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * The folder name the rollout at `file` ran in, from its first record, or null when its first record names none. Codex names no rollout after its seat, so the seat is matched by the last part of that folder.
 * @param file the path of the rollout
 */
async function sessionFolderOf(file: string): Promise<string | null> {
  await using handle = await open(file, "r");
  try {
    return folderOfFirstRecord(await readHead(handle));
  } catch {
    return null;
  }
}

async function readHead(handle: FileHandle): Promise<string> {
  const buffer = Buffer.alloc(HEAD_BYTES);
  const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
  return buffer.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0];
}

function folderOfFirstRecord(first: string): string | null {
  const record = JSON.parse(first) as RolloutMeta;
  return record.type === "session_meta" && typeof record.payload?.cwd === "string" ? basename(record.payload.cwd) : null;
}

/** The date folders, `YYYY/MM/DD` in local time as Codex names them, from the day before `after` to the day after `now`, so a session that crossed midnight in any zone is in one. PURE. */
export function dayFolders(after: number, now: number): string[] {
  const folders: string[] = [];
  for (let at = after - DAY_MS; at <= now + DAY_MS; at += DAY_MS) folders.push(folderOfDay(new Date(at)));
  return [...new Set(folders)];
}

/** The date folder of `day`, `YYYY/MM/DD` in local time. PURE. */
function folderOfDay(day: Date): string {
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const dayOfMonth = String(day.getDate()).padStart(2, "0");
  return join(String(day.getFullYear()), month, dayOfMonth);
}
