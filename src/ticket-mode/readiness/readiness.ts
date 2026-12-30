// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { askHeadless } from "./headless-claude.ts";
import type { ClaudeBounds } from "./headless-claude.types.ts";
import type { KeptFile, KeptRecords,ReadinessDependencies, ReadinessRecord, ReadinessView, ScoreJob } from "./readiness.types.ts";
import { readinessPrompt } from "./scores/prompt.ts";
import { answerOf, MAX_SCORE,REASON_CHARS } from "./scores/reply.ts";

/** The longest one score may take before its run is cut. */
const READINESS_TIMEOUT_MS = 120_000;

/** The cheap model a ticket is scored with, the most one score may spend, and how long it may take. */
export const READINESS_BOUNDS: ClaudeBounds = { model: "haiku", maxBudgetUsd: 0.1, timeoutMs: READINESS_TIMEOUT_MS };

/**
 * A score under this is low: the page shows its reasons and offers the writer. Nothing reads a score to hold a ticket back from the queue.
 */
export const LOW_READINESS = 60;

/** How many scores are asked of the model at once. */
const READINESS_PARALLEL = 2;

export type Readiness = ReturnType<typeof createReadiness>;

/**
 * The instance's scorer over `stateDirectory`: the cheap model asked through `realExecAsync`, unless `ask` is given (a test's), and a failure said on stderr. It runs under `execFile`, so the board's loop is never held.
 *
 * @param stateDirectory the board's state folder
 * @param ask asks the model a prompt, unless a test gives its own
 */
export function instanceReadiness(stateDirectory: string, ask: ReadinessDependencies["ask"] = askHeadless(realExecAsync, stateDirectory, READINESS_BOUNDS)): Readiness {
  return createReadiness({ stateDir: stateDirectory, ask, now: Date.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * The scorer the board keeps for its life: what it has kept, read once from the file, and the calls under way.
 * The page never waits for the model: a ticket with no score is pending at once, and the page asks again while any is pending.
 * A score is kept by `descriptionHash`, the hash every brief stamps with, so one description is asked at most once; a failed call is kept under the same hash too, so a model that is down costs one call per ticket, not one per page read.
 * Calls are keyed by hash, so one description is never asked twice at once, and an answer for an older description that ends after a newer one's is dropped rather than kept over it.
 * `idle` is a test's way to wait for the background, never the board's.
 *
 * @param dependencies the state folder, the model asked through `ask`, the clock and the log
 */
export function createReadiness(dependencies: ReadinessDependencies) {
  const state: Scorer = { deps: dependencies, store: keptScores(dependencies), asked: new Set<string>(), latest: new Map<string, string>(), waiting: [], settling: new Set<Promise<void>>(), slots: runSlots() };
  return { readinessOf: (ticket: Ticket) => readinessOf(state, ticket), idle: () => idle(state) };
}

type Scorer = {
  deps: ReadinessDependencies;
  store: KeptScores;
  asked: Set<string>;
  latest: Map<string, string>;
  waiting: Ticket[];
  settling: Set<Promise<void>>;
  slots: ReturnType<typeof runSlots>;
};

function runSlots() {
  let running = 0;
  return {
    full: (): boolean => running >= READINESS_PARALLEL,
    take: (): void => { running += 1; },
    free: (): void => { running -= 1; },
  };
}

function readinessOf(state: Scorer, ticket: Ticket): ReadinessView {
  const read = state.store.load();
  if ("unreadable" in read) return { state: "failed", reason: `The kept scores cannot be read: ${read.unreadable}`.slice(0, REASON_CHARS) };
  const hash = descriptionHash(ticket.description);
  const record = read.records.get(ticket.key);
  if (record?.hash === hash) return viewOf(record);
  if (ticket.description.trim() === "") return noDescriptionView(state, ticket, hash);
  state.latest.set(ticket.key, hash);
  askOnce(state, ticket, hash);
  return { state: "pending" };
}

function noDescriptionView(state: Scorer, ticket: Ticket, hash: string): ReadinessView {
  const empty: ReadinessRecord = { hash, at: state.deps.now(), score: 0, reasons: ["The ticket has no description."] };
  keep(state, ticket.key, empty);
  return viewOf(empty);
}

function askOnce(state: Scorer, ticket: Ticket, hash: string): void {
  const pending = `${ticket.key} ${hash}`;
  if (state.asked.has(pending)) return;
  state.asked.add(pending);
  state.waiting.push(ticket);
  drain(state);
}

function keep(state: Scorer, key: string, record: ReadinessRecord): void {
  state.store.loaded().set(key, record);
  writeRecords(state.deps.stateDir, state.store.loaded());
}

function drain(state: Scorer): void {
  for (let ticket = nextTicket(state); ticket !== undefined; ticket = nextTicket(state)) startScore(state, ticket);
}

/** The ticket that has waited longest, taken off the wait of `state`, or undefined when none waits or every slot is taken. */
const nextTicket = (state: Scorer): Ticket | undefined => (state.slots.full() ? undefined : state.waiting.shift());

function startScore(state: Scorer, ticket: Ticket): void {
  const hash = descriptionHash(ticket.description);
  state.slots.take();
  const job: ScoreJob = { ticket, hash, forget: () => state.settling.delete(call) };
  const call = settleScore(state, job);
  state.settling.add(call);
}

/**
 * Scores the ticket of `job`, logs what went wrong, and frees its slot.
 * @param state the scorer whose slots and asked set this scoring uses
 * @param job the ticket being scored, its description's hash, and how it leaves the settling set
 */
async function settleScore(state: Scorer, job: ScoreJob): Promise<void> {
  const { ticket, hash, forget } = job;
  const outcome = await attemptAsync(() => score(state, ticket, hash));
  if (!outcome.ok) state.deps.log(`the readiness of ${ticket.key} could not be kept: ${messageOf(outcome.error)}`);
  state.slots.free();
  state.asked.delete(`${ticket.key} ${hash}`);
  forget();
  drain(state);
}

async function score(state: Scorer, ticket: Ticket, hash: string): Promise<void> {
  const answer = await askModel(state.deps, ticket);
  if (state.latest.get(ticket.key) !== hash) return;
  const scored = answerOf(answer);
  if ("failed" in scored) state.deps.log(`the readiness of ${ticket.key} could not be scored: ${scored.failed}`);
  keep(state, ticket.key, { hash, at: state.deps.now(), ...scored });
}

async function askModel(dependencies: ReadinessDependencies, ticket: Ticket): Promise<ExecResult> {
  try {
    return await dependencies.ask(readinessPrompt(ticket));
  } catch (error) {
    return { status: null, stdout: "", stderr: (error as Error).message };
  }
}

async function idle(state: Scorer): Promise<void> {
  while (state.settling.size > 0) await Promise.all(state.settling);
}

/**
 * A kept record as the page is told it. PURE.
 *
 * @param record a kept record, scored or failed
 */
function viewOf(record: ReadinessRecord): ReadinessView {
  if ("failed" in record) return { state: "failed", reason: record.failed };
  return { state: "scored", score: record.score, reasons: record.reasons, low: record.score < LOW_READINESS };
}

/**
 * The file the scores are kept in.
 *
 * @param stateDirectory the board's state folder
 */
export const readinessPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "readiness.json");

/** Whether `value` is a plain object, as the file's `scores` must be. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `kept` is what the board writes: a plain object with an own `scores` that is a plain object. `{}` and `{ scores: null }` are not. PURE. */
const isHoldingScores = (kept: unknown): kept is KeptFile => isPlainObject(kept) && Object.hasOwn(kept, "scores") && isPlainObject(kept.scores);

/** The fields a scored record has, and a failed one: a record has exactly one of these sets, and nothing else. */
const SCORED_FIELDS = ["at", "hash", "reasons", "score"] as const;

const FAILED_FIELDS = ["at", "failed", "hash"] as const;

/** Whether `value` is a finite number from 0 to {@link MAX_SCORE}. PURE. */
const isScore = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SCORE;

export function writeRecords(stateDirectory: string, records: ReadonlyMap<string, ReadinessRecord>): void {
  const path = readinessPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ scores: Object.fromEntries(records) })}\n`);
}

export class KeptScores {
  readonly #deps: Pick<ReadinessDependencies, "stateDir" | "log">;
  #records: Map<string, ReadinessRecord> | null = null;
  #saidUnreadable: string | null = null;

  constructor(dependencies: Pick<ReadinessDependencies, "stateDir" | "log">) {
    this.#deps = dependencies;
  }

  load(): KeptRecords {
    if (this.#records !== null) return { records: this.#records };
    const read = readRecords(this.#deps.stateDir);
    if ("records" in read) this.#records = read.records;
    else this.#saidUnreadable = reportedUnreadable(this.#deps, this.#saidUnreadable, read.unreadable);
    return read;
  }

  loaded(): Map<string, ReadinessRecord> {
    if (this.#records === null) throw new Error("the readiness scores were kept to before the file was read");
    return this.#records;
  }
}

function reportedUnreadable(dependencies: Pick<ReadinessDependencies, "log">, said: string | null, unreadable: string): string | null {
  if (said === unreadable) return said;
  dependencies.log(`the readiness scores are not used, and none is asked for or written, until the file is put right or removed: ${unreadable}`);
  return unreadable;
}

/**
 * The kept scores, read once; or, while the file cannot be read, why. An unreadable file is read again on the next load (nothing is kept from it), so a file put right is used without a
 * restart, and until then the scorer asks nothing of the model and writes nothing. The unreadable file is said once per reason, not on every page read.
 * `loaded` runs only after `load` has succeeded, since the scorer keeps a score only after a load that succeeded.
 *
 * @param dependencies the state folder the scores are kept in, and the log
 */
export function keptScores(dependencies: Pick<ReadinessDependencies, "stateDir" | "log">): KeptScores {
  return new KeptScores(dependencies);
}

/**
 * The kept scores, by ticket key. A missing file is none: nothing has been scored yet. A file that is there but cannot be read, does not hold `{ scores: {...} }` (see {@link isHoldingScores}), or holds
 * one record that is not a {@link ReadinessRecord} (see {@link recordFault}), FAILS CLOSED: it is answered `unreadable`, naming the key and the field at fault, so the scorer neither asks the model
 * again for scores it may already hold nor writes over the file. The whole file is checked to every depth, not only the record a page asks for.
 *
 * @param stateDirectory the board's state folder
 */
function readRecords(stateDirectory: string): KeptRecords {
  const path = readinessPath(stateDirectory);
  if (!existsSync(path)) return { records: new Map() };
  return readKeptFile(path);
}

function readKeptFile(path: string): KeptRecords {
  try {
    return recordsOf(JSON.parse(readFileSync(path, "utf8")) as unknown, path);
  } catch (error) {
    return { unreadable: `${path} cannot be read: ${(error as Error).message}`.slice(0, REASON_CHARS) };
  }
}

function recordsOf(kept: unknown, path: string): KeptRecords {
  if (!isHoldingScores(kept)) return { unreadable: `the file does not hold { "scores": { ... } }: ${path}` };
  const fault = firstRecordFault(kept.scores, path);
  if (fault !== null) return { unreadable: fault };
  return { records: new Map(Object.entries(kept.scores as Record<string, ReadinessRecord>)) };
}

function firstRecordFault(scores: Record<string, unknown>, path: string): string | null {
  for (const [key, record] of Object.entries(scores)) {
    const fault = recordFault(record);
    if (fault !== null) return `bad record for ${key}, ${fault}, in ${path}`.slice(0, REASON_CHARS);
  }
  return null;
}

/**
 * What is wrong with `record` as the board writes a {@link ReadinessRecord}, as the field at fault, or null when nothing is: a plain object with a non-empty string `hash`, a finite `at`, and
 * either a `score` from 0 to {@link MAX_SCORE} with `reasons` a list of strings, or a string `failed`; and no other field. PURE.
 */
export function recordFault(record: unknown): string | null {
  if (!isPlainObject(record)) return "the record is not an object";
  const fields = Object.keys(record).toSorted(compareCodeUnits).join(",");
  if (fields !== SCORED_FIELDS.join(",") && fields !== FAILED_FIELDS.join(",")) return `its fields are {${fields}}, not {${SCORED_FIELDS.join(",")}} or {${FAILED_FIELDS.join(",")}}`;
  if (typeof record.hash !== "string" || record.hash === "") return "hash is not a non-empty string";
  if (typeof record.at !== "number" || !Number.isFinite(record.at)) return "at is not a finite number";
  if ("failed" in record) return typeof record.failed === "string" ? null : "failed is not a string";
  if (!isScore(record.score)) return `score is not a number from 0 to ${MAX_SCORE}`;
  if (!Array.isArray(record.reasons)) return "reasons is not a list";
  return record.reasons.every((reason) => typeof reason === "string") ? null : "reasons holds something that is not a string";
}
