/**
 * The hold of a run parked on a person (HEY-404): its open pull requests are kept out of the merge queue while it waits on an unanswered `session` ask, or ended `needs-human` for an item of the escalation list, unless the wait is marked
 * `"holdsMerge": false`. It is one more reason on the record of `merge-holds.json`, placed and lifted by the sweep like any other. An answer alone ends nothing: after it, the run ending with a result, a push, or the run waiting only for its
 * pull request to merge does. PURE.
 *
 * @module
 */
import type { PullFeedback } from "../../plugins/contracts/code-host-pull-feedback.ts";
import { HOLD_OWN_JOBS } from "../../pulls/red-pr.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { ciSinceOf } from "../ci-spend/view.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isHeard, resultOf, runsOf, type AnswersFile } from "../session-asks/session-answers.ts";
import { askCut, type SessionWait } from "../wait-on/wait-types.ts";
import type { Hold, Holds } from "./decide.ts";

/**
 * Why a parked run holds a pull request: the ask (or, with `needsHuman`, the reason the run stopped for), the `at` of the note that declared it, and the pull request's `head` as last read while the ask was open.
 * `answered` marks one that is no longer open, and `dropped` one its run waits on no more although nobody answered it.
 */
export type AskHold = Readonly<{ text: string; at: number; head?: string; answered?: true; dropped?: true; needsHuman?: true }>;

/** The outcomes that answer what a hold was for. */
export const LIFTING_OUTCOMES: ReadonlySet<string> = new Set(["reviewed", "ready-pr"]);

/** The tickets of one run, whose first names it. */
type Run = readonly Entry[];

/** What a run is parked on now, and the ticket it is for. */
type Standing = Readonly<{ key: string; ask: AskHold }>;

/** The `session` waits of the note of `entry`. */
const sessionWaitsOf = (entry: Entry): SessionWait[] => (entry.working?.waits ?? []).filter((wait): wait is SessionWait => wait.kind === "session");

/** Whether the run of `entry` is parked on waits that it says do not concern its pull request, so no round's hold is wanted until it is woken. */
export function parksClearOfMerge(entry: Entry): boolean {
  const waits = entry.working?.waits ?? [];
  if (entry.phase !== "running" || entry.working?.woke !== undefined || waits.length === 0) return false;
  return waits.every((wait) => wait.kind === "session" && wait.holdsMerge === false);
}

/** `held` with each pull request's `ask` brought up to what the runs of `queue` are parked on, by the session's `answers`. A record only an ask wants is made `forPerson`, so it goes once the ask does. */
export function withAsks(held: Holds, queue: Queue, answers: AnswersFile): Holds {
  const runs = runsOf(queue);
  const standing = new Map(runs.flatMap((run) => standingOf(run, answers)));
  const kept = Object.entries(held).map(([url, hold]) => [url, standing.has(url) ? hold : closedAsk(runs, { url, hold }, answers)] as const);
  const asked = [...standing].map(([url, { key, ask }]) => [url, askedHold(held[url], { key, ask })] as const);
  return Object.fromEntries([...kept, ...asked]);
}

/** The record of a pull request held by `known` until now, with the `ask` it is standing under for the ticket `key`, which the record is then for. The head already read is kept for the same declaration only: a newer one may follow a push. */
function askedHold(known: Hold | undefined, { key, ask }: Standing): Hold {
  if (known === undefined) return { key, since: ask.at, refused: true, forPerson: true, ask };
  const head = known.ask?.at === ask.at ? known.ask.head : undefined;
  return { ...known, key, ask: head === undefined ? ask : { ...ask, head } };
}

/** Each open pull request of `run` with what the run is parked on, by the session's `answers`, or none. */
function standingOf(run: Run, answers: AnswersFile): [string, Standing][] {
  const [first] = run;
  const ask = needsHumanAsk(first) ?? sessionAsk(run, answers);
  if (ask === null) return [];
  return pullUrlsOf(run).map((url) => [url, { key: first.ticket.key, ask }]);
}

const pullUrlsOf = (run: Run): string[] => [...new Set(run.flatMap((entry) => openPulls(entry).map(({ url }) => url)))];

/** The first `session` ask of the running `run` that concerns its pull request and whose result, by the `answers`, the worker has not heard ({@link isHeard}), or null. */
function sessionAsk(run: Run, answers: AnswersFile): AskHold | null {
  const [first] = run;
  const note = first.working;
  if (first.phase !== "running" || note === undefined) return null;
  const keys = run.map((entry) => entry.ticket.key);
  const open = sessionWaitsOf(first).find((wait) => wait.holdsMerge !== false && !isHeard(answers, keys, { ask: wait.ask, at: note.at, since: ciSinceOf(first) }));
  return open === undefined ? null : { text: open.ask, at: note.at };
}

/**
 * The stop of a run for an item of the escalation list, as an ask, or null. The board's stops for its own failures name no item.
 * The run's `phase` says it is over, its `outcome` how, and `finishedAt` when.
 */
function needsHumanAsk({ phase, outcome, finishedAt }: Entry): AskHold | null {
  if (phase !== "finished" || outcome?.kind !== "needs-human") return null;
  if (outcome.escalation === undefined || outcome.holdsMerge === false) return null;
  return { text: outcome.reason, at: finishedAt ?? 0, needsHuman: true };
}

/** The record `hold` of `url`, which no ask of `runs` stands on now, without its `ask` once that is over, else with the ask marked answered once the session's `answers` or the run say it is. */
function closedAsk(runs: readonly Run[], { url, hold }: Readonly<{ url: string; hold: Hold }>, answers: AnswersFile): Hold {
  const { ask, ...rest } = hold;
  if (ask === undefined) return hold;
  const run = runs.find((each) => each.some((entry) => entry.ticket.key === hold.key));
  if (run === undefined || hasEnded(run, url)) return rest;
  const isAnswered = hasAnswer(run, ask, answers);
  if (isOver(run[0], { url, ask, isAnswered })) return rest;
  return { ...rest, ask: isAnswered ? { ...ask, answered: true } : { ...ask, dropped: true } };
}

/** Whether `run` knows the pull request at `url` merged or closed. A retried run no longer lists what its first run opened, which ends nothing. */
const hasEnded = (run: Run, url: string): boolean => run.some((entry) => ["merged", "closed"].includes(entry.pullStates?.[url] ?? ""));

/** Whether the `ask`, which stands no more, was answered: a stop for a person is once it no longer stands, a session ask once the `answers` hold one for that declaration of `run`. */
function hasAnswer(run: Run, ask: AskHold, answers: AnswersFile): boolean {
  if (ask.answered === true || ask.needsHuman === true) return true;
  return resultOf(answers, run.map((entry) => entry.ticket.key), { ask: ask.text, at: ask.at, since: ciSinceOf(run[0]) }) !== null;
}

/** Whether the run of `entry` has ended what its `ask` held `url` for, other than by a push, given whether it `isAnswered`. */
function isOver(entry: Entry, { url, ask, isAnswered }: Readonly<{ url: string; ask: AskHold; isAnswered: boolean }>): boolean {
  if (entry.phase === "finished" && LIFTING_OUTCOMES.has(entry.outcome?.kind ?? "")) return true;
  if (isMarkedClear(entry, ask)) return true;
  return isAnswered && waitsOnlyToMerge(entry, url);
}

/** Whether the run of `entry` has since said that the wait of `text`, the ask, does not concern its pull request. */
function isMarkedClear(entry: Entry, { text }: AskHold): boolean {
  if (entry.outcome?.kind === "needs-human" && entry.outcome.holdsMerge === false) return true;
  return sessionWaitsOf(entry).some((wait) => wait.ask === text && wait.holdsMerge === false);
}

/** Whether the running run of `entry` waits for pull requests to merge and for nothing else, `url` among them: a hold would keep it waiting for good. */
function waitsOnlyToMerge(entry: Entry, url: string): boolean {
  const waits = entry.working?.waits ?? [];
  if (entry.phase !== "running" || !waits.every((wait) => wait.kind === "pullRequest" && wait.until === "merged")) return false;
  return waits.some((wait) => wait.kind === "pullRequest" && wait.url === url);
}

/**
 * The `ask` once the pull request is read at `head`, or null when that is a push by the run since the ask was answered. Only a running run (`isRunning`) pushes: a head that moves under a finished one is the board's own update from the base.
 */
export function askAtHead(ask: AskHold, head: string, { isRunning }: Readonly<{ isRunning: boolean }>): AskHold | null {
  const isPush = isRunning && ask.answered === true && ask.head !== undefined && ask.head !== head;
  return isPush ? null : { ...ask, head };
}

/** The card's line for the hold of the ask `text` of the run `key`, which is `answered` once it is, or `dropped` when the run let it go unanswered. */
export function askHoldLine(key: string, { text, answered, dropped }: AskHold): string {
  if (dropped === true) return `Kept out of the merge queue until a run of ${key} ends ready-pr or reviewed: its ask was never answered`;
  if (answered === true) return `Kept out of the merge queue until ${key} pushes or ends its run: its ask was answered`;
  return `Kept out of the merge queue until ${key}'s ask is answered: ${askCut(text)}`;
}

/** `read` of a pull request the board holds by `hold`, without the checks that are red because of an ask's hold: they are no trouble of the worker's. */
export function withoutHeldJobs(hold: Hold | undefined, read: PullFeedback): PullFeedback {
  if (hold?.ask === undefined) return read;
  return { ...read, failing: read.failing.filter((name) => !HOLD_OWN_JOBS.includes(name)), failures: read.failures.filter(({ name }) => !HOLD_OWN_JOBS.includes(name)) };
}
