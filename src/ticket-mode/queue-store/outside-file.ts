/**
 * module: `queue.json` as it is once the board's state is in its database (HEY-274, ADR 0024) -- a small file for the programs that read it by path, some of them an older release's -- PURE
 *
 * WHO READS IT: the hourly prune (`worktree-hold.ts`), which may run from an older copy of the tool and would take a missing file for "no tickets"; the update that installs this release, which still runs the release before it and keeps the
 * version folders the runs name (`queue-pins.ts`); and the Settings page and its editor (`max`). It holds the fields those read and no other. It is written after the database, and only when what it says changed.
 */
import type { Entry, PublishRun, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";

/** The board's database, beside `queue.json`. */
export const DATABASE_FILE = "board.db";

/** The field that says the board's state is in a database, and in which file. An older release writes the queue without it. */
type Marked = Readonly<{ database?: string }>;

/** The `entry` of a ticket, as a reader outside the board needs it: whose it is, whether it is over, and the folders it holds. */
const outsideEntry = (entry: Entry) => ({ ticket: { key: entry.ticket.key }, ...picked(entry, "batch", "phase", "trackerState", "closedByBoard", "workspace", "toolRoot", "toolVersion") });

/** A publish `run`, as `update` counts the live runs and keeps their version folders. */
const outsidePublish = (run: PublishRun) => picked(run, "id", "phase", "workspace", "toolRoot", "toolVersion");

/** A new-ticket `run`, as `update` counts the live runs and keeps their version folders. An older release fails on one with no `placement`. */
const outsideWriter = (run: WriterRun) => picked(run, "id", "mode", "placement", "phase", "workspace", "toolRoot", "toolVersion");

/** The fields `names` of `whole`, and no other. PURE. */
const picked = <T extends object, K extends keyof T>(whole: T, ...names: readonly K[]): Pick<T, K> => Object.fromEntries(names.map((name) => [name, whole[name]])) as Pick<T, K>;

/** What `queue.json` says of `queue`, whose state is in {@link DATABASE_FILE}. PURE. */
export function outsideText(queue: Queue): string {
  const { entries, max, paused, publish, writers } = queue;
  const file = { database: DATABASE_FILE, max, paused, entries: entries.map(outsideEntry), publish: publish && outsidePublish(publish), writers: writers?.map(outsideWriter) };
  return `${JSON.stringify(file)}\n`;
}

/** Whether the `parsed` text of a `queue.json` says that the state is in the database. PURE. */
export const namesDatabase = (parsed: unknown): boolean => typeof (parsed as Marked | null)?.database === "string";

/** Whether the entries of a `parsed` `queue.json` are the short ones {@link outsideText} writes: a release from before the database ran on this file, and saved it as if it were the whole queue. PURE. */
export const isCutShort = (parsed: Readonly<{ entries?: readonly Entry[] }>): boolean => (parsed.entries ?? []).some(({ ticket }) => ticket.title === undefined);
