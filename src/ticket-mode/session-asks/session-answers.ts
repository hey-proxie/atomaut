// @ts-check
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Json } from "../board-routes/local-http.types.ts";
import type { Entry, Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { SESSION_ASK_PREFIX } from "./session-ask-words.ts";
import { ciSinceOf } from "../ci-spend/view.ts";

/** The file the answers are kept in: beside the queue, in the board's tickets directory. */
export const SESSION_ANSWERS_FILE = "session-answers.json";

/** The most characters of a result the board keeps (as an answer to a question is held to, `pool-answer.ts`). */
export const MAX_RESULT_CHARS = 4000;

/** Where `stateDir`'s board keeps what the session answered. */
export const sessionAnswersPath = (stateDir: string): string => join(stateDir, "tickets", SESSION_ANSWERS_FILE);

/**
 * One answer: the run's ticket, the ask as it was listed, the `at` of the working note it was given for, what the session saw, and when the board recorded it.
 * `toldAt` is when the board handed it to the worker, null while it has not (HEY-405), and absent on a record an older board wrote.
 * An untold one also answers a later declaration of the same ask by the same run, and, once handed over, every declaration it had been made by then.
 * One told before a declaration was made, and an older board's, answers only its own: a later declaration of the same words waits for its own.
 */
export type AnswerRecord = Readonly<{ key: string; ask: string; at: number; result: string; answeredAt: number; toldAt?: number | null }>;

/** What the file holds. */
export type AnswersFile = Readonly<{ answers: readonly AnswerRecord[] }>;

const isToldAt = (value: unknown): boolean => value === undefined || value === null || typeof value === "number";

const isRecord = (value: unknown): value is AnswerRecord => {
  if (typeof value !== "object" || value === null) return false;
  const { key, ask, at, result, answeredAt, toldAt } = value as Record<string, unknown>;
  return typeof key === "string" && typeof ask === "string" && typeof at === "number" && typeof result === "string" && typeof answeredAt === "number" && isToldAt(toldAt);
};

/**
 * The declaration an answer is looked for: the ask, the `at` of the working note that declared it, and `since`, when the run first started ({@link ciSinceOf}), which tells its answers from an earlier run's.
 */
export type Declaration = Readonly<{ ask: string; at: number; since: number }>;

/**
 * The seam a run's wait is read with: the result recorded for each ask of the declaration made at `at`, read from disk each time. It THROWS when the file cannot be read.
 * The board's next read of the wait finds the answer there and wakes the worker with the result.
 * @param stateDir the board's state directory
 * @param keys the tickets of the run that waits
 * @param declared what is known of the declaration before its asks are read
 * @param declared.at the `at` of the working note that declared the wait
 * @param declared.since when the run first started
 */
export const sessionResultsFrom = (stateDir: string, keys: readonly string[], declared: Omit<Declaration, "ask">): ((ask: string) => string | null) =>
  (ask) => resultOf(loadAnswers(sessionAnswersPath(stateDir)), keys, { ...declared, ask });

/**
 * Whether the worker of the run that first started at `since` has yet to be told `answer`, which is that run's own. PURE.
 * @param answer the recorded answer
 * @param since when the run first started
 */
export const isUntold = (answer: AnswerRecord, since: number): boolean => answer.toldAt === null && answer.at >= since;

/**
 * What the session answered to a declaration of a run of any of `keys`, or null for none ({@link answerFor}). PURE.
 * @param file the answers on disk
 * @param keys the tickets of the run
 * @param declared the ask, the `at` of the working note that declared it, and when the run first started
 */
export function resultOf(file: AnswersFile, keys: readonly string[], declared: Declaration): string | null {
  return answerFor(file, keys, declared)?.result ?? null;
}

/**
 * The record that answers a declaration by a run of any of `keys` (a batch's tickets share one): the one given for that `at`, told or not, else one of the same run for an earlier declaration of the same ask that is untold, or was handed over once this declaration was made. PURE.
 * @param file the answers on disk
 * @param keys the tickets of the run
 * @param declared the ask, the `at` of the working note that declared it, and when the run first started
 */
function answerFor(file: AnswersFile, keys: readonly string[], declared: Declaration): AnswerRecord | undefined {
  const { ask, at, since } = declared;
  const ofAsk = file.answers.filter((answer) => keys.includes(answer.key) && answer.ask === ask);
  return ofAsk.find((answer) => answer.at === at) ?? ofAsk.findLast((answer) => answer.at >= since && answer.at < at && isNewTo(answer, at));
}

/** Whether the worker had not been told an answer, whose `toldAt` is given, when it made the declaration of `at`. A record an older board wrote says neither. PURE. */
const isNewTo = ({ toldAt }: AnswerRecord, at: number): boolean => toldAt === null || (typeof toldAt === "number" && toldAt >= at);

/**
 * Whether the worker has, or needs no telling of, the answer to a declaration: it is answered, and not only by an answer to an earlier declaration that no wake has handed over yet (HEY-405). PURE.
 * @param file the answers on disk
 * @param keys the tickets of the run
 * @param declared the ask, the `at` of the working note that declared it, and when the run first started
 */
export function isHeard(file: AnswersFile, keys: readonly string[], declared: Declaration): boolean {
  const answer = answerFor(file, keys, declared);
  return answer !== undefined && (answer.at === declared.at || answer.toldAt !== null);
}

/** The answers of `file` given for a run of any of `keys` after the time `since`, oldest first. PURE. */
export const answersSince = (file: AnswersFile, keys: readonly string[], since: number): AnswerRecord[] =>
  file.answers.filter((answer) => keys.includes(answer.key) && answer.answeredAt > since).sort((a, b) => a.answeredAt - b.answeredAt);

/**
 * The answers on disk, or none when there is no file. A file that cannot be read THROWS: read as no answers, it would be written over, and every answer in it lost.
 * @param path the answers file
 */
export function loadAnswers(path: string): AnswersFile {
  if (!existsSync(path)) return { answers: [] };
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  const answers = (parsed as { answers?: unknown } | null)?.answers;
  if (!Array.isArray(answers) || !answers.every(isRecord)) throw new Error(`${path} is not a record of the session's answers`);
  return { answers };
}

/**
 * A run waiting on one ask of the session: the ticket it is named by, every ticket of the run (a batch has several), where it is, its pull requests, the ask, when the worker declared it, and the escalation id the wait names
 * (A11-460), absent when it names none. `since` is when the run first started ({@link ciSinceOf}).
 */
export type WaitingRun = Readonly<{ key: string; keys: readonly string[]; url: string; pullRequests: readonly string[]; ask: string; at: number; since: number; escalation?: string }>;

/**
 * Whether a note is a wait still on: its worker has not been woken for it, it is not marked stalled, and the board reads it (a repeat is not read).
 * @param note the working note to read
 */
const stillWaiting = (note: WorkingNote): boolean => note.woke === undefined && note.stalled !== true && note.repeat !== true;

const pullRequestsOf = (entry: Entry): string[] => pullsOf(entry).map(({ url }) => url);

/**
 * The asks the session has not answered yet, by any ticket of the run. PURE.
 * @param queue the board's queue
 * @param file the answers on disk
 */
export const unansweredRuns = (queue: Queue, file: AnswersFile): WaitingRun[] => waitingRuns(queue).filter((run) => resultOf(file, run.keys, run) === null);

/**
 * The asks of the session that the queue's runs wait on, one for each ask of each run (a batch is one run, named by its first ticket), in the order declared. PURE.
 * The run it lists is waiting, never Needs you.
 * @param queue the board's queue
 */
export function waitingRuns(queue: Queue): WaitingRun[] {
  return runsOf(queue).flatMap(([first, ...rest]) => {
    const note = first.working;
    if (note === undefined || !stillWaiting(note)) return [];
    const keys = [first, ...rest].map((member) => member.ticket.key);
    return (note.waits ?? []).flatMap((wait): WaitingRun[] => {
      if (wait.kind !== "session") return [];
      const run = { key: first.ticket.key, keys, url: first.ticket.url, pullRequests: pullRequestsOf(first), ask: wait.ask, at: note.at, since: ciSinceOf(first) };
      return [wait.escalation === undefined ? run : { ...run, escalation: wait.escalation }];
    });
  });
}

/**
 * The entries of the queue that make up one run each: a batch's tickets together, named by the first, and every other ticket alone. PURE.
 * @param queue the board's queue
 */
export function runsOf(queue: Queue): Entry[][] {
  const batches = new Map<string, Entry[]>();
  const runs: Entry[][] = [];
  for (const entry of queue.entries) {
    const members = entry.batch === undefined ? undefined : batches.get(entry.batch);
    if (members !== undefined) members.push(entry);
    else runs.push(entry.batch === undefined ? [entry] : batches.set(entry.batch, [entry]).get(entry.batch)!);
  }
  return runs;
}

const ROUTE = /^\/api\/session-asks\/([A-Za-z0-9_-]+)\/answer$/;

/** What the route needs of the board: where its state is, its clock and its queue. */
export type SessionAnswersBoard = Readonly<{ stateDir: string; now: () => number; queue: () => Queue }>;

/**
 * Whether a note declares a wait on exactly this ask.
 * @param note the working note, or undefined for none
 * @param ask the ask to look for
 */
const declaresAsk = (note: WorkingNote | undefined, ask: string): boolean => note?.waits?.some((wait) => wait.kind === "session" && wait.ask === ask) === true;

/** The ask `note` declares that `sent` names: `sent` itself, else `sent` without the words `needs_attention` puts in front of it; undefined for neither. PURE. */
const declaredAskOf = (note: WorkingNote | undefined, sent: string): string | undefined =>
  [sent, sent.startsWith(SESSION_ASK_PREFIX) ? sent.slice(SESSION_ASK_PREFIX.length) : sent].find((ask) => declaresAsk(note, ask));

/**
 * `POST /api/session-asks/<KEY>/answer` with `{ ask, result }`: records what the session saw for the run `<KEY>` that waits on that ask. 404 when the board has no run `<KEY>`; 409 when the run is not waiting on exactly that ask, with or without
 * `needs_attention`'s words in front of it (it was never declared, or its wait has ended). The record and the reply carry the ask as declared. The same answer again is accepted and changes nothing; a different result for an ask already answered is a 409. The key the request carries is checked before this is reached,
 * as for every route. The reply's `run` says where the run is ({@link RunAtAnswer}). Undefined when the request names another route. A file that cannot be read THROWS.
 * @param board the state directory, the clock and the queue the route reads
 * @param request the request, with its HTTP method, path and parsed JSON body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the parsed JSON body of the request
 */
export function sessionAnswerRoute(board: SessionAnswersBoard, { method, path, body }: Readonly<{ method: string; path: string; body: Json }>): [number, unknown] | undefined {
  const named = ROUTE.exec(path);
  if (method !== "POST" || named === null) return undefined;
  const key = named[1];
  const { ask: sent, result } = answerOf(body);
  const run = board.queue().entries.find((entry) => entry.ticket.key === key);
  if (run === undefined) return [404, { error: `the board has no run ${key}` }];
  const note = run.working;
  const ask = declaredAskOf(note, sent);
  if (note === undefined || ask === undefined) return [409, { error: `${key} is not waiting on that ask: send the ask field of its item in needs_attention (detail: true), as GET /api/session-asks lists it` }];
  return recordAnswer({ board, key, ask, note, result });
}

/** What a reply to an answer says of the run: it waits now, it is at work, or its worker was already told this result. */
export type RunAtAnswer = "waiting" | "at-work" | "told";

/** Where the run of `note` is, to the session that answered it: the idle clock is off while its agent works. PURE. */
const runAt = (note: WorkingNote): RunAtAnswer => (note.idleSince === undefined ? "at-work" : "waiting");

function recordAnswer({ board, key, ask, note, result }: Readonly<{ board: SessionAnswersBoard; key: string; ask: string; note: WorkingNote; result: string }>): [number, unknown] {
  const file = sessionAnswersPath(board.stateDir);
  const held = loadAnswers(file);
  const { keys, since } = runNamed(board, key);
  const earlier = answerFor(held, keys, { ask, at: note.at, since });
  if (earlier !== undefined) return repeatReply(earlier, { key, note, result });
  if (!stillWaiting(note)) return [409, { error: `${key}'s wait on that ask has ended: the worker was told, and declares it again if it still needs it` }];
  saveAnswers(file, { answers: [...held.answers, { key, ask, at: note.at, result, answeredAt: board.now(), toldAt: null }] });
  return [200, { key, ask, result, run: runAt(note) }];
}

/**
 * The reply to a `result` posted for an ask that `earlier` already answers: the run `key`, whose working note is `note`, was answered before.
 */
function repeatReply(earlier: AnswerRecord, { key, note, result }: Readonly<{ key: string; note: WorkingNote; result: string }>): [number, unknown] {
  if (earlier.result !== result) return [409, { error: `${key} was already answered for that ask` }];
  return [200, { key, ask: earlier.ask, result, run: typeof earlier.toldAt === "number" ? "told" : runAt(note) }];
}

/** The run that `key` is a ticket of: every ticket of it, and when it first started. The queue of `board` holds `key`. */
function runNamed(board: SessionAnswersBoard, key: string): Readonly<{ keys: readonly string[]; since: number }> {
  const run = runsOf(board.queue()).find((members) => members.some((entry) => entry.ticket.key === key))!;
  return { keys: run.map((entry) => entry.ticket.key), since: ciSinceOf(run[0]) };
}

/**
 * The answer a request names. A malformed one THROWS, which the board answers with 400 and the sentence.
 * @param body the parsed JSON body of the request
 */
function answerOf(body: Json): { ask: string; result: string } {
  if (typeof body.ask !== "string" || body.ask.trim() === "") throw new Error("ask must be the ask: the ask field of the item in needs_attention (detail: true), as GET /api/session-asks lists it");
  if (typeof body.result !== "string" || body.result.trim() === "") throw new Error("result must be one line or more saying what the session saw");
  if (body.result.length > MAX_RESULT_CHARS) throw new Error(`result takes up to ${MAX_RESULT_CHARS} characters, you wrote ${body.result.length}`);
  return { ask: body.ask, result: body.result.trim() };
}

/**
 * Replace the file whole: write beside it, then rename over it.
 * @param path the answers file to replace
 * @param file the answers to write
 */
export function saveAnswers(path: string, file: AnswersFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(next, path);
}
