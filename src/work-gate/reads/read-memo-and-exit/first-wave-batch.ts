/** Asks a reader's first wave of `gh` calls together, as one batch, and answers the calls the open rows list can answer from its own answer. */
import { meteredBatch } from "../../../gh/gh-conditional.ts";
import { attempt, messageOf } from "../../../lib/attempt.ts";
import { rows } from "../../../plugins/rows.ts";
import { isRowsByLabelRead } from "../../../ticket-port/rows-by-label.ts";
import { GH_READ_TIMEOUT_MS, aimedRepo, heldBudgetNow } from "./gh-spawn.ts";
import { ambientStandingFor, defaultRun } from "./gh-runs.ts";
import { OPEN_ROWS_LIMIT } from "./open-rows-reads.ts";
import { callKey, forgetReads, readMemo, readOnlyGh, rememberRead } from "./read-memo.ts";

/** The most `gh` calls one batch has in flight: the other repositories number single digits, and GitHub answers a burst with a secondary limit. */
export const BATCH_MAX_CALLS = 16;

const BATCH_MAX_BUFFER = 256 * 1024 * 1024;

/** How long past a call's own bound the batch's outer wait is held, so the worker reports a call it cut before `execFileSync` kills the worker itself. */
export const BATCH_OUTER_GRACE_MS = 5_000;

type ReadCall = { args: string[]; repo: string | undefined; };

type BatchAnswer = ReturnType<typeof runBatch>[number];

type DerivedCalls = Map<string, { from: string; list: OpenRowsList; call: ReadCall; }>;

type OpenRowsList = { label: string | null; limit: number; fields: string[] };

const openRowsListOf = (args: string[]): OpenRowsList | null => wholeOpenListOf(args) ?? labelledOpenListOf(args);

/**
 * @returns what a FIRST PAGE of `ticket-port/rows-by-label.ts`'s read of OPEN rows carrying a label asks, or `null` for any other call -- a later page (`after=`), a closed
 * read, or text that is not that reader's query. `limit` is the page size: a label with more rows than that is not answered from the open list (`answerFromOpenRows`).
 * @param args the `gh` arguments of the call
 */
function labelledOpenListOf(args: string[]): OpenRowsList | null {
  if (!isRowsByLabelRead(args) || args.some((arg) => arg.startsWith("after="))) return null;
  const query = args.find((arg) => arg.startsWith("query=")) ?? "";
  const asked = /issues\(states:OPEN,labels:\[\$label\],first:(\d+),after:\$after[^)]*\)\{pageInfo\{hasNextPage endCursor\} nodes\{(.*)\}\}\}\}$/.exec(query);
  const label = args.find((arg) => arg.startsWith("label="))?.slice("label=".length);
  return asked === null || label === undefined ? null : { label, limit: Number(asked[1]), fields: topLevelFields(asked[2]) };
}

/**
 * The names a GraphQL selection asks of the row itself, nested selections and their arguments left out: `number labels(first:50){nodes{name}}` is `number`, `labels`.
 * @param select the GraphQL selection text inside the row's `nodes{...}`
 */
function topLevelFields(select: string): string[] {
  const { names, word } = topLevelWords(select);
  return word === "" ? names : [...names, word];
}

function topLevelWords(select: string): { names: string[]; word: string; } {
  const names: string[] = [];
  let depth = 0;
  let word = "";
  for (const char of select) {
    if (depth === 0 && /\w/.test(char)) word += char;
    else word = endWord(names, word);
    depth += depthChangeOf(char);
  }
  return { names, word };
}

function endWord(names: string[], word: string): string {
  if (word !== "") names.push(word);
  return "";
}

function depthChangeOf(char: string): number {
  if (char === "(" || char === "{") return 1;
  if (char === ")" || char === "}") return -1;
  return 0;
}

/**
 * @returns what `issue list --state open --limit N --json F` asks (the whole open list, which is no search), or `null` for any other call (an extra flag is a different question, and is never folded)
 * @param args the `gh` arguments of the call
 */
function wholeOpenListOf(args: string[]): OpenRowsList | null {
  const rest = args.slice(4);
  const shaped = args.slice(0, 4).join(" ") === "issue list --state open" && rest.length === 4 && rest[0] === "--limit" && rest[2] === "--json" && /^\d+$/.test(rest[1]);
  return shaped ? { label: null, limit: Number(rest[1]), fields: rest[3].split(",") } : null;
}

/**
 * `read`, with the `gh` calls it makes FIRST asked together. A rehearsal runs `read` against a `run` that answers every call `[]` and notes it; those
 * calls go out as one batch; then `read` runs for real against the answers. So the commands, their parsing and every verdict are the reader's own, and
 * only WHEN the waiting happens moves. A call the rehearsal did not foresee (the widened page after a full first one) runs on its own as it always did,
 * and an answer is handed out ONCE: asking again is a new read, as it was. A refusal replays as the throw `execFileSync` made.
 *
 * Only for `defaultRun` unless a `batch` is handed in: a test's `run` stands for `gh` and must see its calls one at a time, and `batch` is the seam
 * that shows them arriving together.
 * @param read the reader, run against the `run` it is given
 * @param options the `gh` stand-in, the batch seam and where the notes go
 * @param options.run the `gh` stand-in the reader calls, `defaultRun` by default
 * @param options.batch the seam that asks the first wave together, `runBatch` for the gate's own `gh` and none otherwise
 * @param options.log writes the notes on what could not be batched, to stderr by default
 */
export function readWithFirstWaveTogether<T>(read: (run: (args: string[], repo?: string) => string) => T, { run = defaultRun, batch = run === defaultRun ? runBatch : undefined, log = (line: string) => process.stderr.write(line) }: { run?: (args: string[], repo?: string) => string; batch?: typeof runBatch | undefined; log?: (line: string) => void } = {}): T {
  if (batch === undefined) return read(run);
  const calls = rehearsedCallsOrNull(read, run, log);
  if (calls === undefined || calls.length < 2) return read(run);
  const waiting = batchedWaiting(calls, batch, log);
  if (waiting === undefined) return read(run);
  return read(ambientStandingFor(run, answeredFrom(waiting, run)));
}

function rehearsedCallsOrNull<T>(read: (run: (args: string[], repo?: string) => string) => T, run: (args: string[], repo?: string) => string, log: (line: string) => void): ReadCall[] | undefined {
  const rehearsal = attempt(() => rehearsedCalls(read, run));
  if (rehearsal.ok) return rehearsal.value;
  log(`NOTE: a reader threw on the rehearsal's empty answers, so its calls run one by one: ${messageOf(rehearsal.error)}\n`);
  return undefined;
}

function rehearsedCalls<T>(read: (run: (args: string[], repo?: string) => string) => T, run: (args: string[], repo?: string) => string): ReadCall[] {
  const asked: Map<string, ReadCall> = new Map();
  read(ambientStandingFor(run, (args: string[], repo = aimedRepo()) => {
    asked.set(callKey(args, repo), { args, repo });
    return "[]";
  }));
  return [...asked.values()];
}

function batchedWaiting(calls: ReadCall[], batch: typeof runBatch, log: (line: string) => void): Map<string, BatchAnswer> | undefined {
  const { send, derived } = foldIntoOpenRows(calls);
  const batched = attempt(() => batch(send));
  if (!batched.ok) {
    log(`NOTE: ${calls.length} gh calls could not be batched, so they run one by one: ${messageOf(batched.error)}\n`);
    return undefined;
  }
  const waiting = new Map(send.map((call, at) => [callKey(call.args, call.repo), batched.value[at]]));
  const notFolded = answerDerivedCalls(waiting, derived);
  askTogether({ calls: notFolded, batch, waiting, log });
  return waiting;
}

function answerDerivedCalls(waiting: Map<string, BatchAnswer>, derived: DerivedCalls): ReadCall[] {
  const notFolded: ReadCall[] = [];
  for (const [key, { from, list, call }] of derived) {
    const answer = foldedAnswer(waiting.get(from), list);
    if (answer !== undefined) waiting.set(key, { stdout: answer });
    else notFolded.push(call);
  }
  return notFolded;
}

function foldedAnswer(whole: BatchAnswer | undefined, list: OpenRowsList): string | undefined {
  return whole !== undefined && !("failed" in whole) ? answerFromOpenRows(whole.stdout, list) : undefined;
}

function answeredFrom(waiting: Map<string, BatchAnswer>, run: (args: string[], repo?: string) => string): (args: string[], repo?: string) => string {
  return (args: string[], repo = aimedRepo()) => {
    const key = callKey(args, repo);
    const answer = waiting.get(key);
    if (answer === undefined) return run(args, repo);
    waiting.delete(key);
    if (!("failed" in answer)) return answer.stdout;
    throw refusedCall(args, answer);
  };
}

function refusedCall(args: string[], answer: Extract<BatchAnswer, { failed: true; }>): Error {
  return Object.assign(new Error(`Command failed: gh ${args.join(" ")}\n${answer.stderr}`),
    { status: answer.status, stdout: answer.stdout, stderr: answer.stderr, ...(answer.code === undefined ? {} : { code: answer.code }) });
}

/**
 * @returns the folded call's answer made from the whole list's, in the CONNECTION's shape the by-label reader parses (`labels` as `{ nodes }`), or `undefined` when that list is
 * not a complete array of rows or the label has more rows than one page of the connection holds (a first page that is not the whole answer is never made here)
 * @param whole the whole open list, as `gh` printed it
 * @param options the label, the page size and the fields the folded call asks
 * @param options.label the label whose rows are wanted
 * @param options.limit the page size the folded call asked
 * @param options.fields the fields the folded call asks of each row
 */
function answerFromOpenRows(whole: string, { label, limit, fields }: OpenRowsList): string | undefined {
  const parsed = attempt(() => JSON.parse(whole));
  if (!parsed.ok) return undefined;
  const rows = parsed.value;
  if (!Array.isArray(rows) || rows.length >= OPEN_ROWS_LIMIT) return undefined;
  const hasLabel = (row: any) => Array.isArray(row?.labels) && row.labels.some((rowLabel: any) => rowLabel?.name === label);
  const matched = rows.filter(hasLabel);
  if (matched.length > limit) return undefined;
  const node = (row: any) => Object.fromEntries(fields.map((field) => [field, field === "labels" ? { nodes: row.labels } : row[field]]));
  return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: matched.map(node) } } } });
}

/**
 * (#3566, slice 2) `gh` CALLS ASKED TOGETHER WAIT TOGETHER. The gate is synchronous, so each of the eight repositories' reads waited for the one before it:
 * 17 `pr list` calls were 10.5 s of a 40.6 s gate, measured 2026-10-05 with a timing shim on PATH. ONE synchronous spawn of a `node` that starts the
 * calls at once costs the slowest of them instead of their sum, and the tick keeps its shape: no reader becomes asynchronous.
 *
 * (#3843) EACH CALL IS CUT AT `callMs`, THE BOUND `defaultRun` GIVES A `gh` ON ITS OWN. A cut call answers as a refused one (`failed`, `status: null`,
 * `code: "ETIMEDOUT"`, as `ghWithin` throws it), so every caller's fail-open verdict stands and the other calls' answers are intact. The worker's own wait
 * is `BATCH_OUTER_GRACE_MS` longer, so it reports the call it cut before it is killed; if it is killed anyway, `runBatch` throws and the caller runs its calls one by one.
 *
 *
 * @param calls the `gh` calls, each with its args and repository, asked together
 * @param env the environment the batch's worker runs in, the process's by default
 * @param [callMs] the bound on each call
 * @returns one answer per call, in order
 */
export function runBatch(calls: ReadCall[], env: NodeJS.ProcessEnv = process.env, callMs: number = GH_READ_TIMEOUT_MS): ({ stdout: string; } | { failed: true; stdout: string; stderr: string; status: number | null; code?: string; })[] {
  const send = (sent: typeof calls) => meteredBatch(sent, heldBudgetNow(), { send: (live) => runUnmetered(live, env, callMs), refused: (stderr) => ({ failed: true as const, stdout: "", stderr, status: null }) });
  return readMemo.on ? memoisedBatch(calls, send) : send(calls);
}

/**
 * `send`, without the reads the memo holds and without a read asked twice in the batch: each is sent once and answered to every asker. The batch's answers
 * are kept as `defaultRun`'s are -- except that a batch holding a write forgets instead, because its calls run together and a read beside a write is not
 * known to have come first. The key is the call's own repository, as `runUnmetered` aims it (the callers resolve the ambient one themselves).
 * @param calls the `gh` calls, each with its args and repository
 * @param send sends the calls that are not answered from memory, in order, and returns their answers
 */
function memoisedBatch<A extends { stdout: string; } | { failed: true; stdout: string; }>(calls: ReadCall[], send: (sent: ReadCall[]) => A[]): A[] {
  const keys = calls.map(({ args, repo }) => (readOnlyGh(args) ? callKey(args, repo) : null));
  const answers: (A | undefined)[] = calls.map(() => undefined);
  const held = answerHeld(keys, answers);
  const sent = held.toSend.length === 0 ? [] : send(held.toSend.map((at) => calls[at]));
  const placed = placeAnswers(held.answers, held.toSend, sent);
  const filled = answerDuplicates(keys, placed, held.sentAt);
  if (held.toSend.some((at) => keys[at] === null)) forgetReads();
  else rememberSent(held.toSend, keys, filled);
  return filled as A[];
}

function answerHeld<A>(keys: (string | null)[], answers: (A | undefined)[]): { answers: (A | undefined)[]; sentAt: Map<string, number>; toSend: number[]; } {
  const filled = [...answers];
  const sentAt = new Map<string, number>();
  const toSend: number[] = [];
  keys.forEach((key, at) => {
    const held = key === null ? undefined : readMemo.answers.get(key);
    if (held === undefined) planSend({ key, at, sentAt, toSend });
    else filled[at] = heldAnswerOf<A>(held);
  });
  return { answers: filled, sentAt, toSend };
}

function heldAnswerOf<A>(held: string): A {
  readMemo.hits += 1;
  return { stdout: held } as A;
}

function planSend({ key, at, sentAt, toSend }: { key: string | null; at: number; sentAt: Map<string, number>; toSend: number[]; }): void {
  if (key === null || !sentAt.has(key)) {
    if (key !== null) sentAt.set(key, at);
    toSend.push(at);
  }
}

function placeAnswers<A>(answers: (A | undefined)[], toSend: number[], sent: A[]): (A | undefined)[] {
  const placed = [...answers];
  toSend.forEach((at, order) => {
    placed[at] = sent[order];
  });
  return placed;
}

function answerDuplicates<A>(keys: (string | null)[], answers: (A | undefined)[], sentAt: Map<string, number>): (A | undefined)[] {
  const filled = [...answers];
  keys.forEach((key, at) => {
    if (filled[at] !== undefined || key === null) return;
    filled[at] = filled[sentAt.get(key) as number];
    readMemo.hits += 1;
  });
  return filled;
}

function rememberSent<A extends { stdout: string; } | { failed: true; stdout: string; }>(toSend: number[], keys: (string | null)[], answers: (A | undefined)[]): void {
  toSend.forEach((at) => {
    const answer = answers[at] as A;
    if (!("failed" in answer)) rememberRead(keys[at] as string, answer.stdout);
  });
}

/**
 * `runBatch` without the budget: the calls it is handed are sent.
 * @param calls the `gh` calls, each with its args and repository
 * @param env the environment the batch's worker runs in
 * @param callMs the bound on each call
 */
function runUnmetered(calls: { args: string[]; repo: string | undefined; }[], env: NodeJS.ProcessEnv, callMs: number) {
  const answers = [];
  for (let from = 0; from < calls.length; from += BATCH_MAX_CALLS) {
    const chunk = calls.slice(from, from + BATCH_MAX_CALLS);
    answers.push(...rows().runTogether({ calls: chunk, env, callMs, graceMs: BATCH_OUTER_GRACE_MS, maxBuffer: BATCH_MAX_BUFFER }));
  }
  return answers;
}

/**
 * A folded call whose list could not answer it (the page came back full, or was refused) is asked as it always was: together with the others like it, in
 * ONE more batch, and never one by one -- those reads were in the first wave before the fold. A single call is left to `run`, which is what a batch of one is.
 * A batch that cannot be made leaves them to `run` too.
 * @param options the calls still to ask, the batch that asks them, the answers so far, and the log
 * @param options.calls the calls still to ask, each with its args and repository
 * @param options.batch the seam that asks a list of calls together
 * @param options.waiting the answers so far, by call key, filled in as the batch answers
 * @param options.log writes the note when the batch cannot be made
 */
function askTogether({ calls, batch, waiting, log }: { calls: { args: string[]; repo: string | undefined }[]; batch: typeof runBatch; waiting: Map<string, unknown>; log: (line: string) => void }): void {
  if (calls.length < 2) return;
  const batched = attempt(() => {
    const answers = batch(calls);
    calls.forEach((call, at) => waiting.set(callKey(call.args, call.repo), answers[at]));
  });
  if (!batched.ok) log(`NOTE: ${calls.length} folded gh calls could not be batched, so they run one by one: ${batched.error instanceof Error ? batched.error.message : String(batched.error)}\n`);
}

/**
 * #4899: ONE LIST OF THE OPEN ROWS, ASKED ONCE, ANSWERS THE LISTS OF ITS LABELS. The wave asks `issue list --state open --limit 500` for every open row
 * (`readOpenRows`) and, beside it, `--label chairman-blocked`, `--label backlog` (and `--label ready` for another repository's tracker): each a GraphQL read of
 * the same rows with fewer fields, which the 500 already carries. A call whose fields the 500 names and whose label is one of the rows' own is not sent; its
 * answer is made from the 500's, in the order and at the page size `gh` would have given it.
 *
 * `derived` maps a folded call to the call whose answer it is made from. WHEN THE 500 CAME BACK FULL it may have been cut, and a label's rows can lie beyond
 * it, so the folded call is not answered here and is asked as it always was (`readWithFirstWaveTogether` falls through to `run`): the fold is a saving
 * when the list is complete and never a different answer.
 * @param calls the `gh` calls, each with its args and repository
 */
function foldIntoOpenRows(calls: ReadCall[]): { send: ReadCall[]; derived: DerivedCalls; } {
  const asked = calls.map((call) => ({ key: callKey(call.args, call.repo), repo: call.repo ?? "", list: openRowsListOf(call.args) }));
  const wholes = new Map<string, { key: string; list: OpenRowsList }>();
  for (const { key, repo, list } of asked) if (list !== null && list.label === null && list.limit === OPEN_ROWS_LIMIT) wholes.set(repo, { key, list });
  const derived: DerivedCalls = new Map();
  for (const [at, { key, repo, list }] of asked.entries()) {
    const whole = wholes.get(repo);
    if (list !== null && whole !== undefined && foldsIntoWhole(list, whole.list)) derived.set(key, { from: whole.key, list, call: calls[at] });
  }
  return { send: calls.filter((call) => !derived.has(callKey(call.args, call.repo))), derived };
}

function foldsIntoWhole(list: OpenRowsList, whole: OpenRowsList): boolean {
  return list.label !== null && list.limit <= OPEN_ROWS_LIMIT && list.fields.every((field) => whole.fields.includes(field));
}
