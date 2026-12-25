// @ts-check
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Json } from "../board-routes/local-http.ts";
import type { Entry, Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { SESSION_ASK_PREFIX } from "./session-ask-words.ts";

/** The file the answers are kept in: beside the queue, in the board's tickets directory. */
export const SESSION_ANSWERS_FILE = "session-answers.json";

/** The most characters of a result the board keeps (as an answer to a question is held to, `pool-answer.ts`). */
export const MAX_RESULT_CHARS = 4000;

/** Where `stateDir`'s board keeps what the session answered. */
export const sessionAnswersPath = (stateDir: string): string => join(stateDir, "tickets", SESSION_ANSWERS_FILE);

/**
 * One answer: the run's ticket, the ask as it was listed, the `at` of the working note it was given for, what the session saw, and when the board recorded it.
 * An answer belongs to one declaration: a later declaration of the same words waits for its own answer.
 */
export type AnswerRecord = Readonly<{ key: string; ask: string; at: number; result: string; answeredAt: number }>;

/** What the file holds. */
export type AnswersFile = Readonly<{ answers: readonly AnswerRecord[] }>;

const isRecord = (value: unknown): value is AnswerRecord => {
  if (typeof value !== "object" || value === null) return false;
  const { key, ask, at, result, answeredAt } = value as Record<string, unknown>;
  return typeof key === "string" && typeof ask === "string" && typeof at === "number" && typeof result === "string" && typeof answeredAt === "number";
};

/**
 * The seam a run's wait is read with: the result recorded for each ask of the declaration made at `at`, read from disk each time. It THROWS when the file cannot be read.
 * The board's next read of the wait finds the answer there and wakes the worker with the result.
 * @param stateDir the board's state directory
 * @param keys the tickets of the run that waits
 * @param at the `at` of the working note that declared the wait
 */
export const sessionResultsFrom = (stateDir: string, keys: readonly string[], at: number): ((ask: string) => string | null) =>
  (ask) => resultOf(loadAnswers(sessionAnswersPath(stateDir)), keys, { ask, at });

/**
 * What the session answered to `ask`, as given for the declaration made at `at` by a run of any of `keys` (a batch's tickets share one), or null for none. PURE.
 * @param file the answers on disk
 * @param keys the tickets of the run
 * @param options the ask as it was declared, and the `at` of the working note that declared it
 * @param options.ask the ask as it was declared
 * @param options.at the `at` of the working note that declared it
 */
export function resultOf(file: AnswersFile, keys: readonly string[], { ask, at }: Readonly<{ ask: string; at: number }>): string | null {
  return file.answers.find((answer) => keys.includes(answer.key) && answer.ask === ask && answer.at === at)?.result ?? null;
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
 * (A11-460), absent when it names none.
 */
export type WaitingRun = Readonly<{ key: string; keys: readonly string[]; url: string; pullRequests: readonly string[]; ask: string; at: number; escalation?: string }>;

/**
 * Whether a note is a wait still on: its worker has not been woken for it, it is not marked stalled, and the board reads it (a repeat is not read).
 * @param note the working note to read
 */
const stillWaiting = (note: WorkingNote): boolean => note.woke === undefined && note.stalled !== true && note.repeat !== true;

const pullRequestsOf = (entry: Entry): string[] => (entry.review ?? (entry.outcome !== undefined && "prs" in entry.outcome ? entry.outcome.prs : [])).map(({ url }) => url);

/**
 * The asks the session has not answered yet, by any ticket of the run. PURE.
 * @param queue the board's queue
 * @param file the answers on disk
 */
export const unansweredRuns = (queue: Queue, file: AnswersFile): WaitingRun[] => waitingRuns(queue).filter((run) => resultOf(file, run.keys, { ask: run.ask, at: run.at }) === null);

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
      const run = { key: first.ticket.key, keys, url: first.ticket.url, pullRequests: pullRequestsOf(first), ask: wait.ask, at: note.at };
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
 * as for every route. Undefined when the request names another route. A file that cannot be read THROWS.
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

function recordAnswer({ board, key, ask, note, result }: Readonly<{ board: SessionAnswersBoard; key: string; ask: string; note: WorkingNote; result: string }>): [number, unknown] {
  const file = sessionAnswersPath(board.stateDir);
  const held = loadAnswers(file);
  const earlier = resultOf(held, [key], { ask, at: note.at });
  if (earlier !== null) return earlier === result ? [200, { key, ask, result: earlier }] : [409, { error: `${key} was already answered for that ask` }];
  if (!stillWaiting(note)) return [409, { error: `${key}'s wait on that ask has ended: the worker was told, and declares it again if it still needs it` }];
  saveAnswers(file, { answers: [...held.answers, { key, ask, at: note.at, result, answeredAt: board.now() }] });
  return [200, { key, ask, result }];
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
function saveAnswers(path: string, file: AnswersFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(next, path);
}
