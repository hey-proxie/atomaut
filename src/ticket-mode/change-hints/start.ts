// @ts-check
/**
 * Which sources of change hints this host has, and their start (HEY-287).
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-dir.ts";
import { POLL_SOURCE, type ChangeHintSource } from "./hint.ts";
import { LISTEN_LOOK_MS, listenSource, type ListenSource } from "./listen-source.ts";
import type { PoolReads } from "./pool-reads.ts";
import { readRequests } from "./read-requests.ts";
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
 * Starts this host's sources and reads what they hint at, and returns what stops them.
 * @param started the sources' deps, and the board's reads
 * @param started.reads what the board reads for a hint
 */
export async function startChangeHints({ reads, ...deps }: SourceDeps & Readonly<{ reads: PoolReads }>): Promise<() => void> {
  const later = (run: () => void, ms: number): void => void setTimeout(run, ms).unref();
  const report = readRequests({ reads, log: deps.log, later });
  const source = await changeHintSourceOf(deps);
  const stops = [source.start(report)];
  if (source.name === "webhook") stops.push(await redeliveryOf(deps));
  if (reads.listening !== undefined) stops.push(startListening(deps, reads.listening, report));
  return () => stops.forEach((stop) => stop());
}

/**
 * Starts asking for failed deliveries again on a `webhook` host, and returns what stops it. A start that fails is said, and stops no other source.
 * @param deps the environment that names the host file, the log, the home directory and the clock
 */
async function redeliveryOf(deps: SourceDeps): Promise<() => void> {
  const started = await attemptAsync(() => startedRedelivery(deps));
  if (started.ok) return started.value;
  deps.log(`change hints: failed deliveries are not asked for again: ${messageOf(started.error)}`);
  return () => {};
}

/**
 * The look for failed deliveries, with the scheduler App the host file declares, and the receiver's queue.
 * @param deps the sources' deps
 * @param deps.env the environment that names the host file
 * @param deps.log the log
 * @param deps.home the home directory
 * @param deps.now the clock
 */
async function startedRedelivery({ env, log, home = homedir(), now = Date.now }: SourceDeps): Promise<() => void> {
  const app = await schedulerApp(hostFilePath(env, home));
  const { startRedelivery } = await import("./redelivery.ts");
  return startRedelivery({ app, queuePath: (await queuePathOf(env, home))!, log, now, every: everyMs });
}

/** The App of `github.identity.scheduler` in the host file at `path`, or null when that role is not an App's. */
async function schedulerApp(path: string): Promise<{ appId: string; keyPath: string } | null> {
  const host = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  const { readGithub } = await import("../../host-config/github-identity.ts");
  const { scheduler } = readGithub(host, path).identity;
  return scheduler.mode === "github-apps" ? scheduler : null;
}

/**
 * Starts the `gh-listen` source beside the host's own, looking at once, and returns what stops it.
 * @param deps the log, the clock and where each repository's source is kept
 * @param listening the code host's listener and the open pull requests
 * @param report who takes the hints
 */
function startListening(deps: SourceDeps, listening: NonNullable<PoolReads["listening"]>, report: ReturnType<typeof readRequests>): () => void {
  const source = listeningSource(deps, listening);
  const look = (): void => void lookAt(source, deps, report);
  look();
  const stopTimer = everyMs(look, LISTEN_LOOK_MS);
  return () => {
    stopTimer();
    source.stop();
  };
}

/**
 * The `gh-listen` source, which the book reads listening from.
 * @param deps the log, the clock and the book
 * @param deps.log the log
 * @param deps.now the clock
 * @param deps.book where each repository's source is kept
 * @param listening the code host's listener and the open pull requests
 */
function listeningSource({ log, now = Date.now, book }: SourceDeps, listening: NonNullable<PoolReads["listening"]>): ListenSource {
  const source = listenSource({ ...listening, wants: (repository) => book?.listens(repository) ?? true, now, log });
  book?.listeningFrom(source.listening);
  return source;
}

/**
 * One look of the `source`, after what the book knows of the clones is read again. A look that fails is said.
 * @param source the `gh-listen` source
 * @param deps the sources' deps
 * @param report who takes the hints
 */
async function lookAt(source: ListenSource, deps: SourceDeps, report: ReturnType<typeof readRequests>): Promise<void> {
  const { log, book } = deps;
  const looked = await attemptAsync(async () => {
    await book?.refresh();
    source.look(report);
  });
  if (!looked.ok) log(`change hints: the pull requests could not be listened to: ${messageOf(looked.error)}`);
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
  return webhookSource({ queuePath: read.value, cursorPath: join(stateDir, CURSOR_ENTRY), now, log, every: everyMs, book });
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
  const { EVENT_QUEUE_ENTRY, readEvents, stateEntryPath } = await import("../../host/host-config.ts");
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
