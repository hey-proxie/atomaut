// @ts-check
/** The readers use only what the board holds or can ask through its existing seams, so none of them adds to a plugin contract. */
import { pullLabel } from "../../board-view/pull-label.ts";
import type { Entry as DependencyEntry } from "../../dependency-updates/filed.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../../queue/run-log.types.ts";
import type { Wait } from "../../wait-on/index.types.ts";
import { subjectOf, WAIT_ITEM_SEPARATOR } from "../../wait-on/wait-types.ts";
import { type CheckRecord, type ChecksFile, closeCheck, EVIDENCE_CHARS } from "../checks.ts";
import { earliestByRepository } from "../stack-merge.ts";
import type { StackWatch } from "../stack-merge.types.ts";
import type { CheckInstalled, CiHistorySpec, ObservedCheck, QueueMergeSpec, ReviewSpec, SweepTicketSpec, WakeLogged, WakeSpec } from "./event-checks.types.ts";
import { isWindowed, PULL_URL } from "./watch-model.ts";
import type { ObserveFacts, Watch, WindowedWatch } from "./watch-model.types.ts";

/**
 * Whether a dependency store key is one of `scope`'s (`<repo>:<package>`), at any major: a major update's key is `<repo>:<package>@<major>`, its package in lower case. PURE.
 * @param key the dependency store key
 * @param scope the `<repo>:<package>` scope, or none for any
 */
const isInScope = (key: string, scope: string | undefined): boolean => scope === undefined || key.toLowerCase().startsWith(`${scope.toLowerCase()}@`);

/**
 * The dependency sweep's keys whose request filed a ticket. PURE.
 * @param tickets the sweep's requests by key
 */
export const filedKeys = (tickets: Readonly<Record<string, DependencyEntry>>): string[] => Object.entries(tickets).filter(([, entry]) => entry.state === "filed").map(([key]) => key);

/** The causes of a round a person's word queued: Respond, approving draft pull requests, and talking to the run. */
const PERSON_ROUNDS: ReadonlySet<string> = new Set(["asked", "approved", "talk"]);

/**
 * Whether an event records a person's action on a run: an answer of any kind (the terminal's included), something a person typed into its pane (HEY-5), or a round a person queued. PURE.
 * @param event one event of a run's log
 */
const isByPerson = (event: RunEvent): boolean => event.kind === "answered" || (event.kind === "pane-input" && event.by === "person") || (event.kind === "round" && PERSON_ROUNDS.has(event.cause));

/**
 * One line of evidence, cut to the length a close takes. PURE.
 * @param evidence the evidence as it was written
 */
export const fitted = (evidence: string): string => (evidence.length > EVIDENCE_CHARS ? `${evidence.slice(0, EVIDENCE_CHARS - 1)}…` : evidence);

/**
 * The pull requests the open checks that watch for a review name, once each. PURE.
 * @param file the board's checks
 */
export const watchedReviewUrls = (file: ChecksFile): string[] => [...new Set(Object.values(file.checks).flatMap((check) => {
  const spec = check.state === "open" ? check.observe?.spec : undefined;
  return spec?.kind === "review" ? [spec.url] : [];
}))];

/**
 * The `ci-history` specs the open board checks with a windowed watch hold, once each by repository, workflow and branch. A watch that has not begun while its change is not installed is not looked at (`watchStep`), so its runs are not read either. PURE.
 * @param file the board's checks
 * @param isInstalled whether a check's change is in a release installed on this host; absent: every change reads as installed
 */
export function watchedCiHistories(file: ChecksFile, isInstalled?: CheckInstalled): CiHistorySpec[] {
  const specs = Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    if (watch === null || watch.spec.kind !== "ci-history") return [];
    return watch.began === undefined && isInstalled?.(check) === false ? [] : [watch.spec];
  });
  return new Map(specs.map((spec) => [JSON.stringify([spec.repository, spec.workflow, spec.branch]), spec] as const)).values().toArray();
}

/**
 * The repositories whose `stack-merge` watches the open board checks hold, each with the earliest time a watch of it began (its window, or now while the board has not begun it): the time the sweep reads settles from. A watch that has
 * not begun while its change is not installed is not looked at (`watchStep`), so its repository is not read either. PURE.
 *
 * @param file the checks
 * @param now the clock, in epoch milliseconds
 * @param isInstalled whether a check's change is in a release installed on this host; absent: every change reads as installed
 */
export function watchedStackMerges(file: ChecksFile, now: number, isInstalled?: CheckInstalled): StackWatch[] {
  return earliestByRepository(Object.values(file.checks).flatMap((check) => stackWatchOf(check, now, isInstalled)));
}

/**
 * The repository a check's `stack-merge` watch reads and when it began, as a one-item list, or none for any other check or a watch that has not begun while its change is not installed. PURE.
 *
 * @param check one check of the board's file
 * @param now the clock, in epoch milliseconds
 * @param isInstalled whether a check's change is in a release installed on this host
 */
function stackWatchOf(check: CheckRecord, now: number, isInstalled?: CheckInstalled): StackWatch[] {
  const watch = windowedWatchOf(check);
  if (watch === null || watch.spec.kind !== "stack-merge") return [];
  if (watch.began === undefined && isInstalled?.(check) === false) return [];
  return [{ repository: watch.spec.repository, since: watch.began ?? now }];
}

/**
 * Whether any open check watches the dependency sweep: only then is its file read. PURE.
 * @param file the board's checks
 */
export const isSweepWatched = (file: ChecksFile): boolean => Object.values(file.checks).some((check) => check.state === "open" && check.observe?.spec.kind === "sweep-ticket");

/** The file with the dependency sweep's filed keys `filed` recorded on each open `sweep-ticket` check that has none yet, so only a ticket filed after it began to watch passes it. Returns `file` itself when none needs them. PURE. */
export function withFiledBaselines(file: ChecksFile, filed: readonly string[]): ChecksFile {
  const given = Object.values(file.checks).flatMap((check): CheckRecord[] => {
    const { state, observe } = check;
    const isNeeding = state === "open" && observe?.spec.kind === "sweep-ticket" && observe.filed === undefined;
    return isNeeding ? [{ ...check, observe: { ...observe, filed: [...filed] } }] : [];
  });
  if (given.length === 0) return file;
  return { checks: { ...file.checks, ...Object.fromEntries(given.map((check) => [check.id, check])) } };
}

/**
 * Each open, watched check the facts pass, with its evidence. PURE over the facts.
 * @param file the board's checks
 * @param facts what the readers read
 */
export function observedChecks(file: ChecksFile, facts: ObserveFacts): ObservedCheck[] {
  const passes: ObservedCheck[] = [];
  for (const check of Object.values(file.checks)) {
    const evidence = observed(check, facts);
    if (evidence !== null) passes.push({ id: check.id, evidence });
  }
  return passes;
}

/**
 * The evidence the board passes an open, watched check with, or null when it has not seen what the check's spec names. PURE over the facts.
 * @param check the check to judge
 * @param facts what the readers read
 */
export function observed(check: CheckRecord, facts: ObserveFacts): string | null {
  const watch = check.observe;
  if (watch === undefined || check.state !== "open" || isWindowed(watch.spec)) return null;
  const evidence = seen(watch, facts);
  return evidence === null ? null : fitted(evidence);
}

/**
 * What the reader of a watch's spec saw, or null. PURE over the facts.
 * @param watch the watch being read
 * @param facts what the readers read
 */
function seen(watch: Watch, facts: ObserveFacts): string | null {
  const { spec } = watch;
  switch (spec.kind) {
    case "sweep-ticket": { return sweepTicket(spec, watch, facts); }
    case "review": { return review(spec, facts); }
    case "queue-merge": { return queueMerge(spec, watch, facts); }
    case "wake": { return wakeNoted(spec, watch, facts) ?? wakeLogged(spec, watch, facts); }
    default: { return null; }
  }
}

/**
 * A ticket the dependency sweep filed, for a key it had not filed when the board began to watch it.
 * @param spec the `sweep-ticket` spec
 * @param spec.scope the `<repo>:<package>` scope, or none for any
 * @param watch the watch of the check
 * @param watch.filed the sweep's filed keys when the watch began
 * @param facts what the readers read
 */
function sweepTicket({ scope }: SweepTicketSpec, { filed }: Watch, facts: ObserveFacts): string | null {
  if (filed === undefined || facts.dependencyTickets === null) return null;
  const before = new Set(filed);
  for (const [key, entry] of Object.entries(facts.dependencyTickets)) {
    if (entry.state === "filed" && !before.has(key) && isInScope(key, scope)) return `${entry.ticket} filed by the dependency sweep for ${key}`;
  }
  return null;
}

/**
 * A review standing on the named pull request's current head.
 * @param spec the `review` spec
 * @param spec.url the pull request's URL
 * @param facts what the readers read
 */
function review({ url }: ReviewSpec, facts: ObserveFacts): string | null {
  const state = facts.reviewOn(url);
  return state === null ? null : `review ${state} on ${url}`;
}

/**
 * A pull request in the repository that merged after the board began to watch, on a run whose log records no action of a person's.
 * @param spec the `queue-merge` spec
 * @param spec.repository the repository whose pull requests are watched
 * @param watch the watch of the check
 * @param watch.from when the board began to watch
 * @param facts what the readers read
 */
function queueMerge({ repository }: QueueMergeSpec, { from }: Watch, facts: ObserveFacts): string | null {
  const runs = Object.entries(facts.queue.runLog ?? {});
  for (const [key, events] of runs) {
    const merge = events.some(isByPerson) ? undefined : mergeAfter(events, from, repository);
    if (merge?.kind === "merged") return `${pullLabel(merge.url)} merged with no person (run ${key})`;
  }
  return null;
}

function mergeAfter(events: readonly RunEvent[], from: number, repository: string): RunEvent | undefined {
  return events.find((event) => event.kind === "merged" && event.at >= from && PULL_URL.exec(event.url)?.[1] === repository);
}

/** A run whose worker the board woke, after the watch's `from`, because what the run declared it waits on (of the spec's `wait` kind, when it names one) finished or failed: read from the `working` note of each run in `facts`. */
function wakeNoted({ wait }: WakeSpec, { from }: Watch, facts: ObserveFacts): string | null {
  for (const entry of facts.queue.entries) {
    const items = wokenItemsOf(entry, from, wait);
    if (items !== null) return `${entry.ticket.key} woken by the board on ${items.map(subjectOf).join("; ") || "its declared wait"}`;
  }
  return null;
}

function wokenItemsOf(entry: Entry, from: number, wait: Wait["kind"] | undefined): Wait[] | null {
  const note = entry.working;
  if (note?.woke === undefined || note.woke.why === "late" || note.woke.at < from) return null;
  const items = (note.ended ?? note.waits ?? []).filter((item) => wait === undefined || isOfKindNamed(item, wait));
  return wait !== undefined && items.length === 0 ? null : items;
}

/** Whether an `item` is of the `kind` a check names. A box wait (HEY-532) is stored as `fleetFree` and is not one: a `fleetFree` check is for the whole fleet. PURE. */
const isOfKindNamed = (item: Wait, kind: Wait["kind"]): boolean => (item.kind !== "fleetFree" || item.boxes === undefined) && item.kind === kind;

/** A run whose log in `facts` has a `wake` event after the watch's `from` for a finished or failed wait (of the spec's `wait` kind, when it names one). The log outlasts the `working` note, so a run whose card was dismissed still counts (HEY-43). A prompt herdr refused woke nobody. */
function wakeLogged({ wait }: WakeSpec, { from }: Watch, facts: ObserveFacts): string | null {
  const isWakeCounted = (event: RunEvent): event is WakeLogged => event.kind === "wake" && event.accepted && event.why !== "late" && event.at >= from && (wait === undefined || isEndedOn(event, wait));
  const runs = Object.entries(facts.queue.runLog ?? {});
  for (const [key, events] of runs) {
    const woken = events.find(isWakeCounted);
    if (woken !== undefined) return `${key} woken by the board on ${woken.wait} (${woken.why})`;
  }
  return null;
}

/** Whether a wake is known to have ended on an item of kind `wait`, from its `why` and the items its `wait` field `declared`: a finished wait ended every one, and a failed one ended some, which the event does not name, so then every item must be of the kind. PURE. */
function isEndedOn({ why, wait: declared }: WakeLogged, wait: Wait["kind"]): boolean {
  const isOfKind = (item: string): boolean => item === wait || item.startsWith(`${wait} `);
  const items = declared.split(WAIT_ITEM_SEPARATOR);
  return why === "finished" ? items.some(isOfKind) : items.every(isOfKind);
}

/**
 * The file with each of `passes` closed passed by the board, with its evidence. A check closed meanwhile stays as it was. PURE.
 * @param file the board's checks
 * @param passes the checks to close, each with its evidence
 * @param now the clock, in epoch milliseconds
 */
export function closeObserved(file: ChecksFile, passes: readonly ObservedCheck[], now: number): ChecksFile {
  let next = file;
  for (const { id, evidence } of passes) {
    const closed = closeCheck(next, id, { request: { result: "passed", evidence, by: "board" }, now });
    next = closed.ok ? closed.file : next;
  }
  return next;
}

/**
 * The watch of an open `board` check, or null for any other check. PURE.
 * @param check the check to look at
 */
export const openWatchOf = (check: CheckRecord): Watch | null => (check.state === "open" && check.runner === "board" && check.observe !== undefined ? check.observe : null);

/**
 * The watch of an open `board` check whose spec is windowed, or null for any other check. PURE.
 * @param check the check to look at
 */
export function windowedWatchOf(check: CheckRecord): WindowedWatch | null {
  const watch = openWatchOf(check);
  return watch !== null && isWindowed(watch.spec) ? (watch as WindowedWatch) : null;
}
