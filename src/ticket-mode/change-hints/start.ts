// @ts-check
/**
 * Which source of change hints this host has, and its start (HEY-287).
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-dir.ts";
import { POLL_SOURCE, type ChangeHintSource } from "./hint.ts";
import { readRequests, type HintedReads } from "./read-requests.ts";
import type { SourceBook } from "./source-book.ts";
import { webhookSource } from "./webhook-source.ts";

/** What ticket mode's cursor in the receiver's queue is called, under the board's state directory. */
export const CURSOR_ENTRY = "tickets/github-events.cursor";

export type SourceDeps = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  /** The board's state directory, where the cursor is kept. */
  stateDir: string;
  log: (line: string) => void;
  home?: string;
  now?: () => number;
  /** Where each repository's source is kept, for the board to show. */
  book?: SourceBook;
}>;

/**
 * Starts this host's source and reads what it hints at.
 * @param started the source's deps, and the board's reads
 * @param started.reads what the board reads for a hint
 */
export async function startChangeHints({ reads, ...deps }: SourceDeps & Readonly<{ reads: HintedReads }>): Promise<void> {
  const later = (run: () => void, ms: number): void => void setTimeout(run, ms).unref();
  (await changeHintSourceOf(deps)).start(readRequests({ reads, log: deps.log, later }));
}

/**
 * The source of this host: `webhook` where its file declares one, else `poll`. An `events` block that cannot be read is said, and is `poll`, so a board that starts today still starts.
 * @param deps the environment that names the host file, the state directory, the log, the home directory and the clock
 */
export async function changeHintSourceOf(deps: SourceDeps): Promise<ChangeHintSource> {
  const { env, stateDir, log, home = homedir(), now = Date.now, book } = deps;
  const read = await attemptAsync(() => queuePathOf(env, home));
  if (!read.ok) log(`change hints: the host file's events could not be read, so the board learns of GitHub changes by its timers: ${messageOf(read.error)}`);
  if (!read.ok || read.value === null) return pollSource(book, read.ok ? "none" : "unreadable");
  return webhookSource({ queuePath: read.value, cursorPath: join(stateDir, CURSOR_ENTRY), now, log, every: everyMs, ...(book === undefined ? {} : { book }) });
}

/**
 * The timers as the source of a host no delivery reaches, which the `book` is told of.
 * @param book where each repository's source is kept
 * @param receiver why no delivery arrives
 */
async function pollSource(book: SourceBook | undefined, receiver: "none" | "unreadable"): Promise<ChangeHintSource> {
  await book?.refresh();
  book?.receiverIs(receiver);
  return POLL_SOURCE;
}

/**
 * The queue the receiver of this host appends to, or null when the host file declares no `webhook` source. The path is the one the receiver's unit is given (`host-config.ts`), which is loaded only for such a host: it reads the project's
 * declaration as it loads, and a board that declares no events must not depend on that.
 * @param env the environment that names the host file
 * @param home the home directory
 */
async function queuePathOf(env: SourceDeps["env"], home: string): Promise<string | null> {
  const path = hostFilePath(env, home);
  const host = JSON.parse(await readFile(path, "utf8")) as { events?: { source?: unknown }; stateDir?: unknown };
  if (host.events?.source !== "webhook") return null;
  const { EVENT_QUEUE_ENTRY, readEvents, stateEntryPath } = await import("../../host-config.ts");
  readEvents(host, path);
  const stateDir = typeof host.stateDir === "string" ? host.stateDir : undefined;
  return stateEntryPath(EVENT_QUEUE_ENTRY, { host: { stateDir }, home, env: {} });
}

/**
 * `run` every `ms`, on a timer that does not keep the process alive, and what stops it.
 * @param run what to run
 * @param ms how often
 */
function everyMs(run: () => void, ms: number): () => void {
  const timer = setInterval(run, ms);
  timer.unref();
  return () => clearInterval(timer);
}
