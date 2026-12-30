/** The repeat classes: the wakes, reviews, queue entries, compactions, first turns and CI runs that repeat an earlier one, each with its count, dollars and tokens. */
import { reviewerTarget } from "../../../readings/wakes-per-row.ts";
import type { Tokens, TraceEvent } from "../../store.ts";
import { costOf } from "../../store.ts";
import { subjectOf, subjectsOf } from "../../store/subjects/cause-key.ts";
import { FIRST_RANK_PERCENT, NOT_DERIVABLE, NOT_HELD } from "../constants.ts";
import type { RedeliveredCause, RepeatClass } from "../index.types.ts";
import { prKey, subjectKeys } from "../pull-keys.ts";
import type { Keys } from "../pull-keys.types.ts";
import { allTokens, isInWeek, nearestRank, total } from "../tallies.ts";
import type { CauseEntries, QueueExitLookup, QueueReentry, RepeatContext, RepeatDelivery, RepeatedWake, ReviewedPullRequest } from "./repeat-classes.types.ts";
import { addTokensAndCost, CHANGES, classOf, priceOnce, splitOf, sumPriced, totalOf } from "./repeat-pricing.ts";
import type { Part, Priced } from "./repeat-pricing.types.ts";

/** The store does not hold the deferral log yet, so no deferred wait is read. */
const IS_DEFERRAL_LOG_HELD = false;

const DEFERRED_MARK = "@deferred:";

/** What counts as a change to an order's subject: the claim, a release, or a wait label going on or off. A head moving counts only for a key that names a head. */
const CHANGE_KINDS = new Set(["claimed", "released", "labeled", "unlabeled"]);

/** The head a pull request's key carries (`worker-2667/pr-checks-failing/pr-2669/ed8208fe`): the gate's short prefix of the sha. A settled-red key may end `/conflicting` or `/refail-<n>` after it. */
const HEAD_OF_KEY = /\/pr-(?:[\w.-]+#)?\d+\/([0-9a-f]{7,40})(?:\/(?:conflicting|refail-\d+))?$/;

/**
 * The three parts of a cause's repeats, each priced once, so they add up to the cause.
 * @param members the repeats of one gate cause
 * @param turnsOfWake the turns of each wake, by wake id
 * @param claimed the ids of the turns another class has already priced
 */
const partsOf = (members: ReturnType<typeof repeatsOf>, turnsOfWake: RepeatContext["turnsOf"]["wake"], claimed: Set<string>) => (Object.fromEntries(CHANGES.map((change) => {
  const own = members.filter((member) => member.change === change);
  return [change, { count: own.length, priced: priceOnce(own.flatMap(({ wake }) => turnsOfWake.get(wake.id) ?? []), claimed, "whole") }];
})) as Record<typeof CHANGES[number], Part>);

/**
 * The wakes of the week that repeat an order their session already had, each with its ledger key, the time since that key was last delivered (in this week or before it) and
 * whether the order's subject changed in between.
 * @param events the store's events, in any order
 * @param at the week's start
 * @param keys the repository and rows the events name
 */
function repeatsOf(events: TraceEvent[], at: number, keys: Keys) {
  const record = githubRecord(events, keys);
  const lastDelivered: Map<string, number> = new Map();
  const repeats: RepeatedWake[] = [];
  const wakes = events.filter((event) => event.kind === "wake" && event.causeKey).toSorted((a, b) => a.at - b.at);
  for (const wake of wakes) {
    const again = noteDelivery(wake, lastDelivered);
    if (again && isInWeek(wake, at)) repeats.push({ wake, ...again, change: changeOf({ wake, gapMs: again.gapMs }, record, keys) });
  }
  return repeats;
}

/**
 * The ledger key of `wake` and the time since `lastDelivered` had that key (`null` for its first delivery); `wake` is noted there as its last.
 * @param wake the wake being delivered
 * @param lastDelivered the time each ledger key was last delivered, updated with this wake
 */
function noteDelivery(wake: TraceEvent, lastDelivered: Map<string, number>) {
  const key = `${wake.session}\t${String(wake.causeKey).split(DEFERRED_MARK)[0]}`;
  const before = lastDelivered.get(key);
  lastDelivered.set(key, wake.at);
  return before === undefined ? null : { key, gapMs: wake.at - before };
}

/**
 * What GitHub saw of each row and pull request, by subject key.
 * @param events the store's events; only the GitHub ones are read
 * @param keys the repository and rows the subject keys are read in
 */
function githubRecord(events: TraceEvent[], keys: Keys) {
  const record: Map<string, TraceEvent[]> = new Map();
  const githubEvents = events.filter((candidate) => candidate.source === "github");
  for (const event of githubEvents) {
    for (const subject of subjectKeys(event, keys)) record.set(subject, [...(record.get(subject) ?? []), event]);
  }
  return record;
}

/**
 * Whether the order's subject changed between the previous delivery of its key and this repeat, from the store's GITHUB record alone. The subject is the one THE KEY names (not the
 * session's name: a worker's row is the store's attribution, not the order's), so a key that names none is `unexplained`, like a subject the store holds no GitHub event for: with no
 * record, "nothing changed" is not a finding. A change is in (previous delivery, this one]; one at the previous delivery's own instant is what that delivery answered.
 * @param delivery the repeat's wake and the time since its key was last delivered
 * @param delivery.wake the wake that repeats the order
 * @param delivery.gapMs the time since the key was last delivered
 * @param record what GitHub saw of each subject, as `githubRecord` keys it
 * @param keys the repository and rows the subject keys are read in
 */
function changeOf({ wake, gapMs }: RepeatDelivery, record: Map<string, TraceEvent[]>, keys: Keys): typeof CHANGES[number] {
  const key = String(wake.causeKey);
  const held = subjectKeys({ ...subjectOf(key), ...subjectsOf(key) }, keys).flatMap((subject) => record.get(subject) ?? []);
  if (held.length === 0) return "unexplained";
  const head = HEAD_OF_KEY.exec(key.split(DEFERRED_MARK)[0])?.[1];
  const isMovedAway = (event: TraceEvent) => head !== undefined && event.kind === "head_moved" && typeof event.headSha === "string" && !event.headSha.startsWith(head);
  const isAfterChange = held.some((event) => event.at > wake.at - gapMs && event.at <= wake.at && (CHANGE_KINDS.has(event.kind) || isMovedAway(event)));
  return isAfterChange ? "afterChange" : "unchanged";
}

/** The per-call figure the chairman gave for a compaction's summary call (a11ign#4437, 2026-10-09). An ESTIMATE, printed as one: it is in no dollar figure. */
export const COMPACTION_SUMMARY_ESTIMATE_USD = 0.1;

const deferredWaits = (): RepeatClass => ({ id: "deferred", label: "deferred waits", count: 0, dollars: IS_DEFERRAL_LOG_HELD ? 0 : NOT_HELD, floor: false, tokens: 0 });

/**
 * The headline: the dollars of the classes that have a derivation, a floor when any class has a turn it could not price (the tokens are every class's: they are measured).
 * @param classes the repeat classes of one week
 */
export function repeatTotal(classes: RepeatClass[]) {
  const priced = classes.filter((entry) => typeof entry.dollars === "number");
  return { dollars: priced.reduce((sum, entry) => sum + (entry.dollars as number), 0), floor: classes.some((entry) => entry.floor), tokens: classes.reduce((sum, entry) => sum + entry.tokens, 0) };
}

/**
 * Every class for one week, the whole-turn ones before the input-side ones: the ORDER is the definition of who claims a turn.
 * @param context the week's events, turns, keys and claimed turns
 */
export function repeatClasses(context: RepeatContext) {
  return [redelivered(context), rereviews(context), requeues(context), compactions(context), preambles(context), ciReruns(context), deferredWaits()];
}

function redelivered({ events, turnsOf, at, claimed, keys }: RepeatContext) {
  const repeats = repeatsOf(events, at, keys);
  const { causes, parts } = causesOf(repeats, turnsOf.wake, claimed);
  const whole = (Object.fromEntries(CHANGES.map((change) => [change, totalOf(parts.map((own) => own[change]))])) as Record<typeof CHANGES[number], Part>);
  return { ...classOf({ id: "redelivered", label: "re-delivered orders", count: repeats.length }, sumPriced(CHANGES.map((change) => whole[change].priced))), causes, split: splitOf(whole) };
}

const worth = (row: RedeliveredCause) => (typeof row.dollars === "number" ? row.dollars : -1);
/**
 * The repeats by gate cause (the wake's own `cause`). A repeat whose key carries `@deferred` is the same order re-sent after a deferral, and is its own row: a deferral retry and a wake that was
 * delivered anyway are different defects. Dollars are priced once per turn through the shared `claimed`, so the rows add up to the class; the dearest cause is first, repeats beside it.
 * Each cause's repeats are split after a change / unchanged / unexplained (`changeOf`), and the three parts are priced apart and added for the cause, so the split adds up to the cause by construction.
 * A cause with no derivable dollars sorts after every priced one, never as a free one.
 * @param repeats the repeats of the week
 * @param turnsOfWake the turns of each wake, by wake id
 * @param claimed the ids of the turns another class has already priced
 */
function causesOf(repeats: ReturnType<typeof repeatsOf>, turnsOfWake: RepeatContext["turnsOf"]["wake"], claimed: Set<string>): CauseEntries {
  const entries = [...repeatsByCause(repeats)].map(([group, members]) => causeEntry({ group, members, turnsOfWake, claimed }));
  entries.sort((a, b) => worth(b.row) - worth(a.row) || b.row.count - a.row.count || b.row.tokens - a.row.tokens || a.row.cause.localeCompare(b.row.cause) || Number(a.row.deferred) - Number(b.row.deferred));
  return { causes: entries.map(({ row }) => row), parts: entries.map(({ parts }) => parts) };
}

function repeatsByCause(repeats: ReturnType<typeof repeatsOf>) {
  const groups: Map<string, typeof repeats> = new Map();
  for (const repeat of repeats) {
    const group = `${repeat.wake.cause ?? "unknown"}\t${String(repeat.wake.causeKey).includes(DEFERRED_MARK)}`;
    groups.set(group, [...(groups.get(group) ?? []), repeat]);
  }
  return groups;
}

function causeEntry({ group, members, turnsOfWake, claimed }: { group: string; members: ReturnType<typeof repeatsOf>; turnsOfWake: RepeatContext["turnsOf"]["wake"]; claimed: Set<string>; }) {
    const [cause, deferred] = group.split("\t", 2);
    const parts = partsOf(members, turnsOfWake, claimed);
    const priced = sumPriced(CHANGES.map((change) => parts[change].priced));
    const money = classOf({ id: group, label: cause, count: members.length }, priced);
    return { parts, row: ({
      cause, deferred: deferred === "true", count: members.length, keys: new Set(members.map(({ key }) => key)).size, medianGapMs: nearestRank(members.map(({ gapMs }) => gapMs), FIRST_RANK_PERCENT),
      dollars: money.dollars, floor: money.floor, tokens: money.tokens, unpriced: priced.unpriced, split: splitOf(parts) } as RedeliveredCause) };
}

function rereviews({ events, turns, keys, at, claimed }: RepeatContext) {
  const pulls = [...byPullRequest(events, "reviewed", keys)].map(([key, reviews]) => ({ key, reviews, later: reviews.slice(1).filter((review) => isInWeek(review, at)) }));
  const count = total(pulls.map(({ later }) => later.length));
  const between = pulls.filter(({ later }) => later.length > 0).flatMap((pull) => turnsBetweenReviews(pull, { turns, keys, at }));
  return classOf({ id: "rereview", label: "re-reviews", count }, priceOnce(between, claimed, "whole"));
}

function turnsBetweenReviews({ key, reviews, later }: ReviewedPullRequest, { turns, keys, at }: Pick<RepeatContext, "turns" | "keys" | "at">) {
  const reviewers = turns.filter((turn) => { const target = reviewerTarget(turn.session, keys.rowRepo); return target !== null && `${target.repo}#${target.number}` === key; });
  const last = later.at(-1);
  return last === undefined ? [] : reviewers.filter((turn) => turn.at > reviews[0].at && turn.at <= last.at && isInWeek(turn, at));
}

/**
 * The events of one kind, by pull request key, in time order.
 * @param events the store's events
 * @param kind the event kind to group
 * @param keys the repository and rows the pull request keys are read in
 */
function byPullRequest(events: TraceEvent[], kind: string, keys: Keys) {
  const groups: Map<string, TraceEvent[]> = new Map();
  const matching = events.filter((candidate) => candidate.kind === kind && typeof candidate.pr === "number").toSorted((a, b) => a.at - b.at);
  for (const event of matching) {
    const key = prKey(keys, event.repo, (event.pr as number));
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return groups;
}

function requeues({ events, keys, at, claimed, turnsOf }: RepeatContext) {
  const exits = byPullRequest(events, "removed_from_merge_queue", keys);
  const again = [...byPullRequest(events, "added_to_merge_queue", keys)].flatMap(([key, entries]) => entries.flatMap((entry, index) => (index === 0 || !isInWeek(entry, at) ? [] : { key, entry, previous: entries[index - 1] })));
  const between = again.flatMap((requeue) => turnsSinceQueueExit(requeue, { exits, keys, turnsOfRow: turnsOf.row }));
  return classOf({ id: "requeue", label: "re-queues", count: again.length }, priceOnce(between, claimed, "whole"));
}

function turnsSinceQueueExit({ key, entry, previous }: QueueReentry, { exits, keys, turnsOfRow }: QueueExitLookup) {
  const exit = (exits.get(key) ?? []).findLast((candidate) => candidate.outcome === "unmerged" && candidate.at < entry.at);
  const from = exit?.at ?? previous.at;
  return (keys.prRows.get(key) ?? []).flatMap((row) => (turnsOfRow.get(row) ?? []).filter((turn) => turn.at > from && turn.at <= entry.at));
}

function compactions({ events, turnsOf, at, claimed }: RepeatContext): RepeatClass {
  const made = events.filter((event) => event.kind === "compaction" && isInWeek(event, at));
  const after = made.flatMap((event) => (turnsOf.session.get(event.session) ?? []).filter((turn) => !turn.sidechain && turn.at > event.at).slice(0, 1));
  const summaries = summaryCalls(made);
  const money = classOf({ id: "compaction", label: "compactions (re-read of the window after each, and the summary call)", count: made.length }, sumPriced([priceOnce(after, claimed, "input"), summaries.priced]));
  return { ...money, floor: money.floor || summaries.unmeasured > 0, unmeasured: summaries.unmeasured };
}

/**
 * The compactions' own summary calls: priced from the usage the store holds for each, counted `unmeasured` where it holds none. A call is not a turn, so it never
 * touches `claimed`; a measured one with no price is unpriced (a floor), never 0.
 * @param made the compaction events of the week
 */
function summaryCalls(made: TraceEvent[]) {
  const priced: Priced = { dollars: 0, tokens: 0, floor: false, priced: 0, unpriced: 0 };
  const measured = made.filter((event) => event.tokens);
  for (const event of measured) addTokensAndCost(priced, allTokens((event.tokens as Tokens)), costOf(event.model, (event.tokens as Tokens)));
  return { priced, unmeasured: made.length - measured.length };
}

function preambles({ events, turnsOf, at, claimed }: RepeatContext) {
  const bySession: Map<string, TraceEvent[]> = new Map();
  const wakes = events.filter((event) => event.kind === "wake").toSorted((a, b) => a.at - b.at);
  for (const wake of wakes) bySession.set(wake.session, [...(bySession.get(wake.session) ?? []), wake]);
  const later = bySession.values().toArray().flatMap((wakes) => wakes.slice(1)).filter((wake) => isInWeek(wake, at));
  const first = later.flatMap((wake) => (turnsOf.wake.get(wake.id) ?? []).filter((turn) => !turn.sidechain).slice(0, 1));
  return classOf({ id: "preamble", label: "preamble reloads at each wake after the first", count: later.length }, priceOnce(first, claimed, "input"));
}

function ciReruns({ events, keys, at }: RepeatContext): RepeatClass {
  const runs = events.filter((event) => event.kind === "ci_run" && typeof event.pr === "number");
  const seen = new Set();
  const again = runs.toSorted((a, b) => a.at - b.at).filter((run) => {
    const key = `${prKey(keys, run.repo, (run.pr as number))}\t${run.name}`;
    const isRepeat = seen.has(key);
    seen.add(key);
    return isRepeat && isInWeek(run, at);
  });
  const ms = again.reduce((sum, run) => sum + Math.max(0, (run.completedAt ?? run.startedAt ?? 0) - (run.startedAt ?? 0)), 0);
  return { id: "ci-rerun", label: "CI re-runs", count: again.length, dollars: NOT_DERIVABLE, floor: false, tokens: 0, ms };
}
