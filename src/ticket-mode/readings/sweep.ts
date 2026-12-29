// @ts-check
/**
 * The readings source of the board's signals (A11-548). Every {@link READ_EVERY_MS}, at a tracker refresh, it reads each reading there is: every recent `board-reading` artifact of each repository the board serves (code host contract 5.3,
 * `readArtifactFiles`, HEY-388; the newest one alone with `readArtifactFile` of 4.8), and every `*.json` in `<stateDirectory>/readings/`, which `atomaut reading:put` writes for a reading a project builds on the host. Each valid reading is told to the chairman once (`announce.ts`), kept as the
 * latest period of its name (`state.ts`), and a target missed in two periods running is written as one `target-missed` signal (`../board-signals/store.ts`), which `needs_attention` lists. The source replaces its whole list at each
 * read, so a target met in the next period clears its signal.
 *
 * A WEEK WITH NO READING IS NOT A FAILURE THE BOARD CAN ATTRIBUTE: no artifact, or a code host that cannot be asked, sends nothing and logs nothing (the project's own red run is the signal). A reading that is not valid is ONE LOG
 * LINE naming where it came from and why, said once while the board runs since the same artifact is read at each read until it expires, and is left out: a half-read table is worse than none.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { servedRepositories } from "../workflow-startups/sweep.ts";
import { announceReadings, readingKey } from "./announce.ts";
import { parseReadingText, periodStart, type Reading, READING_ARTIFACT, READING_FILE, READINGS_DIRECTORY } from "./reading.ts";
import { loadReadings, recordReading, repeatedMisses, saveReadings } from "./state.ts";
import type { ReadingsRecord } from "./state.types.ts";
import type { ArtifactHost, CheckoutLoader, QueuedFile, ReadingFromOptions, ReadingReads, SayLine } from "./sweep.types.ts";

/** How often the readings are read: a week's reading is told within the hour it is published, and the code host is asked once for each repository each time. */
export const READ_EVERY_MS = 60 * 60 * 1000;
/** How far ahead of the board's clock a reading's period may start: a day, for a project in a later time zone. */
export const MAX_AHEAD_MS = 24 * 60 * 60 * 1000;

/** When each board last read its readings to the end: in memory, so a restarted board reads at its first refresh. */
const lastRead = new WeakMap<PoolContext, number>();
/** The ledger keys each board has told already, in memory: an hour's read tells only what is not in it, so the provider is built and the ledger read only when a reading is new. A restarted board asks once, and the ledger dedupes. */
const told = new WeakMap<PoolContext, Set<string>>();
/** The lines each board has said about a reading that is not valid, in memory: the same artifact is read at each read until it expires, and is said once. */
const leftOut = new WeakMap<PoolContext, Set<string>>();
/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/**
 * Write the readings signals of `ctx`'s board, when a read is due and none is under way, as `reads` says. A read that fails as a whole (the repositories could not be listed, the record could not be written) rejects, which the
 * board-signals sweep logs, and is tried again at the next refresh.
 * @param context the board whose readings are read
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
export async function syncReadings(context: PoolContext, reads: ReadingReads = defaultReads): Promise<void> {
  if (running.has(context) || !isDue(lastRead.get(context), context.now())) return;
  running.add(context);
  await readAllWhileRunning(context, reads);
}

/**
 * One read of `ctx`'s board, with the board marked as running for as long as it takes, even when the read fails.
 * @param context the board whose readings are read
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
async function readAllWhileRunning(context: PoolContext, reads: ReadingReads): Promise<void> {
  try {
    await readAll(context, reads);
  } finally {
    running.delete(context);
  }
}

/** Whether a read is due at `now`, the last one having ended its read at `last` (ms, or undefined for none since the board started). PURE. */
const isDue = (last: number | undefined, now: number): boolean => last === undefined || now - last >= READ_EVERY_MS;

/**
 * One read of every reading of `ctx`'s board, through `reads`: each told, the record and the signals written from it, and the time of the read kept.
 * @param context the board whose readings are read
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
async function readAll(context: PoolContext, reads: ReadingReads): Promise<void> {
  const at = context.now();
  const readings = await readingsOf(context, reads);
  await tellNew(readings, context, reads);
  const { stateDir: stateDirectory } = context.settings;
  const before = recordOrNone(stateDirectory, reads.say);
  if (readings.length > 0 || Object.keys(before).length > 0) writeRecord(stateDirectory, seenAll(before, readings), at);
  lastRead.set(context, at);
}

/** `record` with each of `readings` seen in order, as {@link recordReading} sees each one. PURE. */
function seenAll(record: ReadingsRecord, readings: readonly Reading[]): ReadingsRecord {
  let next = record;
  for (const reading of readings) next = recordReading(next, reading);
  return next;
}

/** Keep `record` in `stateDirectory`, and write the signals it gives at `at`. A board that has never had a reading writes neither, so it never gains the source's key. */
function writeRecord(stateDirectory: string, record: ReadingsRecord, at: number): void {
  saveReadings(stateDirectory, record);
  setSignals(stateDirectory, "readings", repeatedMisses(record, at));
}

/**
 * Tell the chairman those of `readings` that `ctx`'s board has not told, through `reads`, and keep which are told.
 * @param readings the readings read this time
 * @param context the board whose readings are told
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
async function tellNew(readings: readonly Reading[], context: PoolContext, reads: ReadingReads): Promise<void> {
  const kept = told.get(context) ?? new Set<string>();
  told.set(context, kept);
  const fresh = readings.filter((reading) => !kept.has(readingKey(reading)));
  const tellNow = await reads.announce(latestFirst(fresh), context);
  for (const key of tellNow) kept.add(key);
}

/** `readings`, which are oldest first, as they are told: the latest of each name, then the older ones, newest first. The messenger sends only a few at once, so what is waiting from before must not delay the latest. PURE. */
function latestFirst(readings: readonly Reading[]): Reading[] {
  const newestFirst = readings.toReversed();
  const isLatest = (reading: Reading): boolean => newestFirst.find((each) => each.name === reading.name) === reading;
  return [...newestFirst.filter(isLatest), ...newestFirst.filter((reading) => !isLatest(reading))];
}

/** The record in `stateDirectory`; a file that cannot be read is said through `say` and read as none, because one the sweep cannot read would stop every reading being told until someone mended it, and the next write replaces it. */
function recordOrNone(stateDirectory: string, say: SayLine): ReadingsRecord {
  try {
    return loadReadings(stateDirectory);
  } catch (error) {
    say(`readings: the record of the readings seen could not be read, so it starts again: ${messageOf(error)}`);
    return {};
  }
}

/**
 * The valid readings of `ctx`'s board that `reads` finds, oldest period first, one for each name and period: those queued on the host, then each served repository's artifacts. A reading that is not valid is said and left out.
 * @param context the board whose readings are read
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
async function readingsOf(context: PoolContext, reads: ReadingReads): Promise<Reading[]> {
  const sources = [...reads.queued(context.settings.stateDir), ...(await artifactsOf(context, reads))];
  const found = sources.flatMap((source) => readingFrom(source, { say: sayingOnce(context, reads.say), now: context.now() }));
  return oneForEach(found).toSorted((first, second) => first.period.localeCompare(second.period) || first.name.localeCompare(second.name));
}

/**
 * `say`, but each line only the first time the board of `ctx` says it.
 * @param context the board that says the line
 * @param say the function that says a line
 */
function sayingOnce(context: PoolContext, say: SayLine): SayLine {
  const said = leftOut.get(context) ?? new Set<string>();
  leftOut.set(context, said);
  return (line) => {
    if (said.has(line)) return;
    said.add(line);
    say(line);
  };
}

/** The reading in `source`, as a list of one, or none when its `text` is null or is not valid, which is said through `say`; `now` is the clock the period is held to. */
function readingFrom({ source, text }: QueuedFile, { say, now }: ReadingFromOptions): Reading[] {
  if (text === null) return [];
  const parsed = parseReadingText(text);
  const problem = parsed.ok ? problemWithAge(parsed.reading, now) : parsed.reason;
  if (problem !== null) say(`readings: ${source} is not a valid reading, so it is left out: ${problem}`);
  return problem === null && parsed.ok ? [parsed.reading] : [];
}

/** What is wrong with the `period` of a reading at `now`: one that starts more than {@link MAX_AHEAD_MS} ahead is a typo that would shadow every real reading after it. PURE. */
const problemWithAge = ({ period }: Reading, now: number): string | null =>
  (periodStart(period) ?? 0) > now + MAX_AHEAD_MS ? `period ${period} is in the future, and a period is read only up to a day ahead` : null;

/** `readings` with the first of each name and period, so a reading both queued and published is told once. PURE. */
function oneForEach(readings: readonly Reading[]): Reading[] {
  const first = new Map<string, Reading>();
  for (const reading of readings) if (!first.has(`${reading.name}\t${reading.period}`)) first.set(`${reading.name}\t${reading.period}`, reading);
  return first.values().toArray();
}

/**
 * The `board-reading` artifacts of each repository that `reads` lists as served, one repository after another, each repository's newest first; none when the code host of `ctx` cannot read artifacts.
 * @param context the board whose artifacts are read
 * @param reads what the sweep reads beside the code host, and where it says a line
 */
async function artifactsOf(context: PoolContext, reads: ReadingReads): Promise<QueuedFile[]> {
  const { codeHost } = context;
  if (!canReadArtifacts(codeHost)) return [];
  const found: QueuedFile[] = [];
  const repositories = await reads.repositories(context);
  for (const repository of repositories) found.push(...(await artifactsIn(codeHost, repository)));
  return found;
}

/** Whether `codeHost` reads artifacts at all: every recent one, or the newest alone. PURE. */
const canReadArtifacts = (codeHost: CodeHost): codeHost is ArtifactHost => hasFeatures(codeHost, "readArtifactFiles") || hasFeatures(codeHost, "readArtifactFile");

/**
 * The `board-reading` artifacts of `repository`, each as a source named for a log line: every recent one, or the newest alone for a `codeHost` that reads no more; none when there is none or the host could not be asked.
 * @param codeHost the code host the artifacts are read from
 * @param repository the repository whose artifacts are read, as `owner/name`
 */
async function artifactsIn(codeHost: ArtifactHost, repository: string): Promise<QueuedFile[]> {
  const named = `${repository}'s ${READING_ARTIFACT} artifact`;
  if (!hasFeatures(codeHost, "readArtifactFiles")) {
    const file = await orNull(codeHost.readArtifactFile(repository, READING_ARTIFACT, READING_FILE));
    return file === null ? [] : [{ source: named, text: file.text }];
  }
  const files = await orNull(codeHost.readArtifactFiles(repository, READING_ARTIFACT, READING_FILE));
  return (files ?? []).map(({ text, createdAt }) => ({ source: `${named} of ${createdAt}`, text }));
}

/** `promise`'s value, or null when it rejects. */
async function orNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

/** The `*.json` files in `<stateDirectory>/readings/` of the board's `stateDirectory`, by name; none when the directory is not there. A file that cannot be read has a null text, and is left out without a line, as an artifact that is not there is. */
export function queuedFiles(stateDirectory: string): readonly QueuedFile[] {
  const directory = join(stateDirectory, READINGS_DIRECTORY);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.endsWith(".json")).toSorted(compareCodeUnits).map((name) => ({ source: join(directory, name), text: readOrNull(join(directory, name)) }));
}

/** The text of the file at `path`, or null when it cannot be read. */
function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * Tell the chairman `readings` through the messenger the board's project declares, with the checkout it names, and `ctx`'s clock. Nothing is loaded for no readings.
 * @param readings the readings to tell
 * @param context the board whose readings are told
 */
async function announceThroughHost(readings: readonly Reading[], context: PoolContext): Promise<ReadonlySet<string>> {
  if (readings.length === 0) return new Set();
  return announceReadings(readings, { checkout: await projectCheckout(() => import("../../project/project-config.ts")), now: context.now, say: log });
}

/**
 * The checkout of the board's project, `HOME_CHECKOUT` of project-config, which resolves it when it is first loaded and THROWS on a host that declares no project. Such a host has no messaging declaration to read, so its checkout is
 * none (an empty text) and its readings are still judged: needs-attention does not depend on Telegram. `load` loads project-config.
 */
export async function projectCheckout(load: CheckoutLoader): Promise<string> {
  try {
    const { HOME_CHECKOUT } = await load();
    return HOME_CHECKOUT;
  } catch {
    return "";
  }
}

const defaultReads: ReadingReads = { repositories: servedRepositories, queued: queuedFiles, announce: announceThroughHost, say: log };
