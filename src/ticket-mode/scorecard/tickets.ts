/** What the scorecard reads of each ticket (HEY-636): every run, retry and pull request of a key added up, an event written twice counted once. PURE. */
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { OutcomeRecord, OutcomeReview, PriceRow } from "../outcomes/index.types.ts";
import { latestOutcomes } from "../outcomes/outcome-record.ts";
import { runViewOf } from "../outcomes/rollup.ts";
import { blockedStretches, QUEUE_MARKS, repositoriesByTicket, UNKNOWN_REPOSITORY } from "../retro-figures/samples.ts";
import type { Blocked, Found, Own, ScorecardSources, Spend, Standing, TicketFacts } from "./scorecard.types.ts";

/** Every ticket `sources` name. PURE. */
export function ticketsOf(sources: ScorecardSources): TicketFacts[] {
  const found = foundIn(sources);
  const blocked = Map.groupBy(blockedStretches(sources), ({ ticket }) => ticket);
  const repositories = repositoriesByTicket(sources);
  const hosted = hostMerges(sources);
  return [...new Set([...found.keys(), ...blocked.keys()])].map((ticket): TicketFacts => {
    const own = ownOf(found.get(ticket) ?? { events: [], records: [], entry: undefined }, hosted);
    const waits = (blocked.get(ticket) ?? []).map(({ at, ms }): Blocked => ({ from: ms === null ? null : at - ms, to: at }));
    return { ticket, repositories: repositories.get(ticket)?.length ? repositories.get(ticket) ?? [] : [UNKNOWN_REPOSITORY], ...factsOf(own, sources.prices ?? []), blocked: waits };
  });
}

/** What `record`, `outcomes` and `queue` hold of each ticket either of the first two names. PURE. */
function foundIn({ record, outcomes, queue }: ScorecardSources): ReadonlyMap<string, Found> {
  const events = Map.groupBy(record?.events ?? [], ({ ticket }) => ticket);
  const records = Map.groupBy(latestOutcomes(outcomes ?? []), ({ ticket }) => ticket);
  return new Map([...new Set([...events.keys(), ...records.keys()])].map((ticket) =>
    [ticket, { events: events.get(ticket) ?? [], records: records.get(ticket) ?? [], entry: queue?.entries.find((each) => each.ticket.key === ticket) }]));
}

/** When the code host says each merged pull request of `pulls` was merged, by address. PURE. */
const hostMerges = ({ pulls }: ScorecardSources): ReadonlyMap<string, number> =>
  new Map((pulls ?? []).flatMap((each) => (each.pulls ?? []).map(({ url, mergedAt }) => [url, Date.parse(mergedAt)] as const)));

/** The pull requests of a ticket and their merges, from what was `found` of it and the merges the code host `hosted`. PURE. */
function ownOf(found: Found, hosted: ReadonlyMap<string, number>): Own {
  const { events, records, entry } = found;
  const queued = entry === undefined ? [] : pullsOf(entry).map(({ url }) => url);
  const pulls = [...new Set([...events.flatMap(({ url }) => url ?? []), ...records.flatMap(({ prs = [] }) => prs), ...queued])];
  const seen = new Map(events.filter(({ kind }) => kind === "merged").map(({ url = "", at }) => [url, at] as const));
  const merges = pulls.flatMap((url) => {
    const at = hosted.get(url) ?? seen.get(url);
    return at === undefined ? [] : [[url, { at, seen: seen.get(url) ?? at }] as const];
  });
  return { ...found, pulls, merges: new Map(merges) };
}

/** The facts of `own` that need no other source than itself and the `prices`. PURE. */
const factsOf = (own: Own, prices: readonly PriceRow[]) => ({
  standing: standingOf(own), reviews: reviewsOf(own.records), spends: spendsOf(own.records, prices), reopenedAt: reopenedAt(own), mergedAt: own.merges.values().map(({ at }) => at).toArray(),
});

/** Where the ticket of `own` stands. PURE. */
function standingOf(own: Own): Standing {
  if (own.merges.size === 0) return nothingToBuild(own);
  if (isUnfinished(own)) return { kind: "unfinished" };
  const at = Math.max(...own.merges.values().map((merge) => merge.at));
  return { kind: unmergedOf(own).length > 0 ? "unknown" : "success", at };
}

/** Whether work of `own` is left: a run or plan step to come, a pull request open, or the ticket taken up after its last merge. PURE. */
function isUnfinished(own: Own): boolean {
  const { entry, events, merges } = own;
  const isWorkLeft = entry !== undefined && (entry.phase !== "finished" || (entry.partial !== undefined && entry.completedBy !== "person"));
  const unmerged = new Set(unmergedOf(own));
  const isOpen = entry !== undefined && openPulls(entry).some(({ url }) => unmerged.has(url));
  const lastSeen = Math.max(...merges.values().map(({ seen }) => seen));
  return isWorkLeft || isOpen || events.some(({ kind, at }) => at > lastSeen && QUEUE_MARKS.has(kind));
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

/** When the ticket was queued, or retried, after one of its `merges`, from its `events`. A next plan step is the board's own requeue and is not one. PURE. */
function reopenedAt({ events, merges }: Own): number[] {
  const first = Math.min(...merges.values().map(({ seen }) => seen));
  return events.filter(({ kind, at, why }) => at > first && (kind === "queued" || (kind === "requeued" && why === "retry"))).map(({ at }) => at);
}
