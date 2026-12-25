// @ts-check
/**
 * The core (`holdingsOf`, `advance`, `topBlocker`) does no file I/O. Every effect of `blockingImpactTick` (the record file, the ledger, the row comment) goes through a seam, so a test reaches no network and no host state.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { advanceDeadlocks, deadlockKey, deadlockLine, deadlocksOf, type BrokenDeadlock, type Deadlock, type DeadlockEpisode, type DeadlockMove, type Shelving, type Sighting } from "./readings/b4-cycle.ts";
import { FAILURE_LEDGER_FILE, recordFailure } from "./failures/failure-ledger.ts";
import { attempt } from "./lib/attempt.ts";
import { refOfShelving, rowKey, TOUCHED_FILES } from "./blocking-impact/shelving-references.ts";
import type { Held, Ref, Resolver, Shelved, Waits } from "./blocking-impact/shelving-references.types.ts";
import { BLOCKING_MIN_MINUTES, deadlockRowComment, escalationRowComment, rowComment, rowList } from "./blocking-impact/gate-messages.ts";
import type { Incident, PullRequestState } from "./blocking-impact/gate-messages.types.ts";
import { deadlockOrder, episodeRef, escalationOrder, minutesSince, wakeOrder } from "./blocking-impact/gate-orders.ts";
import type { BlockingOrder } from "./blocking-impact/gate-orders.types.ts";
export { BLOCKING_ESCALATION_SESSION, BLOCKING_MIN_MINUTES, DEADLOCK_ESCALATION_SESSION, deadlockEscalationText, deadlockRowComment, deadlockWakeText, escalationRowComment, escalationText, rowComment, wakeText } from "./blocking-impact/gate-messages.ts";
export type { Incident, PullRequestState } from "./blocking-impact/gate-messages.types.ts";
export { deadlockOrder, episodeRef, escalationOrder, wakeOrder } from "./blocking-impact/gate-orders.ts";
export type { BlockingOrder } from "./blocking-impact/gate-orders.types.ts";
export { heldRefOf, resolverOf } from "./blocking-impact/shelving-references.ts";
export type { Held, Ref, Resolver, Shelved, Waits } from "./blocking-impact/shelving-references.types.ts";

export const BLOCKING_MIN_ROWS = 5;
/** The failure-ledger class key (`FAILURE_KINDS` is the closed list of the first move; this is the third fix's own key, read by `class-repeat` as any ledger key is). */
export const LOCK_GRIDLOCK_KIND = "lock-gridlock";
/** The ledger class key of a cycle the gate escalated (agent-org#5009): a pull request waiting on a row B4 shelves because of that pull request. Not seeded in `FAILURE_KINDS`, for `LOCK_GRIDLOCK_KIND`'s reason. */
export const B4_DEADLOCK_KIND = "b4-deadlock";
/** How long a fired episode may stand before the escalation goes: the 30 that fired it plus 30 for the holder to act on the wake (agent-org#1426). */
export const BLOCKING_ESCALATE_MINUTES = 60;
/** The record's file name in the state directory. */
export const BLOCKING_FILE = "blocking-impact.json";
/** The tick runs every two minutes; a gap beyond this is a break in observation, not a long shelving. */
export const MAX_TICK_GAP_MS = 10 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
const DAY_MS = 24 * 60 * MS_PER_MINUTE;

/**
 * One holder's shelving at one tick: the shelved rows, and the held rows that shelve them. `heldIn` is the keyed tracker the held rows are in (absent for the home tracker's), which is where a row
 * write goes; `null` when one holder's held rows are in two trackers, whose bare numbers a row write cannot tell apart, so none is made.
 */
export type Holding = { rows: number[]; heldRows: number[]; heldIn?: string | null };
/** `escalated` is the episode's product-manager order (agent-org#1426), absent in a record written before it, which reads as `false`. */
export type Episode = { since: number; rows: number[]; heldRows: number[]; fired: boolean; escalated?: boolean; heldIn?: string | null };
/** `minutes` is the time since the previous tick that this sample stands for, so a sample's row-minutes are `rows * minutes`. */
export type Sample = { at: number; holder: string; row: number | null; rows: number; minutes: number };
/**
 * `holdings` is the LAST tick's count for every holder, below the incident threshold too, so a wake can say what a claim blocks (#4605); absent in a record written before that.
 * `deadlocks` are the cycles the last tick read, and `brokenDeadlocks` the ones it stopped reading in the last 24 hours (agent-org#5009); both absent when there are none.
 */
export type BlockingRecord = {
  at: number; episodes: Record<string, Episode>; samples: Sample[]; holdings?: Record<string, Holding>;
  deadlocks?: Record<string, DeadlockEpisode>; brokenDeadlocks?: (BrokenDeadlock & { at: number })[];
};
export type TopBlocker = { holder: string; row: number | null; rows: number; minutes: number; rowMinutes: number };

/**
 * THE DAILY PASS'S LINE: the holder with the most ROW-MINUTES (rows shelved times minutes shelved) in the 24 hours to `now`, with the row it holds, the most rows it shelved at a
 * tick and the minutes it shelved anything. `null` when nothing was shelved behind anyone in the window (which is a reading, and the caller says so).
 * @param record the blocking record, with its samples
 * @param now the time the daily pass runs at, in ms
 */
export function topBlocker(record: BlockingRecord, now: number): TopBlocker | null {
  const byHolder = new Map<string, TopBlocker>();
  for (const sample of record.samples.filter((s) => s.at > now - DAY_MS && s.at <= now).sort((a, b) => a.at - b.at)) {
    const prior = byHolder.get(sample.holder);
    byHolder.set(sample.holder, {
      holder: sample.holder, row: sample.row ?? prior?.row ?? null, rows: Math.max(prior?.rows ?? 0, sample.rows),
      minutes: (prior?.minutes ?? 0) + sample.minutes, rowMinutes: (prior?.rowMinutes ?? 0) + sample.rows * sample.minutes,
    });
  }
  const ranked = [...byHolder.values()].sort((a, b) => b.rowMinutes - a.rowMinutes || a.holder.localeCompare(b.holder));
  return ranked[0] ?? null;
}

/** What the daily pass counts: the cycles read in the window, and how long each stood. `minutes` of a standing one is its age at `now`. */
export type DeadlockSummary = { found: number; standing: { key: string; minutes: number }[]; broken: { key: string; minutes: number; escalated: boolean }[] };

/**
 * THE DAILY PASS'S COUNT (agent-org#5009): cycles broken in the 24 hours to `now` with how long each stood, and the ones still standing. A record with neither is `found: 0`, which is a reading.
 * @param record the blocking record
 * @param now the time the pass runs at, in ms
 */
export function deadlockSummary(record: BlockingRecord, now: number): DeadlockSummary {
  const standing = Object.entries(record.deadlocks ?? {}).map(([key, e]) => ({ key, minutes: minutesSince(e.since, now) }));
  const broken = (record.brokenDeadlocks ?? []).filter((b) => b.at > now - DAY_MS && b.at <= now).map(({ key, minutes, escalated }) => ({ key, minutes, escalated }));
  return { found: standing.length + broken.length, standing, broken };
}

export type BlockingIo = {
  read?: (path: string) => string; write?: (path: string, text: string) => void;
  /** `repo` is the keyed tracker the row is in; absent for the home tracker's. */
  comment?: (row: number, body: string, repo?: string) => void; record?: typeof recordFailure; log?: (line: string) => void;
};

const readText = (path: string) => readFileSync(path, "utf8");
const logToStderr = (line: string) => process.stderr.write(`${line}\n`);
const firstLine = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n")[0].slice(0, 160);

/**
 * THE ONE CALL THE GATE MAKES. Sums this tick's `blocked` per holder, advances the record in `stateDir`, and for each incident newly due records it, writes the held rows and
 * returns the holder's wake order. Never throws. A record that could not be WRITTEN raises the incident's ledger event and order (the wake and the ledger de-duplicate by key) but
 * writes no row comment, which would otherwise be repeated every tick. A circular wait (agent-org#5009) is the other way: with no record there is no "second tick", so it makes no order at all and says so. An escalation is made only when the record that says it was made is kept, since otherwise the next tick would make it again.
 * @param given the tick's inputs and its seams
 * @param given.blocked the shelvings this tick
 * @param given.resolve the resolver of a shelving's reference
 * @param given.stateDir the directory holding the record and the ledger
 * @param given.now the time of this tick, in ms
 * @param given.seams the effects, each optional: `read`, `write`, `comment`, `record` and `log`
 */
export function blockingImpactTick({ blocked, resolve, stateDir, now, ...seams }: { blocked: Shelved[]; resolve: Resolver; stateDir: string; now: number } & BlockingIo): BlockingOrder[] {
  const io: Required<BlockingIo> = { read: readText, write: writeAtomic, comment: () => {}, record: recordFailure, log: logToStderr, ...seams };
  try {
    return tickOrders({ blocked, resolve, stateDir, now, io });
  } catch (cause) {
    io.log(`blocking-impact: this tick's count was not made (${firstLine(cause)})`);
    return [];
  }
}

type TickInput = { blocked: Shelved[]; resolve: Resolver; stateDir: string; now: number; io: Required<BlockingIo> };

type TickStep = { incidents: Incident[]; escalations: Incident[]; moves: DeadlockMove[]; kept: boolean };

function tickOrders(input: TickInput): BlockingOrder[] {
  const step = advanceTick(input);
  const orders = raiseIncidents({ incidents: step.incidents, kept: step.kept, stateDir: input.stateDir, now: input.now, io: input.io });
  if (step.kept) return [...orders, ...raiseKeptOrders({ ...input, escalations: step.escalations, moves: step.moves })];
  if (step.moves.length > 0) input.io.log("blocking-impact: no circular-wait order was made this tick: the record was not kept, so the same cycle would be put to its holder afresh on every tick");
  return orders;
}

function advanceTick({ blocked, resolve, stateDir, now, io }: TickInput): TickStep {
  const path = `${stateDir}/${BLOCKING_FILE}`;
  const sightings = sightingsAmong(blocked, resolve);
  const { holdings, unattributed } = holdingsOf(blocked, resolve, new Set(sightings.map((d) => rowKey(d.shelved, d.repo))));
  const previous = previousRecord(path, io);
  const { record, incidents, escalations } = advance(previous, { now, holdings });
  const cycles = advanceDeadlocks(previousDeadlocks(previous, now), sightings, now);
  logTickReadings({ sightings, holdings, unattributed, episodes: record.episodes, io });
  const kept = persisted(path, withDeadlocks(record, cycles, { previous, now }), io);
  return { incidents, escalations, moves: cycles.moves, kept };
}

function logTickReadings({ sightings, holdings, unattributed, episodes, io }: { sightings: Sighting[]; holdings: Map<string, Holding>; unattributed: number; episodes: Record<string, Episode>; io: Required<BlockingIo> }): void {
  for (const deadlock of sightings) io.log(deadlockLine(deadlock));
  for (const line of holdingLines(holdings, { episodes, unattributed })) io.log(line);
}

function raiseIncidents({ incidents, kept, stateDir, now, io }: { incidents: Incident[]; kept: boolean; stateDir: string; now: number; io: Required<BlockingIo> }): BlockingOrder[] {
  const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
  return incidents.map((incident) => raise(incident, { logPath, now, io: kept ? io : { ...io, comment: () => {} } }));
}

function raiseKeptOrders({ blocked, resolve, stateDir, now, io, escalations, moves }: TickInput & { escalations: Incident[]; moves: DeadlockMove[] }): BlockingOrder[] {
  const pullRequests = pullRequestsOf(blocked, resolve);
  const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
  return [...escalations.map((incident) => raiseEscalation(incident, { io, pullRequest: pullRequests.get(incident.holder) })), ...moves.map((move) => raiseDeadlock(move, { logPath, now, io }))];
}

/**
 * The pull request each holder shelves behind, read from its shelvings (`prOf`), with its review decision. The first shelving of a holder that names one is the one kept.
 * @param blocked the shelvings of this tick
 * @param resolve the resolver of the shelvings' references
 */
function pullRequestsOf(blocked: Shelved[], resolve: Resolver): Map<string, PullRequestState> {
  const found = new Map<string, PullRequestState>();
  const { waits } = resolve;
  if (waits === undefined) return found;
  for (const shelving of blocked) {
    const held = heldOfShelving(shelving, resolve);
    if (held !== null && !found.has(held.holder)) addClosingPr(found, held, waits);
  }
  return found;
}

function heldOfShelving(shelving: Shelved, resolve: Resolver): Held | null {
  const ref = refOfShelving(shelving);
  return ref === null ? null : resolve(ref);
}

function addClosingPr(found: Map<string, PullRequestState>, held: Held, waits: Waits): void {
  if (held.row === null) return;
  const pullRequest = waits.closingPrOf(held.row, held.holder, held.repo);
  if (pullRequest !== null) found.set(held.holder, pullRequest);
}

/**
 * Raise an escalation (agent-org#1426): the row writes and the product-manager order. No ledger event, which would count as another occurrence of the class.
 * @param incident the episode being escalated
 * @param given the seams and the holder's pull request
 * @param given.io the seams the row writes go through
 * @param given.pullRequest the holder's open pull request, when one is read
 */
function raiseEscalation(incident: Incident, { io, pullRequest }: { io: Required<BlockingIo>; pullRequest: PullRequestState | undefined }): BlockingOrder {
  writeHeldRows(incident, escalationRowComment(incident), io);
  return escalationOrder(incident, pullRequest);
}

/**
 * The row write on each held row of an incident or an escalation, in the tracker the held rows are in. A refusal is reported and stops nothing.
 * @param incident the episode whose held rows are written
 * @param body the comment written on each row
 * @param io the seams the row write goes through
 */
function writeHeldRows(incident: Incident, body: string, io: Required<BlockingIo>) {
  const { heldIn } = incident;
  for (const row of heldIn === null ? [] : incident.heldRows) {
    const written = attempt(() => io.comment(row, body, heldIn ?? undefined));
    if (!written.ok) io.log(`blocking-impact: the row write on #${row} was refused (${firstLine(written.error)})`);
  }
}

/**
 * Raise an incident: the ledger event, the row writes, and the wake order. Each effect reports its own refusal and none stops the others.
 * @param incident the episode that is due
 * @param given the ledger path, the time and the seams
 * @param given.logPath the failure ledger's file
 * @param given.now the time of this tick, in ms
 * @param given.io the seams the effects go through
 */
function raise(incident: Incident, { logPath, now, io }: { logPath: string; now: number; io: Required<BlockingIo> }): BlockingOrder {
  io.record({ logPath, classKey: LOCK_GRIDLOCK_KIND, ref: episodeRef(incident), now, report: io.log });
  writeHeldRows(incident, rowComment(incident), io);
  return wakeOrder(incident);
}

/**
 * @param path the record's file in the state directory
 * @param given the read and log seams
 * @param given.read reads the record's text
 * @param given.log reports a record that cannot be read
 * @returns the previous record, or `null` for none or one that cannot be read; an unreadable one is REPORTED, so a corrupt file is not mistaken for a first tick
 */
function previousRecord(path: string, { read, log }: Required<Pick<BlockingIo, "read" | "log">>): BlockingRecord | null {
  try {
    return parseRecord(read(path));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code !== "ENOENT") log(`blocking-impact: ${path} could not be read (${firstLine(cause)}); every episode starts afresh`);
    return null;
  }
}

/**
 * @param text the record file's text
 * @returns the record; throws for text that is not one (the caller tells an absent file, ENOENT, from a corrupt one)
 */
export function parseRecord(text: string): BlockingRecord {
  const parsed = JSON.parse(text);
  const isMalformed = typeof parsed?.at !== "number" || typeof parsed.episodes !== "object" || parsed.episodes === null || !Array.isArray(parsed.samples);
  if (isMalformed) {
    throw new Error(`${BLOCKING_FILE} is not a blocking record: ${text.slice(0, 120)}`);
  }
  return parsed as BlockingRecord;
}
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/**
 * The one line per holder a tick logs, so `work:tick` prints each holder's shelved count (the row's Done-when 2).
 * @param holdings the shelved rows of each holder
 * @param given the open episodes and the count nobody holds
 * @param given.episodes the open episodes, by holder
 * @param given.unattributed the shelvings nobody is known to hold
 */
export function holdingLines(holdings: Map<string, Holding>, { episodes, unattributed }: { episodes: Record<string, Episode>; unattributed: number }): string[] {
  const lines = [...holdings].map(([holder, h]) => `blocking-impact: ${holder} shelves ${h.rows.length} rows${h.heldRows.length > 0 ? ` behind ${rowList(h.heldRows)}` : ""}: ${rowList(h.rows)}${episodes[holder] ? " (episode open)" : ""}`);
  return unattributed > 0 ? [...lines, `blocking-impact: ${unattributed} B4 shelvings name a row or pull request nobody is known to hold`] : lines;
}

type Due = { incidents: Incident[]; escalations: Incident[] };

/**
 * ONE TICK: the next record, the incidents newly due, and the escalations newly due. An incident is due the first tick an episode has lasted `BLOCKING_MIN_MINUTES`, and not again until the episode has
 * ended and a new one has lasted as long. An escalation (agent-org#1426) is due the first tick a FIRED episode has lasted `BLOCKING_ESCALATE_MINUTES`, once per episode: the holder was woken and the
 * shelving still stands. `samples` accrue for EVERY holder shelving anything, below the incident threshold too, so the daily top blocker is not limited to
 * holders that were ever an incident; they are kept for 24 hours.
 * @param previous `null` for a record nobody could read, which starts every episode afresh
 * @param given the tick's time and each holder's count
 * @param given.now the time of this tick, in ms
 * @param given.holdings each holder's count this tick
 */
export function advance(previous: BlockingRecord | null, { now, holdings }: { now: number; holdings: Map<string, Holding> }): { record: BlockingRecord; incidents: Incident[]; escalations: Incident[] } {
  const continuous = previous !== null && now >= previous.at && now - previous.at <= MAX_TICK_GAP_MS;
  const episodes = nextEpisodes(previous, { now, holdings, continuous });
  const due: Due = { incidents: [], escalations: [] };
  for (const [holder, episode] of Object.entries(episodes)) episodes[holder] = dueEpisode({ holder, episode, now }, due);
  const minutes = previous !== null && continuous ? (now - previous.at) / MS_PER_MINUTE : 0;
  const fresh: Sample[] = minutes === 0 ? [] : [...holdings].map(([holder, holding]) => ({ at: now, holder, row: holding.heldRows[0] ?? null, rows: holding.rows.length, minutes }));
  const kept = (previous?.samples ?? []).filter((sample) => sample.at > now - DAY_MS);
  return { record: { at: now, episodes, samples: [...kept, ...fresh], holdings: Object.fromEntries(holdings) }, incidents: due.incidents, escalations: due.escalations };
}

function dueEpisode({ holder, episode, now }: { holder: string; episode: Episode; now: number }, due: Due): Episode {
  const incident: Incident = { holder, since: episode.since, minutes: Math.floor((now - episode.since) / MS_PER_MINUTE), rows: episode.rows, heldRows: episode.heldRows, ...(episode.heldIn === undefined ? {} : { heldIn: episode.heldIn }) };
  if (!episode.fired && now - episode.since >= BLOCKING_MIN_MINUTES * MS_PER_MINUTE) {
    due.incidents.push(incident);
    return { ...episode, fired: true };
  }
  if (episode.fired && !episode.escalated && now - episode.since >= BLOCKING_ESCALATE_MINUTES * MS_PER_MINUTE) {
    due.escalations.push(incident);
    return { ...episode, escalated: true };
  }
  return episode;
}

/**
 * The episodes that carry on from the previous tick, and the new ones. Fired episodes stay fired for as long as they last. A gap longer than `MAX_TICK_GAP_MS` starts every episode afresh: minutes nobody observed are not counted as shelved, so an incident never rests on a guess.
 * @param previous the record of the last tick, or `null`
 * @param given the tick's time, holdings and whether it follows on from the last
 * @param given.now the time of this tick, in ms
 * @param given.holdings each holder's count this tick
 * @param given.continuous whether the last tick was recent enough to carry episodes on
 */
function nextEpisodes(previous: BlockingRecord | null, { now, holdings, continuous }: { now: number; holdings: Map<string, Holding>; continuous: boolean }): Record<string, Episode> {
  const episodes: Record<string, Episode> = {};
  for (const [holder, holding] of holdings) {
    if (holding.rows.length >= BLOCKING_MIN_ROWS) episodes[holder] = continuingEpisode(holding, continuous ? previous?.episodes[holder] : undefined, now);
  }
  return episodes;
}

function continuingEpisode(holding: Holding, prior: Episode | undefined, now: number): Episode {
  return { since: prior?.since ?? now, rows: holding.rows, heldRows: holding.heldRows, fired: prior?.fired ?? false, escalated: prior?.escalated ?? false, ...(holding.heldIn === undefined ? {} : { heldIn: holding.heldIn }) };
}

/**
 * Per holder, the rows the gate shelves behind it THIS tick. A shelving whose reason names no held thing, or names one nobody is known to hold, belongs to no holder and is
 * COUNTED in `unattributed` rather than dropped, so a resolver that cannot place anything shows as a number and not as an empty gridlock. `named` is the shelved rows another line already
 * names (a DEADLOCK, #4625, as `rowKey` strings), which are not counted again as unattributed.
 * A shelving of a keyed tracker's row (`repo`) is a row of that tracker: the holdings are per holder across trackers, and `rows` are the shelved rows' numbers in their own trackers.
 * @param blocked the shelvings of this tick
 * @param resolve turns a reference into the held row or pull request, or `null`
 * @param named the shelved rows another line already names, as `rowKey` strings
 */
export function holdingsOf(blocked: Shelved[], resolve: (ref: Ref) => Held | null, named: ReadonlySet<number | string> = new Set()): { holdings: Map<string, Holding>; unattributed: number } {
  const holdings = new Map<string, Holding>();
  let unattributed = 0;
  for (const shelving of blocked) unattributed += holdOne({ shelving, resolve, named, holdings });
  return { holdings, unattributed };
}

function holdOne({ shelving, resolve, named, holdings }: { shelving: Shelved; resolve: (ref: Ref) => Held | null; named: ReadonlySet<number | string>; holdings: Map<string, Holding> }): number {
  const ref = refOfShelving(shelving);
  const held = ref === null ? null : resolve(ref);
  if (held === null) return ref !== null && !named.has(rowKey(shelving.number, shelving.repo)) ? 1 : 0;
  holdings.set(held.holder, holdingAfter(holdings.get(held.holder), shelving.number, held));
  return 0;
}

/** The holding `held`'s holder ends with after `number` is shelved onto `prior`: the holder's rows so far plus `number`, its held row once, and `heldIn` where the prior holding named no other repo. */
function holdingAfter(prior: Holding | undefined, number: number, held: Held): Holding {
  const heldIn = prior === undefined || prior.heldIn === held.repo ? held.repo : null;
  const heldRows = prior?.heldRows ?? [];
  return {
    rows: [...(prior?.rows ?? []), number].sort((a, b) => a - b),
    heldRows: held.row === null || heldRows.includes(held.row) ? heldRows : [...heldRows, held.row].sort((a, b) => a - b),
    ...(heldIn === undefined ? {} : { heldIn }),
  };
}

/**
 * THE CYCLES THIS TICK, EACH WITH WHO TO PUT IT TO: `deadlocksAmong`'s, plus the session holding the pull request that shelves (`null` when the resolver knows none) and the overlap B4 named, which is
 * what the holder is told to narrow away.
 * @param blocked the shelvings of this tick
 * @param resolve the resolver of the shelvings' references
 */
export function sightingsAmong(blocked: Shelved[], resolve: Resolver): Sighting[] {
  return deadlocksAmong(blocked, resolve).map((deadlock) => {
    const shelving = blocked.find((b) => b.number === deadlock.shelved && b.repo === deadlock.repo);
    const ref = shelving === undefined ? null : refOfShelving(shelving);
    const files = shelving === undefined ? undefined : TOUCHED_FILES.exec(shelving.reason)?.[1];
    return { ...deadlock, holder: ref === null ? null : (resolve(ref)?.holder ?? null), ...(files === undefined ? {} : { files }) };
  });
}

/**
 * THE DEADLOCKS AMONG THIS TICK'S SHELVINGS (#4625): a row shelved by a pull request that closes a row waiting on it. A shelving whose reason names no open pull request the resolver can read (a
 * claimed row, a template gap, a pull request outside the open list) is not one, because no path was read. Each tracker's shelvings are walked over THAT tracker's `blockedBy` edges, so two
 * trackers' row numbers never meet; a keyed one's deadlock carries its `repo`. The wait is the rows' native `blockedBy` edge, which a worker's declared block writes once agent-org#921 ships.
 * @param blocked the shelvings of this tick
 * @param resolve the resolver of the shelvings' references
 */
export function deadlocksAmong(blocked: Shelved[], resolve: Resolver): (Deadlock & { repo?: string })[] {
  const waits = resolve.waits;
  if (waits === undefined) return [];
  const byTracker = new Map<string | undefined, Shelving[]>();
  for (const shelving of blocked) {
    const named = namedPrOf(shelving, waits);
    if (named !== null) byTracker.set(shelving.repo, [...(byTracker.get(shelving.repo) ?? []), { shelved: shelving.number, ...named }]);
  }
  return [...byTracker].flatMap(([repo, shelvings]) => deadlocksOf(shelvings, (row) => waits.blockersOf(row, repo))
    .map((deadlock) => (repo === undefined ? deadlock : { ...deadlock, repo })));
}

function namedPrOf(shelving: Shelved, waits: Waits): { pr: string; closes: number[] } | null {
  const ref = refOfShelving(shelving);
  return ref === null ? null : waits.prOf(ref);
}

/**
 * The cycles the last tick read, or none when the tick before this one is older than a gap in observation: minutes nobody observed are not counted as a cycle standing.
 * @param previous the record of the last tick, or `null`
 * @param now the time of this tick, in ms
 */
function previousDeadlocks(previous: BlockingRecord | null, now: number): Record<string, DeadlockEpisode> {
  const continuous = previous !== null && now >= previous.at && now - previous.at <= MAX_TICK_GAP_MS;
  return continuous ? previous.deadlocks ?? {} : {};
}

/**
 * The record with this tick's cycles and the broken ones of the last 24 hours added; each key is absent when there is nothing under it, so a record with no cycle is the record it always was.
 * @param record the record this tick wrote
 * @param cycles the cycles this tick read and the ones it stopped reading
 * @param cycles.episodes the cycles this tick read, by key
 * @param cycles.broken the cycles it stopped reading
 * @param given the previous record and the time of this tick
 * @param given.previous the record of the last tick, or `null`
 * @param given.now the time of this tick, in ms
 */
function withDeadlocks(record: BlockingRecord, cycles: { episodes: Record<string, DeadlockEpisode>; broken: BrokenDeadlock[] }, { previous, now }: { previous: BlockingRecord | null; now: number }): BlockingRecord {
  const broken = [...(previous?.brokenDeadlocks ?? []).filter((b) => b.at > now - DAY_MS), ...cycles.broken.map((b) => ({ ...b, at: now }))];
  return { ...record, ...(Object.keys(cycles.episodes).length === 0 ? {} : { deadlocks: cycles.episodes }), ...(broken.length === 0 ? {} : { brokenDeadlocks: broken }) };
}

/**
 * Act on one cycle's move and return its order. A wake is only the order; an escalation is the ledger event, the row write on each of the two rows it names (the closed row and the shelved one,
 * in the tracker the shelved row is in), and the order. Each effect reports its own refusal and none stops the others.
 * @param move the cycle's move this tick
 * @param given the ledger path, the time and the seams
 * @param given.logPath the failure ledger's file
 * @param given.now the time of this tick, in ms
 * @param given.io the seams the effects go through
 */
function raiseDeadlock(move: DeadlockMove, { logPath, now, io }: { logPath: string; now: number; io: Required<BlockingIo> }): BlockingOrder {
  if (move.kind === "escalate") escalateCycle(move, { logPath, now, io });
  return deadlockOrder(move, now);
}

function escalateCycle(move: Extract<DeadlockMove, { kind: "escalate" }>, { logPath, now, io }: { logPath: string; now: number; io: Required<BlockingIo> }): void {
  const { deadlock, since, woke } = move;
  io.record({ logPath, classKey: B4_DEADLOCK_KIND, ref: `${deadlockKey(deadlock)}@${new Date(since).toISOString()}`, now, report: io.log });
  const body = deadlockRowComment(deadlock, { woke, since, minutes: minutesSince(since, now) });
  noteDeadlockRows({ deadlock, body, io });
}

function noteDeadlockRows({ deadlock, body, io }: { deadlock: Sighting; body: string; io: Required<BlockingIo> }): void {
  for (const row of [deadlock.path[0], deadlock.shelved]) {
    const written = attempt(() => io.comment(row, body, deadlock.repo));
    if (!written.ok) io.log(`blocking-impact: the row write on #${row} was refused (${firstLine(written.error)})`);
  }
}

/**
 * @param path the record's file
 * @param record the record to write
 * @param io the seams the write and the log go through
 * @returns whether the record was kept; a refusal is reported
 */
function persisted(path: string, record: BlockingRecord, io: Required<BlockingIo>): boolean {
  try {
    io.write(path, JSON.stringify(record));
    return true;
  } catch (cause) {
    io.log(`blocking-impact: ${path} was not written (${firstLine(cause)}); an open episode will be counted again next tick`);
    return false;
  }
}
