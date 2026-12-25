// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExecResult } from "../../plugins/manifest.types.ts";
import { objectIn, replyOf } from "../retro/retro-prompt.ts";
import { askHeadless } from "./headless-claude.ts";
import type { ClaudeBounds } from "./headless-claude.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import type { Json } from "../board-routes/local-http.types.ts";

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

/** The highest score: a ticket ready to build. */
const MAX_SCORE = 100;

/** The most reasons a score keeps, and the longest each is kept. */
const MAX_REASONS = 3;
const REASON_CHARS = 200;

/** The longest part of a description the model is given: a longer one is cut, and the score is still kept by the whole description's hash. */
const DESCRIPTION_CHARS = 20_000;

/** A score as it is kept: the hash of the description it was made from, the score (0 to 100) and its reasons, or the reason it could not be made; and when. */
export type ReadinessRecord = Readonly<{ hash: string; at: number } & ({ score: number; reasons: readonly string[] } | { failed: string })>;

/** One ticket's readiness as the page is told it. */
export type ReadinessView = Readonly<{ state: "scored"; score: number; reasons: readonly string[]; low: boolean } | { state: "pending" } | { state: "failed"; reason: string }>;

/** What `POST /api/readiness` answers: whether the feature is on, and each named ticket's readiness. A ticket the page has no copy of is left out. */
export type ReadinessAnswer = Readonly<{ on: boolean; scores: Readonly<Record<string, ReadinessView>> }>;

export type ReadinessDeps = Readonly<{
  stateDir: string;
  /** Ask the model `prompt`, headless: the board's is `askClaude` with {@link READINESS_BOUNDS}. */
  ask: (prompt: string) => Promise<ExecResult>;
  now: () => number;
  log: (line: string) => void;
}>;

/**
 * The file the scores are kept in.
 *
 * @param stateDir the board's state folder
 */
export const readinessPath = (stateDir: string): string => join(stateDir, "tickets", "readiness.json");

/** The kept scores, by ticket key, or why the file that holds them cannot be read. */
type KeptRecords = Readonly<{ records: Map<string, ReadinessRecord> } | { unreadable: string }>;

/** Whether `value` is a plain object, as the file's `scores` must be. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `kept` is what the board writes: a plain object with an own `scores` that is a plain object. `{}` and `{ scores: null }` are not. PURE. */
const holdsScores = (kept: unknown): kept is { scores: Record<string, unknown> } => isPlainObject(kept) && Object.hasOwn(kept, "scores") && isPlainObject(kept.scores);

/** The fields a scored record has, and a failed one: a record has exactly one of these sets, and nothing else. */
const SCORED_FIELDS = ["at", "hash", "reasons", "score"] as const;
const FAILED_FIELDS = ["at", "failed", "hash"] as const;

/** Whether `value` is a finite number from 0 to {@link MAX_SCORE}. PURE. */
const isScore = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_SCORE;

/**
 * The first line of what a failed run said, for its kept reason. PURE.
 *
 * @param answer the headless run's result, whose status and output say what failed
 */
const failureOf = (answer: ExecResult): string => `the model's answer could not be read (exit ${String(answer.status)}): ${(answer.stderr || answer.stdout).trim().split("\n")[0] ?? ""}`.slice(0, REASON_CHARS);

export type Readiness = ReturnType<typeof createReadiness>;

/**
 * The instance's scorer over `stateDir`: the cheap model asked through `realExecAsync`, unless `ask` is given (a test's), and a failure said on stderr. It runs under `execFile`, so the board's loop is never held.
 *
 * @param stateDir the board's state folder
 * @param ask asks the model a prompt, unless a test gives its own
 */
export function instanceReadiness(stateDir: string, ask: ReadinessDeps["ask"] = askHeadless(realExecAsync, stateDir, READINESS_BOUNDS)): Readiness {
  return createReadiness({ stateDir, ask, now: Date.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}

/**
 * The scorer the board keeps for its life: what it has kept, read once from the file, and the calls under way.
 * The page never waits for the model: a ticket with no score is pending at once, and the page asks again while any is pending.
 * A score is kept by `descriptionHash`, the hash every brief stamps with, so one description is asked at most once; a failed call is kept under the same hash too, so a model that is down costs one call per ticket, not one per page read.
 * Calls are keyed by hash, so one description is never asked twice at once, and an answer for an older description that ends after a newer one's is dropped rather than kept over it.
 * `idle` is a test's way to wait for the background, never the board's.
 *
 * @param deps the state folder, the model asked through `ask`, the clock and the log
 */
export function createReadiness(deps: ReadinessDeps) {
  const state: Scorer = { deps, store: keptScores(deps), asked: new Set<string>(), latest: new Map<string, string>(), waiting: [], settling: new Set<Promise<void>>(), slots: runSlots() };
  return { readinessOf: (ticket: Ticket) => readinessOf(state, ticket), idle: () => idle(state) };
}

type Scorer = {
  deps: ReadinessDeps;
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
  while (!state.slots.full() && state.waiting.length > 0) startScore(state);
}

function startScore(state: Scorer): void {
  const ticket = state.waiting.shift()!;
  const hash = descriptionHash(ticket.description);
  state.slots.take();
  const call = score(state, ticket, hash).catch((error: unknown) => state.deps.log(`the readiness of ${ticket.key} could not be kept: ${(error as Error).message}`)).finally(() => {
    state.slots.free();
    state.asked.delete(`${ticket.key} ${hash}`);
    state.settling.delete(call);
    drain(state);
  });
  state.settling.add(call);
}

async function score(state: Scorer, ticket: Ticket, hash: string): Promise<void> {
  const answer = await askModel(state.deps, ticket);
  const scored = answerOf(answer);
  if (state.latest.get(ticket.key) !== hash) return;
  if ("failed" in scored) state.deps.log(`the readiness of ${ticket.key} could not be scored: ${scored.failed}`);
  keep(state, ticket.key, { hash, at: state.deps.now(), ...scored });
}

async function askModel(deps: ReadinessDeps, ticket: Ticket): Promise<ExecResult> {
  try {
    return await deps.ask(readinessPrompt(ticket));
  } catch (error) {
    return { status: null, stdout: "", stderr: (error as Error).message };
  }
}

async function idle(state: Scorer): Promise<void> {
  while (state.settling.size > 0) await Promise.all([...state.settling]);
}

function writeRecords(stateDir: string, records: ReadonlyMap<string, ReadinessRecord>): void {
  const path = readinessPath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ scores: Object.fromEntries(records) })}\n`);
}

const READINESS_TASK = [
  "You score how ready a ticket is for a coding agent to build it unattended, with nobody to answer its questions.",
  "Check three things:",
  "1. Acceptance criteria: the ticket says how to tell it is done, in terms a test or a check can prove.",
  "2. Scope: what is in and what is out is clear enough that two people would build the same thing.",
  "3. Repository: the codebase the work lands in is named, in the description or by the project.",
  "",
  `Answer with JSON only, no prose: {"score": <0 to 100, where 100 is ready to build>, "reasons": ["<what is missing or vague, one short sentence each>"]}. Give at most ${MAX_REASONS} reasons, and none when nothing is missing.`,
  "",
];

/** What the model is asked about `ticket`: the three things a ticket needs to be worked unattended, and the ticket. PURE. */
export function readinessPrompt(ticket: Pick<Ticket, "key" | "title" | "project" | "description">): string {
  return [
    ...READINESS_TASK,
    `Ticket ${ticket.key}: ${ticket.title}`,
    `Project: ${ticket.project ?? "(none)"}`,
    "Description:",
    ticket.description.slice(0, DESCRIPTION_CHARS),
  ].join("\n");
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

/** What a headless run's `answer` comes to: the score and reasons its reply holds, or why it holds none. The board's scorer and the offline check (`scripts/check-readiness.ts`) both read it so. PURE. */
export function answerOf(answer: ExecResult): { score: number; reasons: string[] } | { failed: string } {
  const reply = answer.status === 0 ? replyOf(answer.stdout) : null;
  return (reply === null ? null : scoreOf(reply)) ?? { failed: failureOf(answer) };
}

/** The score and reasons in the model's `reply`, checked: a whole number from 0 to 100, and at most {@link MAX_REASONS} reasons, each on one line. Null when the reply holds no score. PURE. */
export function scoreOf(reply: string): { score: number; reasons: string[] } | null {
  const answer = objectIn(reply) as { score?: unknown; reasons?: unknown } | null;
  if (!holdsScore(answer)) return null;
  const score = Math.min(MAX_SCORE, Math.max(0, Math.round(answer.score)));
  const listed = Array.isArray(answer.reasons) ? answer.reasons : [];
  const reasons = listed.filter((reason): reason is string => typeof reason === "string").map((reason) => reason.replace(/\s+/g, " ").trim().slice(0, REASON_CHARS)).filter(Boolean);
  return { score, reasons: reasons.slice(0, MAX_REASONS) };
}

/**
 * Whether the model's answer is an object with a finite number for its score. PURE.
 *
 * @param answer the model's answer, or null when there is none
 */
function holdsScore(answer: { score?: unknown; reasons?: unknown } | null): answer is { score: number; reasons?: unknown } {
  return answer !== null && typeof answer === "object" && typeof answer.score === "number" && Number.isFinite(answer.score);
}

class KeptScores {
  readonly #deps: Pick<ReadinessDeps, "stateDir" | "log">;
  #records: Map<string, ReadinessRecord> | null = null;
  #saidUnreadable: string | null = null;

  constructor(deps: Pick<ReadinessDeps, "stateDir" | "log">) {
    this.#deps = deps;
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

function reportedUnreadable(deps: Pick<ReadinessDeps, "log">, said: string | null, unreadable: string): string | null {
  if (said === unreadable) return said;
  deps.log(`the readiness scores are not used, and none is asked for or written, until the file is put right or removed: ${unreadable}`);
  return unreadable;
}

/**
 * The kept scores, read once; or, while the file cannot be read, why. An unreadable file is read again on the next load (nothing is kept from it), so a file put right is used without a
 * restart, and until then the scorer asks nothing of the model and writes nothing. The unreadable file is said once per reason, not on every page read.
 * `loaded` runs only after `load` has succeeded, since the scorer keeps a score only after a load that succeeded.
 *
 * @param deps the state folder the scores are kept in, and the log
 */
function keptScores(deps: Pick<ReadinessDeps, "stateDir" | "log">): KeptScores {
  return new KeptScores(deps);
}

/**
 * The kept scores, by ticket key. A missing file is none: nothing has been scored yet. A file that is there but cannot be read, does not hold `{ scores: {...} }` (see {@link holdsScores}), or holds
 * one record that is not a {@link ReadinessRecord} (see {@link recordFault}), FAILS CLOSED: it is answered `unreadable`, naming the key and the field at fault, so the scorer neither asks the model
 * again for scores it may already hold nor writes over the file. The whole file is checked to every depth, not only the record a page asks for.
 *
 * @param stateDir the board's state folder
 */
function readRecords(stateDir: string): KeptRecords {
  const path = readinessPath(stateDir);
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
  if (!holdsScores(kept)) return { unreadable: `${path} does not hold { "scores": { ... } }` };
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
  const fields = Object.keys(record).sort().join(",");
  if (fields !== SCORED_FIELDS.join(",") && fields !== FAILED_FIELDS.join(",")) return `its fields are {${fields}}, not {${SCORED_FIELDS.join(",")}} or {${FAILED_FIELDS.join(",")}}`;
  if (typeof record.hash !== "string" || record.hash === "") return "hash is not a non-empty string";
  if (typeof record.at !== "number" || !Number.isFinite(record.at)) return "at is not a finite number";
  if ("failed" in record) return typeof record.failed === "string" ? null : "failed is not a string";
  if (!isScore(record.score)) return `score is not a number from 0 to ${MAX_SCORE}`;
  if (!Array.isArray(record.reasons)) return "reasons is not a list";
  return record.reasons.every((reason) => typeof reason === "string") ? null : "reasons holds something that is not a string";
}

/** The most tickets one request may name. */
const MAX_KEYS = 1000;

/**
 * `POST /api/readiness` with `{ keys }`: each named ticket's readiness, from the page's own copy of it (`known`). Off, it answers `on: false` and asks nothing; a ticket the page has no copy of
 * is left out. Any other route is not this one's. The feature ships off, and turns on only when the offline check shows low scores go with more rounds, re-plans or Needs-you.
 *
 * @param board whether the feature is on, the scorer, and the tickets the page has a copy of by key
 * @param request the request: its HTTP method, path and parsed body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the parsed JSON body, which names the tickets as `keys`
 */
export function readinessRoute(board: Readonly<{ on: boolean; readiness: Readiness; known: ReadonlyMap<string, Ticket> }>, request: Readonly<{ method: string; path: string; body: Json }>): [number, ReadinessAnswer] | undefined {
  const { method, path, body } = request;
  if (method !== "POST" || path !== "/api/readiness") return undefined;
  if (!Array.isArray(body.keys) || body.keys.length > MAX_KEYS || !body.keys.every((key) => typeof key === "string")) throw new Error(`keys must be a list of at most ${MAX_KEYS} ticket keys`);
  if (!board.on) return [200, { on: false, scores: {} }];
  const scores: Record<string, ReadinessView> = {};
  for (const key of body.keys as string[]) {
    const ticket = board.known.get(key);
    if (ticket !== undefined) scores[key] = board.readiness.readinessOf(ticket);
  }
  return [200, { on: true, scores }];
}
