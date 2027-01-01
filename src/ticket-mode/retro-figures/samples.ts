/** Every stretch of section 1 the sources hold, each with when it ended. PURE. */
import type { MergedPull } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import { parsePull, repositorySlugOf } from "../board-view/pull-url.ts";
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import type { RecordedWait, WaitDays } from "../wait-days/record.types.ts";
import type { Coverage, Sample, Sources, Stretch, UnnamedStretch } from "./figures.types.ts";
import type { RetroEvent } from "./record.types.ts";

/** The figures of section 1, in the order the answer lists them, each with the source its records come from. */
export const FIGURES = [
  { name: "queued", source: "record" },
  { name: "planning", source: "record" },
  { name: "building", source: "outcomes" },
  { name: "waiting on a job", source: "record" },
  { name: "waiting on a ticket", source: "record" },
  { name: "waiting on files", source: "waitDays" },
  { name: "opened to first review", source: "pulls" },
  { name: "last approval to merged", source: "pulls" },
  { name: "opened to merged", source: "pulls" },
] as const;

export const UNKNOWN_REPOSITORY = "(repository not known)";

const QUEUE_MARKS: ReadonlySet<RetroEvent["kind"]> = new Set<RetroEvent["kind"]>(["queued", "requeued", "started"]);
const ENDS_A_WAIT: ReadonlySet<RetroEvent["kind"]> = new Set<RetroEvent["kind"]>(["wake", "resumed", "round", "started"]);

/** `owner/name#number` for the pull request at `url`, or the address itself. PURE. */
export const pullName = (url: string): string => {
  const slug = repositorySlugOf(url);
  return slug === null ? url : `${slug}#${parsePull(url)?.number}`;
};

/** The stretches of every source of `sources`, one sample for each repository it counts in. PURE. */
export function samplesOf(sources: Sources): Sample[] {
  const byTicket = repositoriesByTicket(sources);
  const stretches = [...recordStretches(sources), ...buildingStretches(sources.outcomes ?? []), ...fileStretches(sources.waitDays)];
  const ofRuns = stretches.flatMap(({ ticket, ...stretch }) => {
    const repositories = byTicket.get(ticket) ?? [];
    return (repositories.length === 0 ? [UNKNOWN_REPOSITORY] : repositories).map((repository) => ({ ...stretch, repository, run: ticket }));
  });
  return [...ofRuns, ...(sources.pulls ?? []).flatMap((each) => (each.pulls ?? []).flatMap(pullSamples))];
}

/** The repositories each ticket of `sources` has work in, from the record, the outcome log and its pull requests. Each known name is searched once: every event repeats it, and searching them all for every ticket held the board thread for 1.5 s (HEY-660). PURE. */
export function repositoriesByTicket(sources: Sources): ReadonlyMap<string, readonly string[]> {
  const ofRecord = (sources.record?.events ?? []).map(({ ticket, repos, url }) => ({ ticket, names: [...repos, ...repositoryOf(url)] }));
  const ofOutcomes = (sources.outcomes ?? []).map(({ ticket, repos, prs = [] }) => ({ ticket, names: [...repos, ...prs.flatMap(repositoryOf)] }));
  const byTicket = Map.groupBy([...ofRecord, ...ofOutcomes], ({ ticket }) => ticket);
  const known = [...new Set([...sources.repositories, ...[...ofRecord, ...ofOutcomes].flatMap(({ names }) => names).filter((name) => name.includes("/"))])];
  return new Map(byTicket.entries().map(([ticket, rows]) => [ticket, inFull(rows.flatMap(({ names }) => names), known)]));
}

/** Each of `names` once, a short one as the `owner/name` that `known` gives it. PURE. */
const inFull = (names: readonly string[], known: readonly string[]): string[] => [...new Set(names.map((name) => known.find((each) => each === name || each.endsWith(`/${name}`)) ?? name))];

const repositoryOf = (url: string | undefined): string[] => {
  const slug = url === undefined ? null : repositorySlugOf(url);
  return slug === null ? [] : [slug];
};

function recordStretches(sources: Sources): Stretch[] {
  const held = Map.groupBy(recordedWaits(sources.waitDays), ({ key }) => key);
  const byTicket = Map.groupBy((sources.record?.events ?? []).toSorted((one, two) => one.at - two.at), ({ ticket }) => ticket);
  return byTicket.entries().toArray().flatMap(([ticket, events]) =>
    [...queuedStretches(events, held.get(ticket) ?? []), ...planningStretches(events), ...declaredStretches(events)].map((stretch) => ({ ...stretch, ticket })));
}

/** Each wait the record `waitDays` holds, once, at its longest. PURE. */
export function recordedWaits(waitDays: WaitDays | null): RecordedWait[] {
  const all = Object.values(waitDays?.days ?? {}).flatMap((day) => Object.values(day.waits));
  const longestLast = all.toSorted((one, two) => one.seen - two.seen);
  return new Map(longestLast.map((wait) => [`${wait.key}>${wait.on}>${wait.since}`, wait])).values().toArray();
}

/** From `queued` or `requeued` to `started` in `events`, less the time the `waits` on a ticket or files held the run. PURE. */
function queuedStretches(events: readonly RetroEvent[], waits: readonly RecordedWait[]): UnnamedStretch[] {
  const marks = events.filter(({ kind }) => QUEUE_MARKS.has(kind));
  return marks.flatMap((mark, index) => (mark.kind === "started" ? [queuedStretch(marks[index - 1], mark.at, waits)] : []));
}

/** The stretch ending with a start at `at`, `opened` being the mark before it, less the `waits`. PURE. */
function queuedStretch(opened: RetroEvent | undefined, at: number, waits: readonly RecordedWait[]): UnnamedStretch {
  const isOpen = opened !== undefined && opened.kind !== "started";
  return { figure: "queued", at, ms: isOpen ? at - opened.at - coveredBy(waits, opened.at, at) : null };
}

/** How much of `from` to `to` the `waits` cover, counted once where they lie over each other. PURE. */
function coveredBy(waits: readonly RecordedWait[], from: number, to: number): number {
  const inOrder = waits.toSorted((one, two) => one.since - two.since);
  let covered = 0;
  let reached = from;
  for (const wait of inOrder) ({ covered, reached } = coveredWith({ covered, reached }, wait, to));
  return covered;
}

/** `sofar` with the part of the wait from `since` to `seen`, up to `to`, that lies beyond what it reached. PURE. */
function coveredWith(sofar: Coverage, { since, seen }: RecordedWait, to: number): Coverage {
  const end = Math.min(seen, to);
  return { covered: sofar.covered + Math.max(0, end - Math.max(since, sofar.reached)), reached: Math.max(sofar.reached, end) };
}

/** From the `started` of a run that plans first to its `planned`, in `events`. PURE. */
function planningStretches(events: readonly RetroEvent[]): UnnamedStretch[] {
  const marks = events.filter(({ kind }) => kind === "started" || kind === "planned");
  return marks.flatMap((mark, index) => (mark.kind === "planned" ? [planningStretch(marks[index - 1], mark.at)] : []));
}

const planningStretch = (opened: RetroEvent | undefined, at: number): UnnamedStretch => ({ figure: "planning", at, ms: opened?.kind === "started" ? at - opened.at : null });

/** From the wait a worker declared to the event of `events` that ended it; a run that finished with its wait open has that end missing. PURE. */
function declaredStretches(events: readonly RetroEvent[]): UnnamedStretch[] {
  return (["job", "ticket"] as const).flatMap((on) => stretchesOn(events, on));
}

function stretchesOn(events: readonly RetroEvent[], on: "job" | "ticket"): UnnamedStretch[] {
  const marks = events.filter((event) => (event.kind === "wait" ? event.on === on : event.kind === "finished" || isEnd(event)));
  return marks.flatMap((mark, index) => (mark.kind === "wait" || marks[index - 1]?.kind !== "wait" ? [] : [endedWait(marks, index, on)]));
}

/** The stretch of the wait `on` that `marks` ends at `index`, begun with the first of the waits before it. PURE. */
function endedWait(marks: readonly RetroEvent[], index: number, on: "job" | "ticket"): UnnamedStretch {
  const end = marks[index];
  const since = marks[marks.slice(0, index).findLastIndex(({ kind }) => kind !== "wait") + 1].at;
  return { figure: `waiting on a ${on}`, at: end.at, ms: isEnd(end) ? end.at - since : null };
}

const isEnd = ({ kind, refused }: RetroEvent): boolean => ENDS_A_WAIT.has(kind) && refused !== true;

/** The rounds of each run of `outcomes` that were not its planning, added up, ending with the last of them. PURE. */
function buildingStretches(outcomes: readonly OutcomeRecord[]): Stretch[] {
  const latest = new Map(outcomes.map((record) => [record.run, record]));
  return latest.values().toArray().flatMap(({ ticket, rounds }): Stretch[] => {
    const built = rounds.filter(({ outcome }) => outcome !== "planned");
    const last = built.at(-1);
    if (last === undefined) return [];
    const timed = built.flatMap(({ startedAt, endedAt }) => (startedAt === null ? [] : [Math.max(0, endedAt - startedAt)]));
    return [{ figure: "building", ticket, at: last.endedAt, ms: timed.length === 0 ? null : timed.reduce((sum, ms) => sum + ms, 0) }];
  });
}

/** The stretches each ticket of `sources` waited on another ticket, queued or at work, or on its files (HEY-636). PURE. */
export const blockedStretches = (sources: Sources): Stretch[] => [
  ...recordStretches(sources).filter(({ figure }) => figure === "waiting on a ticket"),
  ...recordedWaits(sources.waitDays).map(({ key, since, seen }) => ({ figure: "waiting on a ticket", ticket: key, at: seen, ms: seen - since })),
];

const fileStretches = (waitDays: WaitDays | null): Stretch[] =>
  recordedWaits(waitDays).filter(({ kind }) => kind === "files").map(({ key, since, seen }) => ({ figure: "waiting on files", ticket: key, at: seen, ms: seen - since }));

/** The three stretches of the merged pull request `pull`. PURE. */
function pullSamples(pull: MergedPull): Sample[] {
  const { repository, url, openedAt, mergedAt, firstReviewAt, approvedAt } = pull;
  const merged = Date.parse(mergedAt);
  const sample = (figure: string, at: number, ms: number | null): Sample => ({ repository, run: pullName(url), figure, at, ms });
  const reviewed = firstReviewAt === null ? null : Date.parse(firstReviewAt);
  return [
    sample("opened to first review", reviewed ?? merged, reviewed === null ? null : reviewed - Date.parse(openedAt)),
    sample("last approval to merged", merged, approvedAt === null ? null : merged - Date.parse(approvedAt)),
    sample("opened to merged", merged, merged - Date.parse(openedAt)),
  ];
}
