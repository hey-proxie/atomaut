/** What the scorecard reads of each ticket (HEY-636): every run, retry and pull request of a key added up, an event written twice counted once. PURE. */
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { OutcomeRecord, OutcomeReview, PriceRow } from "../outcomes/index.types.ts";
import { latestOutcomes } from "../outcomes/outcome-record.ts";
import { runViewOf } from "../outcomes/rollup.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";
import { blockedStretches, repositoriesByTicket, UNKNOWN_REPOSITORY } from "../retro-figures/samples.ts";
import { cardsOf, isPersonAct, repliesOf } from "./human-time.ts";
import type { Blocked, Found, Own, ScorecardSources, Spend, Standing, TicketFacts } from "./scorecard.types.ts";

/** Why the board queues a ticket again while its plan goes on. */
const PLAN_GOES_ON: ReadonlySet<string> = new Set(["next-step", "next-pass", "continue", "step-round"]);

/** Every ticket `sources` name. PURE. */
export function ticketsOf(sources: ScorecardSources): TicketFacts[] {
  const found = foundIn(sources);
  const blocked = Map.groupBy(blockedStretches(sources), ({ ticket }) => ticket);
  const repositories = repositoriesByTicket(sources);
  const hosted = hostMerges(sources);
  return [...new Set([...found.keys(), ...blocked.keys()])].map((ticket): TicketFacts => {
    const own = ownOf(found.get(ticket) ?? { events: [], records: [], entry: undefined }, hosted);
    const waits = (blocked.get(ticket) ?? []).map(({ at, ms }): Blocked => ({ from: ms === null ? null : at - ms, to: at }));
    const named = repositories.get(ticket) ?? [];
    return { ticket, repositories: named.length > 0 ? named : [UNKNOWN_REPOSITORY], ...factsOf(own, sources.prices ?? []), ...peopleOf(own), blocked: waits };
  });
}

/** What `record`, `outcomes` and `queue` hold of each ticket either of the first two names. PURE. */
function foundIn({ record, outcomes, queue }: ScorecardSources): ReadonlyMap<string, Found> {
  const events = Map.groupBy(record?.events ?? [], ({ ticket }) => ticket);
  const records = Map.groupBy(latestOutcomes(outcomes ?? []), ({ ticket }) => ticket);
  const eventsOf = (ticket: string): RetroEvent[] => withReasons(events.get(ticket) ?? [], queue?.runLog?.[ticket] ?? []);
  return new Map([...new Set([...events.keys(), ...records.keys()])].map((ticket) =>
    [ticket, { events: eventsOf(ticket), records: records.get(ticket) ?? [], entry: queue?.entries.find((each) => each.ticket.key === ticket) }]));
}

/** The `events` of a ticket, a requeue written before the record kept why given the reason the queue's run log, `logged`, still holds for that time. PURE. */
function withReasons(events: readonly RetroEvent[], logged: readonly RunEvent[]): RetroEvent[] {
  const reasons = new Map(logged.flatMap((event) => (event.kind === "requeued" ? [[event.at, event.why] as const] : [])));
  return events.map((event) => (event.kind === "requeued" && event.why === undefined ? { ...event, why: reasons.get(event.at) } : event));
}

/** When the code host says each merged pull request of `pulls` was merged, by address. PURE. */
const hostMerges = ({ pulls }: ScorecardSources): ReadonlyMap<string, number> =>
  new Map((pulls ?? []).flatMap((each) => (each.pulls ?? []).map(({ url, mergedAt }) => [url, Date.parse(mergedAt)] as const)));

/** The pull requests of a ticket and their merges, from what was `found` of it and the merges the code host `hosted`. PURE. */
function ownOf(found: Found, hosted: ReadonlyMap<string, number>): Own {
  const { events, entry } = found;
  const queued = entry === undefined ? [] : pullsOf(entry).map(({ url }) => url);
  const seen = new Map(events.filter(({ kind }) => kind === "merged").map(({ url = "", at }) => [url, at] as const));
  const pulls = pullsIn(found, queued, new Set([...hosted.keys(), ...seen.keys()]));
  const merges = pulls.flatMap((url) => {
    const at = hosted.get(url) ?? seen.get(url);
    return at === undefined ? [] : [[url, { at, seen: seen.get(url) ?? at }] as const];
  });
  return { ...found, pulls, merges: new Map(merges) };
}

/** The pull requests of a ticket, from the `events` and `records` found of it and those the queue names in `queued`: one a retry replaced is left out unless it is in `merged`. PURE. */
function pullsIn({ events, records }: Found, queued: readonly string[], merged: ReadonlySet<string>): string[] {
  const superseded = supersededOf(records, new Set(queued));
  const named = [...events.flatMap(({ url }) => url ?? []), ...records.flatMap(({ prs = [] }) => prs), ...queued];
  return [...new Set(named)].filter((url) => !superseded.has(url) || merged.has(url));
}

/** The pull requests only an earlier run of `records` named, which a retry replaced. One the queue still names, in `queued`, is not replaced. PURE. */
function supersededOf(records: readonly OutcomeRecord[], queued: ReadonlySet<string>): ReadonlySet<string> {
  const latest = records.toSorted((one, two) => one.at - two.at).at(-1);
  const current = new Set([...queued, ...(latest?.prs ?? [])]);
  return new Set(records.flatMap(({ prs = [] }) => prs).filter((url) => !current.has(url)));
}

/** The facts of `own` that need no other source than itself and the `prices`. PURE. */
const factsOf = (own: Own, prices: readonly PriceRow[]) => ({
  standing: standingOf(own), reviews: reviewsOf(own.records), spends: spendsOf(own.records, prices), reopenedAt: reopenedAt(own), merged: own.merges.entries().map(([url, { at }]) => ({ url, at })).toArray(),
});

/** What a ticket needed of people, by its `events`, and when they or the `records` first saw it. PURE. */
const peopleOf = ({ events, records }: Own) => ({
  firstAt: Math.min(...events.map(({ at }) => at), ...records.flatMap(({ rounds }) => rounds.map(({ startedAt, endedAt }) => startedAt ?? endedAt))),
  acts: events.filter(isPersonAct).map(({ at }) => at), cards: cardsOf(events), replies: repliesOf(events),
});

/** Where the ticket of `own` stands. PURE. */
function standingOf(own: Own): Standing {
  if (own.merges.size === 0) return nothingToBuild(own);
  if (isUnfinished(own)) return { kind: "unfinished" };
  const at = Math.max(...own.merges.values().map((merge) => merge.at));
  return { kind: unmergedOf(own).length > 0 ? "unknown" : "success", at };
}

/** Whether work of `own` is left: a run or plan step to come, a pull request open, or the ticket reopened after its last merge. PURE. */
function isUnfinished(own: Own): boolean {
  const { entry, merges } = own;
  const isWorkLeft = entry !== undefined && (entry.phase !== "finished" || (entry.partial !== undefined && entry.completedBy !== "person"));
  const unmerged = new Set(unmergedOf(own));
  const isOpen = entry !== undefined && openPulls(entry).some(({ url }) => unmerged.has(url));
  const lastSeen = Math.max(...merges.values().map(({ seen }) => seen));
  return isWorkLeft || isOpen || reopenedAt(own).some((at) => at > lastSeen);
}

/** Those of `pulls` with no merge in `merges` that the queue `entry` does not know to have merged or closed. PURE. */
function unmergedOf({ pulls, merges, entry }: Own): string[] {
  const states = entry?.pullStates ?? {};
  return pulls.filter((url) => !merges.has(url) && states[url] !== "merged" && states[url] !== "closed");
}

/** A ticket whose latest run ended `checked` with no pull request had nothing to build, as its `records` and `pulls` say. PURE. */
function nothingToBuild({ records, pulls }: Own): Standing {
  const latest = records.toSorted((one, two) => one.at - two.at).at(-1);
  return latest?.final === "checked" && pulls.length === 0 ? { kind: "nothing", at: latest.at } : { kind: "unfinished" };
}

/** The reviews of every run in `records`, each once, in the order they were posted. PURE. */
function reviewsOf(records: readonly OutcomeRecord[]): OutcomeReview[] {
  const inOrder = records.flatMap(({ reviews = [] }) => reviews).toSorted((one, two) => one.posted - two.posted);
  return new Map(inOrder.map((review) => [`${review.pr} ${review.posted}`, review])).values().toArray();
}

/** What each round and review of `records` spent, at `prices`: each priced as a run of its own, so it is filed at its own end. PURE. */
function spendsOf(records: readonly OutcomeRecord[], prices: readonly PriceRow[]): Spend[] {
  return records.flatMap((record) => [
    ...record.rounds.map((round) => spendOf({ ...record, rounds: [round], tokens: round.tokens ?? {}, reviews: [], reviewerTokens: {} }, round.endedAt, prices)),
    ...(record.reviews ?? []).map((review) => spendOf({ ...record, rounds: [], tokens: {}, reviews: [review], reviewerTokens: review.tokens ?? {} }, review.at, prices)),
  ]);
}

/** The spend of `part` of a run, ended `at`, at `prices`. PURE. */
function spendOf(part: OutcomeRecord, at: number, prices: readonly PriceRow[]): Spend {
  const { usd, floor } = runViewOf(part, prices).cost;
  return { at, dollars: usd, isFloor: floor, isPriced: usd > 0 || !floor };
}

/**
 * When the ticket was reopened: queued, or retried, after one of its `merges` with no next step or pass of its plan taken between, both read from its `events`. A retry in the middle of a plan reopens nothing. A requeue with no reason on record is a ticket started again. PURE.
 */
function reopenedAt({ events, merges }: Own): number[] {
  const seen = merges.values().map((merge) => merge.seen).toArray();
  const isMidPlan = (from: number, to: number): boolean => events.some(({ why = "", at }) => at >= from && at <= to && PLAN_GOES_ON.has(why));
  return events.filter(({ kind, at, why }) => {
    const merged = Math.max(...seen.filter((time) => time < at));
    const isAgain = kind === "queued" || (kind === "requeued" && (why === undefined || why === "retry"));
    return isAgain && Number.isFinite(merged) && !isMidPlan(merged, at);
  }).map(({ at }) => at);
}
