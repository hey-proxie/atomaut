/**
 * Split out of `src/work-gate/reads/read-memo-and-exit.ts` so every part stays within 500 lines (max-lines burndown, module 57 declarations).,Moved: BATCH_MAX_BUFFER, BATCH_MAX_CALLS, BATCH_OUTER_GRACE_MS, DRAIN_MARKER, KEPT_ANSWERS_MAX_AGE_MS, KEPT_READ_MAX_AGE_MS, MAX_UNCHANGED_SECONDS, OPEN_PRS_LIMIT, OPEN_PRS_MEMORY, OPEN_ROWS_LIMIT, OpenRowsList, PAGED_FILES_CACHE, PAGED_FILES_KEPT, PR_LIST_POINTS, READ_MEMO_MAX_BYTES, READ_VERBS, ScopesReadPr, TICK_SCOPES_ENV, ambientRuns, ambientStandingFor, answerFromOpenRows, askTogether, callKey, capturedRun, capturingStderr, conditionalFor, conditionalSource, defaultRun, defaultSpawn, draining, emptyReadMemo, foldIntoOpenRows, forgetReads, heldBudget, holdReadMemo, holdTickBudget, labelledOpenListOf, memoised, memoisedBatch, metered, openPrsArgs, openRowsListOf, readMemoReading, readOnlyGh, readWithFirstWaveTogether, releaseBehindNow, releaseReadMemo, rememberRead, restPages, restReads, runBatch, runUnmetered, standingFor, standsForGh, useConditionalSource, wholeOpenListOf, withChecksPending. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { newestPerName } from "../../newest-check-run.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { DEFAULT_RECONCILE_MINUTES, stateEntryPath } from "../../host-config.ts";
import {
  type Budget, GATE_VALIDATORS_DIR, conditionalGate, graphqlReadOf, meteredBatch, meteredRun,
  restConditionalOn,
} from "../../gh-conditional.ts";
import { readValidators, saveValidators } from "../../trace/publish.ts";
import { type Scope } from "../../event-queue.ts";
import {
  cachedReleaseBehind, readReleaseBehind, npmRegistryRead,
} from "../../release-behind-main.ts";
import { homeProjectDeclaration } from "../../project-config.ts";
import { rows } from "../../plugins/rows.ts";
import { isRowsByLabelRead } from "../../ticket-port/rows-by-label.ts";
import { stillRunning } from "../pr-state.ts";
import { REVIEWER_STATE_DIR } from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";
import {
  GH_READ_TIMEOUT_MS, activeRepo, ghAskWithin, ghWithin, methodOf, prFields, readMemo, repoNow,
  topLevelFields,
} from "./read-memo-and-exit-m1.ts";
import type { ConditionalReads } from "./read-memo-and-exit-m1.ts";

/** Where the drain marker lives. `touch` it to open a window; `rm` it to close one. */
export const DRAIN_MARKER = stateEntryPath("drain");

/**
 * Is the org draining -- finishing what is in flight and taking on nothing new?
 *
 * A MARKER FILE, NOT A FLAG OR AN ENV VAR, because of who has to operate it. Turning a window on and
 * off is `touch` and `rm` over ssh; a systemd `Environment=` line is an edit plus a `daemon-reload`,
 * and a CLI flag would have to be threaded through the unit file to reach the tick at all. It also
 * survives a restart and can be READ by anyone wondering why the queue went quiet, which an env var
 * inside a transient unit cannot.
 *
 * It sits beside the wake ledger deliberately: one directory holds the org's runtime state.
 */
export function draining(path: string = DRAIN_MARKER, exists: (p: string) => boolean = existsSync) {
  return exists(path);
}

/**
 * a11ign#5169 (the wiring of #5128): THE TICK'S GRAPHQL BUDGET, held by the tick (`tick.ts` calls `holdTickBudget` when the process is the gate and
 * `gate.restConditional` is on) and charged by every GraphQL read made through `defaultRun`, `capturedRun` and `runBatch`. `null` is the flag off, or a
 * process that is not the gate (a live run, a CLI that imports this file): nothing is charged and `gh` runs as it always has.
 */
let heldBudget: Budget | null = null;

export function holdTickBudget(budget: Budget | null): void {
  heldBudget = budget;
}

/** `run`, charged to whatever budget is held WHEN IT IS CALLED, so the order in which modules load never decides whether a read is metered. */
const metered = (run: (args: string[], repo?: string) => string) => (args: string[], repo?: string) =>
  (heldBudget === null ? run(args, repo) : meteredRun(run, heldBudget)(args, repo));

/** The most the memo holds (a `gh` body may be 32 MiB): past it an answer is returned and not kept, which is a repeat call, never a wrong answer. */
export const READ_MEMO_MAX_BYTES = 64 * 1024 * 1024;

/** `gh` verbs that only read, beside `pr|issue list|view` and `api`, which `readOnlyGh` tells by their flags. A verb that is not named here is a write. */
const READ_VERBS = new Set(["run list", "run view", "label list", "pr checks", "pr diff", "repo view"]);

/** Turn the memo on, emptied. The gate holds it for its own process (below); a test holds it for the one it makes. */
export function holdReadMemo(): void {
  readMemo.on = true;
  emptyReadMemo();
}

/** Turn the memo off, emptied. */
export function releaseReadMemo(): void {
  readMemo.on = false;
  emptyReadMemo();
}

function emptyReadMemo(): void {
  readMemo.answers.clear();
  readMemo.bytes = 0;
  readMemo.hits = 0;
}

/** @returns how many calls the memo answered and how many answers it holds: what the gate prints at the end of a tick, so the next reading of reads per tick can be taken */
export const readMemoReading = () => ({ hits: readMemo.hits, held: readMemo.answers.size });

/**
 * `run`, answering a read it has answered before from memory. Outside `metered` on purpose: an answer from memory is not a GraphQL read and spends no point of the
 * tick's budget. The key resolves the repository as `ghWithin` does (`repo = activeRepo`), so one argv aimed at two repositories is two reads.
 */
const memoised = (run: (args: string[], repo?: string) => string) => (args: string[], repo?: string): string => {
  if (!readMemo.on) return run(args, repo);
  if (!readOnlyGh(args)) {
    try { return run(args, repo); } finally { forgetReads(); }
  }
  const key = callKey(args, repo ?? activeRepo);
  const held = readMemo.answers.get(key);
  if (held !== undefined) {
    readMemo.hits += 1;
    return held;
  }
  const answer = run(args, repo);
  if (typeof answer === "string") rememberRead(key, answer);
  return answer;
};

/** @param [repo] the repository to aim at; the ambient one when omitted */
export const defaultRun = memoised(metered(ghWithin(GH_READ_TIMEOUT_MS)));

/**
 * a11ign#5169 (the reviewer's finding on agent-org#1108): WHICH `run` STANDS FOR `gh`. The conditional reads are for the gate's own `gh`, and a test's `run` must
 * never be given a REST read it did not make; but the gate's reads reach `readPrs` and `readOpenRows` through WRAPPERS (the first wave's rehearsal and replay,
 * a lane's aim), so `run === defaultRun` is false for every production read and the flag would have selected nothing. A wrapper made of a run that stands for `gh`
 * stands for it too (`standingFor`); one made of anything else does not.
 */
export const standsForGh = new WeakSet<object>([defaultRun]);

/**
 * WHICH `run` READS THE CHECKOUT'S OWN REPOSITORY, with no repository aimed (a11ign/a11ign#5043, agent-org#1093). The narrowing and the due-index are keyed by the
 * repository a read is of, and a lane's `aimed` wrapper (`readLanes`) is a `run` that stands for `gh` and is aimed at another one, so `isGhRun` cannot say
 * it: the gate's `defaultRun`, and the first wave's wrappers made of an ambient `run`, are the ones that take `repoNow()`.
 */
export const ambientRuns = new WeakSet<object>([defaultRun]);

/**
 * #4128: THE RELEASE-BEHIND-MAIN FACTS, at most once an hour (see the comment in `GH_READS`). Through `defaultRun`, the identity the tick already reads as and never another config.
 * @param [where] the directory the hour's facts are kept in; the tick's own unless a caller (a live run) must not write the tick's
 * @param where.stateDir the state directory the hour's facts are kept in
 * @returns `null` is a declaration that will not parse, a stated gap
 */
export function releaseBehindNow({ stateDir = REVIEWER_STATE_DIR }: { stateDir?: string; } = {}): import("../../release-behind-main.ts").RepoFact[] | null {
  try {
    const repositories = homeProjectDeclaration().dora;
    return cachedReleaseBehind({ stateDir, now: Date.now(), read: () => readReleaseBehind({ gh: defaultRun, registry: npmRegistryRead, repositories }) });
  } catch (err) {
    process.stderr.write(`org-health: release-behind-main could not list the dora repositories (${String((err as any)?.message ?? err).split("\n")[0]})\n`);
    return null;
  }
}

/** `defaultRun` with `gh`'s stderr CAPTURED on the error instead of inherited: for a read whose refusal is an answer the caller handles (#3724). */
const capturedRun = memoised(metered(ghWithin(GH_READ_TIMEOUT_MS, { stdio: "pipe" })));

/**
 * The reader a refusal-handling read asks through: the default one is swapped for the capturing one, and a test's `run` stands for `gh` as it is.
 */
export const capturingStderr = (run: (args: string[], repo?: string) => string) => (run === defaultRun ? capturedRun : run);

/** The most `gh` calls one batch has in flight: the other repositories number single digits, and GitHub answers a burst with a secondary limit. */
export const BATCH_MAX_CALLS = 16;

const BATCH_MAX_BUFFER = 256 * 1024 * 1024;

/** How long past a call's own bound the batch's outer wait is held, so the worker reports a call it cut before `execFileSync` kills the worker itself. */
export const BATCH_OUTER_GRACE_MS = 5_000;

/** How many open rows `readOpenRows` asks the code host for (`openRowsOf`, once: `packaging/work-gate.test.ts` pins that the gate asks at this limit and asks once); a list that comes back this long may have been cut, and answers nothing a narrower list could be taken from. A drift between the two turns the fold off, which `work-gate.test.ts` (1a) reads. */
export const OPEN_ROWS_LIMIT = 500;

type OpenRowsList = { label: string | null; limit: number; fields: string[] };

/**
 * `read`, with the `gh` calls it makes FIRST asked together. A rehearsal runs `read` against a `run` that answers every call `[]` and notes it; those
 * calls go out as one batch; then `read` runs for real against the answers. So the commands, their parsing and every verdict are the reader's own, and
 * only WHEN the waiting happens moves. A call the rehearsal did not foresee (the widened page after a full first one) runs on its own as it always did,
 * and an answer is handed out ONCE: asking again is a new read, as it was. A refusal replays as the throw `execFileSync` made.
 *
 * Only for `defaultRun` unless a `batch` is handed in: a test's `run` stands for `gh` and must see its calls one at a time, and `batch` is the seam
 * that shows them arriving together.
 */
export function readWithFirstWaveTogether<T>(read: (run: (args: string[], repo?: string) => string) => T, run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined, log: (line: string) => void = (line) => process.stderr.write(line)): T {
  if (batch === undefined) return read(run);
  const asked: Map<string, { args: string[]; repo: string | undefined; }> = new Map();
  try {
    read(ambientStandingFor(run, (args: string[], repo = activeRepo) => { asked.set(callKey(args, repo), { args, repo }); return "[]"; }));
  } catch (err) {
    log(`NOTE: a reader threw on the rehearsal's empty answers, so its calls run one by one: ${err instanceof Error ? err.message : String(err)}\n`);
    return read(run);
  }
  const calls = [...asked.values()];
  if (calls.length < 2) return read(run);
  const { send, derived } = foldIntoOpenRows(calls);
  let answers;
  try {
    answers = batch(send);
  } catch (err) {
    log(`NOTE: ${calls.length} gh calls could not be batched, so they run one by one: ${err instanceof Error ? err.message : String(err)}\n`);
    return read(run);
  }
  const waiting = new Map(send.map((call, at) => [callKey(call.args, call.repo), answers[at]]));
  const notFolded: typeof calls = [];
  for (const [key, { from, list, call }] of derived) {
    const whole = waiting.get(from);
    const answer = whole !== undefined && !("failed" in whole) ? answerFromOpenRows(whole.stdout, list) : undefined;
    if (answer !== undefined) waiting.set(key, { stdout: answer });
    else notFolded.push(call);
  }
  askTogether({ calls: notFolded, batch, waiting, log });
  return read(ambientStandingFor(run, (args: string[], repo = activeRepo) => {
    const key = callKey(args, repo);
    const answer = waiting.get(key);
    if (answer === undefined) return run(args, repo);
    waiting.delete(key);
    if (!("failed" in answer)) return answer.stdout;
    throw Object.assign(new Error(`Command failed: gh ${args.join(" ")}\n${answer.stderr}`),
      { status: answer.status, stdout: answer.stdout, stderr: answer.stderr, ...(answer.code === undefined ? {} : { code: answer.code }) });
  }));
}

/**
 * @returns the folded call's answer made from the whole list's, in the CONNECTION's shape the by-label reader parses (`labels` as `{ nodes }`), or `undefined` when that list is
 * not a complete array of rows or the label has more rows than one page of the connection holds (a first page that is not the whole answer is never made here)
 */
function answerFromOpenRows(whole: string, { label, limit, fields }: OpenRowsList): string | undefined {
  let rows: any;
  try { rows = JSON.parse(whole); } catch { return undefined; }
  if (!Array.isArray(rows) || rows.length >= OPEN_ROWS_LIMIT) return undefined;
  const hasLabel = (row: any) => Array.isArray(row?.labels) && row.labels.some((rowLabel: any) => rowLabel?.name === label);
  const matched = rows.filter(hasLabel);
  if (matched.length > limit) return undefined;
  const node = (row: any) => Object.fromEntries(fields.map((field) => [field, field === "labels" ? { nodes: row.labels } : row[field]]));
  return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: matched.map(node) } } } });
}

/**
 * A folded call whose list could not answer it (the page came back full, or was refused) is asked as it always was: together with the others like it, in
 * ONE more batch, and never one by one -- those reads were in the first wave before the fold. A single call is left to `run`, which is what a batch of one is.
 * A batch that cannot be made leaves them to `run` too.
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
export function runBatch(calls: { args: string[]; repo: string | undefined; }[], env: NodeJS.ProcessEnv = process.env, callMs: number = GH_READ_TIMEOUT_MS): ({ stdout: string; } | { failed: true; stdout: string; stderr: string; status: number | null; code?: string; })[] {
  const send = (sent: typeof calls) => meteredBatch(sent, heldBudget, (live) => runUnmetered(live, env, callMs), (stderr) => ({ failed: true as const, stdout: "", stderr, status: null }));
  return readMemo.on ? memoisedBatch(calls, send) : send(calls);
}

/**
 * `send`, without the reads the memo holds and without a read asked twice in the batch: each is sent once and answered to every asker. The batch's answers
 * are kept as `defaultRun`'s are -- except that a batch holding a write forgets instead, because its calls run together and a read beside a write is not
 * known to have come first. The key is the call's own repository, as `runUnmetered` aims it (the callers resolve the ambient one themselves).
 */
function memoisedBatch<A extends { stdout: string; } | { failed: true; stdout: string; }>(calls: { args: string[]; repo: string | undefined; }[], send: (sent: typeof calls) => A[]): A[] {
  const keys = calls.map(({ args, repo }) => (readOnlyGh(args) ? callKey(args, repo) : null));
  const answers: (A | undefined)[] = calls.map(() => undefined);
  const sentAt = new Map<string, number>();
  const toSend: number[] = [];
  keys.forEach((key, at) => {
    const held = key === null ? undefined : readMemo.answers.get(key);
    if (held !== undefined) {
      answers[at] = { stdout: held } as A;
      readMemo.hits += 1;
    } else if (key === null || !sentAt.has(key)) {
      if (key !== null) sentAt.set(key, at);
      toSend.push(at);
    }
  });
  const sent = toSend.length === 0 ? [] : send(toSend.map((at) => calls[at]));
  toSend.forEach((at, order) => { answers[at] = sent[order]; });
  const wrote = toSend.some((at) => keys[at] === null);
  keys.forEach((key, at) => {
    if (answers[at] !== undefined || key === null) return;
    answers[at] = answers[sentAt.get(key) as number];
    readMemo.hits += 1;
  });
  if (wrote) forgetReads();
  else toSend.forEach((at) => {
    const answer = answers[at] as A;
    if (!("failed" in answer)) rememberRead(keys[at] as string, answer.stdout);
  });
  return answers as A[];
}

export const forgetReads = () => { readMemo.answers.clear(); readMemo.bytes = 0; };

function rememberRead(key: string, answer: string): void {
  if (readMemo.bytes + answer.length > READ_MEMO_MAX_BYTES) return;
  readMemo.answers.set(key, answer);
  readMemo.bytes += answer.length;
}

/**
 * Does this `gh` call only READ? Anything that cannot be shown to is a write: the cost of a wrong "write" is one repeated read, and of a wrong "read" a stale
 * answer after a change. A GraphQL query is a read and a mutation is not (`graphqlReadOf`); a REST call is a read when it is a GET, and `gh api` makes it a
 * POST by itself when it is given a field or a body without a method.
 */
export function readOnlyGh(args: string[]): boolean {
  if (graphqlReadOf(args)) return true;
  const [head, verb] = args;
  if (head !== "api") return READ_VERBS.has(`${head} ${verb}`);
  if (verb === "graphql") return false;
  const method = methodOf(args);
  if (method !== undefined) return method.toUpperCase() === "GET";
  return !args.some((arg) => /^(-[fF]|--field|--raw-field|--input)/.test(arg));
}

/** `runBatch` without the budget: the calls it is handed are sent. */
function runUnmetered(calls: { args: string[]; repo: string | undefined; }[], env: NodeJS.ProcessEnv, callMs: number) {
  const answers = [];
  for (let from = 0; from < calls.length; from += BATCH_MAX_CALLS) {
    const chunk = calls.slice(from, from + BATCH_MAX_CALLS);
    answers.push(...rows().runTogether({ calls: chunk, env, callMs, graceMs: BATCH_OUTER_GRACE_MS, maxBuffer: BATCH_MAX_BUFFER }));
  }
  return answers;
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
 */
function foldIntoOpenRows(calls: { args: string[]; repo: string | undefined }[]): { send: typeof calls; derived: Map<string, { from: string; list: OpenRowsList; call: (typeof calls)[number] }> } {
  const asked = calls.map((call) => ({ key: callKey(call.args, call.repo), repo: call.repo ?? "", list: openRowsListOf(call.args) }));
  const wholes = new Map<string, { key: string; list: OpenRowsList }>();
  for (const { key, repo, list } of asked) if (list !== null && list.label === null && list.limit === OPEN_ROWS_LIMIT) wholes.set(repo, { key, list });
  const derived = new Map<string, { from: string; list: OpenRowsList; call: (typeof calls)[number] }>();
  for (const [at, { key, repo, list }] of asked.entries()) {
    const whole = wholes.get(repo);
    const foldable = list !== null && list.label !== null && whole !== undefined && list.limit <= OPEN_ROWS_LIMIT && list.fields.every((field) => whole.list.fields.includes(field));
    if (foldable) derived.set(key, { from: whole.key, list, call: calls[at] });
  }
  return { send: calls.filter((call) => !derived.has(callKey(call.args, call.repo))), derived };
}

const callKey = (args: string[], repo: string | undefined) => JSON.stringify([repo ?? "", args]);

const openRowsListOf = (args: string[]): OpenRowsList | null => wholeOpenListOf(args) ?? labelledOpenListOf(args);

/**
 * @returns what a FIRST PAGE of `ticket-port/rows-by-label.ts`'s read of OPEN rows carrying a label asks, or `null` for any other call -- a later page (`after=`), a closed
 * read, or text that is not that reader's query. `limit` is the page size: a label with more rows than that is not answered from the open list (`answerFromOpenRows`).
 */
function labelledOpenListOf(args: string[]): OpenRowsList | null {
  if (!isRowsByLabelRead(args) || args.some((arg) => arg.startsWith("after="))) return null;
  const query = args.find((arg) => arg.startsWith("query=")) ?? "";
  const asked = /issues\(states:OPEN,labels:\[\$label\],first:(\d+),after:\$after[^)]*\)\{pageInfo\{hasNextPage endCursor\} nodes\{(.*)\}\}\}\}$/.exec(query);
  const label = args.find((arg) => arg.startsWith("label="))?.slice("label=".length);
  return asked === null || label === undefined ? null : { label, limit: Number(asked[1]), fields: topLevelFields(asked[2]) };
}

/** @returns what `issue list --state open --limit N --json F` asks (the whole open list, which is no search), or `null` for any other call (an extra flag is a different question, and is never folded) */
function wholeOpenListOf(args: string[]): OpenRowsList | null {
  const rest = args.slice(4);
  const shaped = args.slice(0, 4).join(" ") === "issue list --state open" && rest.length === 4 && rest[0] === "--limit" && rest[2] === "--json" && /^\d+$/.test(rest[1]);
  return shaped ? { label: null, limit: Number(rest[1]), fields: rest[3].split(",") } : null;
}

function ambientStandingFor<W extends object>(run: object, wrapper: W): W {
  if (ambientRuns.has(run)) ambientRuns.add(wrapper);
  return standingFor(run, wrapper);
}

export function standingFor<W extends object>(run: object, wrapper: W): W {
  if (standsForGh.has(run)) standsForGh.add(wrapper);
  return wrapper;
}

/** How many open pull requests one repository's list can hold before the gate stops seeing the oldest (as it always has: `gh`'s own `--limit`). */
export const OPEN_PRS_LIMIT = 100;

/** What `readPrs` hands the scopes-aware read: how `gh` is run, the conditional reader, the tick's scopes, the memory file's path and the clock. */
export type ScopesReadPr = Readonly<{ run: (args: string[]) => string; conditional: ConditionalReads | null; scopes: Scope[] | null; memoryPath: string | undefined; nowMs: number; }>;

/** @returns `gh`'s arguments for the open list, newest `limit` first */
export function openPrsArgs(limit: number): string[] {
  return rows().openPullListArgs(limit, prFields());
}

/**
 * What a test stands in for the marker, the state directory and `gh api`, so the gate's OWN selection of the conditional reader (`isGhRun`, through the
 * first wave's wrappers) can be walked without a host or a `gh`; `null` is the real one.
 */
let conditionalSource: ((repo: string | undefined) => ConditionalReads | null) | null = null;

export function useConditionalSource(source: ((repo: string | undefined) => ConditionalReads | null) | null): void {
  conditionalSource = source;
}

/**
 * The conditional reads for `repo` (`undefined` is the ambient one), or `null` when `gate.restConditional` is off: the marker is read WHEN A READ IS MADE, so
 * a tick sees one answer and a change lands on the next.
 */
export function conditionalFor(repo: string | undefined): ConditionalReads | null {
  if (conditionalSource !== null) return conditionalSource(repo);
  return restConditionalOn() ? { ask: ghAskWithin(GH_READ_TIMEOUT_MS), dir: stateEntryPath(GATE_VALIDATORS_DIR), now: Date.now(), repo: repo ?? repoNow() } : null;
}

/** How many REST reads this process asked and how many were answered `304`: the tick logs it, and the live hour's "304 share" is read from that line. */
export const restReads = { asked: 0, notModified: 0 };

/** A kept detail is asked again at this age whatever else is true of it: `main` moving under a pull request moves nobody's `updated_at`. */
export const KEPT_READ_MAX_AGE_MS = 10 * 60_000;

/** What one `gh pr list` of a repository costs in GraphQL points, MEASURED 2026-10-05 (above): a first page of 20, and the full 100. */
export const PR_LIST_POINTS = { firstPage: 1, full: 7 };

/** Runs `read` with a conditional GET over the kept validators, and writes them back (and counts the 304s) whether `read` finished or threw. */
export function restPages({ ask, dir, now }: ConditionalReads, read: (get: (path: string, reduce: (body: any) => any) => any) => void): void {
  const held = readValidators(dir);
  const reader = conditionalGate({ held, ask, now });
  try {
    read(reader.read);
  } finally {
    restReads.asked += reader.reads.asked;
    restReads.notModified += reader.reads.notModified;
    saveValidators({ out: dir, held, now });
  }
}

/**
 * agent-org#1636: THE CLOSED ROWS AND PULL REQUESTS THAT STILL OWE AN ANSWER ARE KEPT FOR `KEPT_ANSWERS_MAX_AGE_MS`, when `gate.restConditional` is on. They are the dearest list the gate asks
 * (one GraphQL point per answer label per kind, every tick) and the one that moves least: a row is on it only after it was closed with an `answer:` label kept on it. `signature` is the
 * labels asked for, so a session that is new (or ended) is asked for at once; the age is the one place this makes a reading later, by at most the age, of a question nobody has answered yet.
 * `read` is what the gate always made; a `null` (refused) is never kept, and a flag off, or a run that is not `gh`, is `read()` as it was.
 */
export const KEPT_ANSWERS_MAX_AGE_MS = 5 * 60_000;

/** Where the whole open list is remembered per repository, so a webhook tick re-reads only the pull requests its scopes name (`pr-list-memory.ts`). */
export const OPEN_PRS_MEMORY = "open-prs-memory.json";

/** The variable `work-tick.ts` names the tick's scopes in (`TICK_SCOPES_ENV`): this file reads it without importing the tick. */
export const TICK_SCOPES_ENV = "A11Y_TICK_SCOPES_FILE";

/** A remembered list older than this is read whole again: the reconcile that catches what no event named. */
export const MAX_UNCHANGED_SECONDS = DEFAULT_RECONCILE_MINUTES * 60;

/** Where a truncated pull request's paged file list is remembered between ticks: each tick is a fresh process, so memory would not outlive one. */
export const PAGED_FILES_CACHE = "truncated-pr-files.json";

/** How many paged lists the cache keeps. A version PR's head moves with every push to `main`, so an unbounded file would grow for as long as it lives. */
export const PAGED_FILES_KEPT = 20;

/**
 * Every `git` spawn in this file, stripped of the `GIT_*` redirects git exports into a hook environment.
 * `git-env.ts`'s header records the incident: fifteen commits landed in the wrong checkout because an
 * inherited `GIT_DIR` beat `cwd`. This tick runs under systemd, where the environment is not one a
 * person typed and is therefore not one anybody has looked at.
 */
export const defaultSpawn = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: "utf8", env: sandboxGitEnv() });

/**
 * Each open pull request with `checksPending`: a check of its NEWEST run per name is still running. The idle-claimant reading counts that as a wait
 * (#2999), and it is decided HERE, through `newestPerName` and `stillRunning`, so there is one reader of the rollup and one meaning of "running".
 */
export function withChecksPending(prs: any[]) {
  return prs.map((pr) => ({ ...pr, checksPending: newestPerName(pr?.statusCheckRollup ?? []).some(stillRunning) }));
}
