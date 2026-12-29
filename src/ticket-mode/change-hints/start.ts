// @ts-check
/**
 * Which sources of change hints this host has, and their start (HEY-287).
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { App } from "../../event-tunnel.types.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { POLL_SOURCE } from "./hint.ts";
import type { ChangeHintSource } from "./hint.types.ts";
import { LISTEN_LOOK_MS, listenSource } from "./listen-source.ts";
import type { ListenSource } from "./listen-source.types.ts";
import type { PoolReads } from "./pool-reads.types.ts";
import { readRequests } from "./read-requests.ts";
import type { SourceBook } from "./source-book.types.ts";
import type { HostFile, SourceDependencies, Stop, WithReads } from "./start.types.ts";
import { webhookSource } from "./webhook-source.ts";

/** What ticket mode's cursor in the receiver's queue is called, under the board's state directory. */
export const CURSOR_ENTRY = "tickets/github-events.cursor";

/** What is returned when there is nothing to stop. */
const NOTHING_TO_STOP: Stop = () => {};

/**
 * Starts this host's sources and reads what they hint at, and returns what stops them.
 * @param started the sources' deps, and the board's reads
 * @param started.reads what the board reads for a hint
 */
export async function startChangeHints({ reads, ...dependencies }: SourceDependencies & WithReads): Promise<Stop> {
  const later = (run: Stop, ms: number): void => void setTimeout(run, ms).unref();
  const report = readRequests({ reads, log: dependencies.log, later });
  const queue = await receiverQueueOf(dependencies);
  const source = await sourceFrom(queue, dependencies);
  const stops = [source.start(report)];
  if (typeof queue === "string") stops.push(await redeliveryOf(dependencies, queue));
  if (reads.listening !== undefined) stops.push(startListening(dependencies, reads.listening, report));
  return () => {
    for (const stop of stops) stop();
  };
}

/**
 * Starts asking for failed deliveries again on a `webhook` host, and returns what stops it. A start that fails is said, and stops no other source.
 * @param dependencies the environment that names the host file, the log, the home directory and the clock
 * @param queuePath the queue the receiver appends to, as the source was given it
 */
async function redeliveryOf(dependencies: SourceDependencies, queuePath: string): Promise<Stop> {
  const started = await attemptAsync(() => startedRedelivery(dependencies, queuePath));
  if (started.ok) return started.value;
  dependencies.log(`change hints: failed deliveries are not asked for again: ${messageOf(started.error)}`);
  return NOTHING_TO_STOP;
}

/**
 * The look for failed deliveries, with the scheduler App the host file declares, and the receiver's queue.
 * @param dependencies the sources' dependencies
 * @param dependencies.env the environment that names the host file
 * @param dependencies.log the log
 * @param dependencies.home the home directory
 * @param dependencies.now the clock
 * @param dependencies.schedule how a look is repeated
 * @param dependencies.fetch what asks GitHub
 * @param queuePath the queue the receiver appends to
 */
async function startedRedelivery({ env: environment, log, home = homedir(), now = Date.now, schedule = everyMs, fetch }: SourceDependencies, queuePath: string): Promise<Stop> {
  const app = await schedulerApp(hostFilePath(environment, home));
  const { startRedelivery } = await import("./redelivery.ts");
  return startRedelivery({ app, queuePath, log, now, schedule, ...(fetch !== undefined && { fetch }) });
}

/** The App of `github.identity.scheduler` in the host file at `path`, or null when that role is not an App's. */
async function schedulerApp(path: string): Promise<App | null> {
  const host = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  const { readGithub } = await import("../../host-config/github-identity.ts");
  const { scheduler } = readGithub(host, path).identity;
  return scheduler.mode === "github-apps" ? scheduler : null;
}

/**
 * Starts the `gh-listen` source beside the host's own, looking at once, and returns what stops it.
 * @param dependencies the log, the clock and where each repository's source is kept
 * @param listening the code host's listener and the open pull requests
 * @param report who takes the hints
 */
function startListening(dependencies: SourceDependencies, listening: NonNullable<PoolReads["listening"]>, report: ReturnType<typeof readRequests>): Stop {
  const source = listeningSource(dependencies, listening);
  const look = (): void => void lookAt(source, dependencies, report);
  look();
  const stopTimer = everyMs(look, LISTEN_LOOK_MS);
  return () => {
    stopTimer();
    source.stop();
  };
}

/**
 * The `gh-listen` source, which the book reads listening from.
 * @param dependencies the log, the clock and the book
 * @param dependencies.log the log
 * @param dependencies.now the clock
 * @param dependencies.book where each repository's source is kept
 * @param listening the code host's listener and the open pull requests
 */
function listeningSource({ log, now = Date.now, book }: SourceDependencies, listening: NonNullable<PoolReads["listening"]>): ListenSource {
  const source = listenSource({ ...listening, wants: (repository) => book?.listens(repository) ?? true, now, log });
  book?.listeningFrom(source.listening);
  return source;
}

/**
 * One look of the `source`, after what the book knows of the clones is read again. A look that fails is said.
 * @param source the `gh-listen` source
 * @param dependencies the sources' deps
 * @param report who takes the hints
 */
async function lookAt(source: ListenSource, dependencies: SourceDependencies, report: ReturnType<typeof readRequests>): Promise<void> {
  const { log, book } = dependencies;
  const looked = await attemptAsync(async () => {
    await book?.refresh();
    source.look(report);
  });
  if (!looked.ok) log(`change hints: the pull requests could not be listened to: ${messageOf(looked.error)}`);
}

/**
 * The source of this host: `webhook` where its file declares one, else `poll`. An `events` block that cannot be read is said, and is `poll`, so a board that starts today still starts.
 * @param dependencies the environment that names the host file, the state directory, the log, the home directory and the clock
 */
export async function changeHintSourceOf(dependencies: SourceDependencies): Promise<ChangeHintSource> {
  return sourceFrom(await receiverQueueOf(dependencies), dependencies);
}

/**
 * The queue of this host's receiver, null when it has none, or that the host file could not be read, which is said. A start reads it once, so that every part of it has the same answer.
 * @param dependencies the sources' dependencies
 * @param dependencies.env the environment that names the host file
 * @param dependencies.log the log
 * @param dependencies.home the home directory
 */
async function receiverQueueOf({ env: environment, log, home = homedir() }: SourceDependencies): Promise<string | null | Unreadable> {
  const read = await attemptAsync(() => queuePathOf(environment, home));
  if (read.ok) return read.value;
  const because = messageOf(read.error);
  log(`change hints: the host file's events could not be read, so the board learns of GitHub changes by its timers: ${because}`);
  return { unreadable: because };
}

/**
 * The source of a host whose receiver appends to `queue`, or the timers when it has none.
 * @param queue the receiver's queue, as {@link receiverQueueOf} read it
 * @param dependencies the state directory, the log, the clock and the book
 */
async function sourceFrom(queue: string | null | Unreadable, dependencies: SourceDependencies): Promise<ChangeHintSource> {
  const { stateDir: stateDirectory, log, now = Date.now, book, schedule = everyMs } = dependencies;
  if (typeof queue !== "string") return pollSource(book, queue === null ? "none" : "unreadable");
  return webhookSource({ queuePath: queue, cursorPath: join(stateDirectory, CURSOR_ENTRY), now, log, schedule, book });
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
 * @param environment the environment that names the host file
 * @param home the home directory
 */
async function queuePathOf(environment: SourceDependencies["env"], home: string): Promise<string | null> {
  const path = hostFilePath(environment, home);
  const host = JSON.parse(await readFile(path, "utf8")) as HostFile;
  if (host.events?.source !== "webhook") return null;
  const { EVENT_QUEUE_ENTRY, readEvents, stateEntryPath } = await import("../../host/host-config.ts");
  readEvents(host, path);
  const stateDirectory = typeof host.stateDir === "string" ? host.stateDir : undefined;
  return stateEntryPath(EVENT_QUEUE_ENTRY, { host: { stateDir: stateDirectory }, home, env: {} });
}

/**
 * `run` every `ms`, on a timer that does not keep the process alive, and what stops it.
 * @param run what to run
 * @param ms how often
 */
function everyMs(run: Stop, ms: number): Stop {
  const timer = setInterval(run, ms);
  timer.unref();
  return () => clearInterval(timer);
}
