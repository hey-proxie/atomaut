// @ts-check
// module: the After-merge checks the board closes by itself (A11-277, A11-302) -- the `Observe:` specs a plan names, and one reader each, over facts the board already holds. PURE
//
// WHAT THE BOARD WATCHES FOR IS DECLARED, NOT GUESSED. An After-merge line is free text, and "a run waiting on a fleet job is woken" cannot be matched to an event reliably. The planner names what the board watches for,
// in a short spec the plan check reads, and each reader closes its check on the event and nothing else.
//
// TWO FAMILIES OF SPEC. The first four (`sweep-ticket`, `review`, `queue-merge`, `wake`) are an event that has to happen: they only ever PASS a check, and a check whose event never came is handed to an agent when it falls
// overdue (A11-302), since the person's session is no runner. The second family (A11-302) is a WINDOW over one source of the board's own: the run log, the merge queue, CI history, the doctor of a named host, a release's
// assets, the stacked pull requests of a repository a bot settled (HEY-23), the weekly totals of the CI ledger (HEY-26), the last hour of the event loop and page reads (HEY-42). A spec names its source, a pass condition (`absent`: nothing of this kind happens in the window, `present`: it happens) and a window. A window of `absent` passes when it closes clean, and fails on the FIRST breach,
// citing the event; a window of `present` passes on the first sighting, and is handed to an agent when it closes without one. A source the board could not read is never a clean window: the check is handed to an agent.
//
// THE WINDOW STARTS WHEN THE CHANGE IS INSTALLED. "For a week, no X happens" is about the release that carries the change; the week before it reaches this host says nothing. So the board begins a window the first time the
// check's change reads as installed (`ObserveFacts.installed`), and a sighting from before that is no breach.
//
// THE READERS USE ONLY WHAT THE BOARD HOLDS OR CAN ASK THROUGH ITS EXISTING SEAMS: the dependency sweep's `dependency-tickets.json` (A11-255, only read), the review the declared-wait reader reads on a pull request's head
// (A11-245), the run log (A11-219), the CI ledger (HEY-26, only read), the instance's minute record and the pages' draw reports (HEY-42, only read), the merge queue's removals the board recorded on its runs (A11-264), the workflow runs the code host reads (`readBranchCi`, `readCiRun`), and the host's doctor. None of them adds to a plugin contract.
import { type Wait } from "../wait-on/wait-types.ts";
import { dayOf, weekOf } from "../ci-spend/ledger.ts";
import type { RunEventKind } from "../queue/run-log.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { closeCheck, type CheckRecord, type ChecksFile } from "./checks.ts";
import { stackReading } from "./stack-merge.ts";
import { loopHourVerdict, verdictEvidence } from "./loop-hour.ts";
import { CI_TOTAL_WINDOW_MIN_MS, DAY_MS, HOUR_MS, LOOP_HOUR_WINDOW_MIN_MS, OBSERVE_FORMS, RUN_EVENT_KINDS, WINDOWED_KINDS, awaitsInstall, byPerson, comparedWeeks, describeSpec, detailsOf, doctorSightings, fitted, freshSightings, hasArguments, holds, isCount, isWindowed, namedLines, quoted, releasesSince, review, runLogSightings, stamp, sweepTicket, unknownSpecOf, wakeLogged, wakeNoted, weeksVerdict, windowWords, windowedEnd, windowedOf, windowedWatchOf, wordsOf } from "./after-merge-observe-reading.ts";
import type { ObserveFacts, ObserveFields, ObserveSpec, Sighting, SightingSpec, Step, Watch, WindowedSpec, WindowedWatch } from "./after-merge-observe-reading.ts";
export { OBSERVE_FORMS, RUN_EVENT_KINDS, WINDOWED_KINDS, WINDOW_MAX_MS, closeObserved, describeObserve, describeSpec, filedKeys, isWindowed, openWatchOf, parseWindow, watchedCiHistories, watchedReviewUrls, watchedSources, watchedStackMerges, watchesSweep, withFiledBaselines } from "./after-merge-observe-reading.ts";
export type { DoctorLine, ObserveFacts, ObserveFields, ObserveSpec, PassMode, Release, Sighting, Step, Watch, WindowedSpec } from "./after-merge-observe-reading.ts";

/** How long the board watches for an event that has to happen (the first four specs) before it hands the check to an agent: a week from when it began to watch. */
export const EVENT_WATCH_MS = 7 * DAY_MS;

/**
 * When a watched check's window closes, from its `spec`, when it `began` and when the board began to watch it (`from`): its length from when it began, or from `from` while the change is not installed yet; for an event spec,
 * {@link EVENT_WATCH_MS} from `from`. PURE.
 */
export const windowEnd = ({ spec, began, from }: Watch): number => (isWindowed(spec) ? windowedEnd(spec, began ?? from) : from + EVENT_WATCH_MS);

const SCOPE = /^[^:\s]+:\S+$/;
const PULL_URL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/\d+$/;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const WAIT_KINDS: readonly string[] = ["fleetJob", "ciRun", "pullRequest", "ticket"] satisfies readonly Wait["kind"][];

/** Whether a word is an `owner/name` repository. PURE. */
const isRepository = (word: string | undefined): word is string => word !== undefined && REPOSITORY.test(word);

/**
 * A spec read from a plan's `Observe:` field, with the `Pass:` and `Window:` fields beside it, or why it is not one of {@link OBSERVE_FORMS}. The first four take neither field (they are an event that has to happen); the others
 * need both. PURE.
 */
export function parseObserve(text: string, fields: ObserveFields = {}): ObserveSpec | string {
  const words = wordsOf(text.trim());
  const [kind, ...args] = words;
  const unknown = `\`${text.trim()}\` is not one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}`;
  if (WINDOWED_KINDS.includes(kind)) return windowedSpec(kind, args, fields);
  if (fields.pass !== undefined || fields.window !== undefined) return `\`${kind ?? ""}\` takes no Pass or Window: they belong to ${WINDOWED_KINDS.map((each) => `\`${each}\``).join(", ")}`;
  return firstFamilySpec(kind, args, unknown);
}

/**
 * A spec of the first family -- an event that has to happen, taking neither Pass nor Window -- read from
 * its kind and arguments, or why it is not one of them.
 *
 * @param kind the spec's first word, when the text had one
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function firstFamilySpec(kind: string | undefined, args: readonly string[], unknown: string): ObserveSpec | string {
  switch (kind) {
    case "sweep-ticket": return sweepTicketSpec(args, unknown);
    case "review": return reviewSpec(args, unknown);
    case "queue-merge": return queueMergeSpec(args, unknown);
    case "wake": return wakeSpec(args, unknown);
    default: return unknown;
  }
}

/**
 * The `sweep-ticket` spec: no argument, or exactly one `owner:repo` scope.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function sweepTicketSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  if (args.length === 0) return { kind: "sweep-ticket" };
  return args.length === 1 && SCOPE.test(argument) ? { kind: "sweep-ticket", scope: argument } : unknown;
}

/**
 * The `review` spec: exactly one pull request URL.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function reviewSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  return args.length === 1 && PULL_URL.test(argument) ? { kind: "review", url: argument } : unknown;
}

/**
 * The `queue-merge` spec: exactly one `owner/name` repository.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function queueMergeSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  return args.length === 1 && REPOSITORY.test(argument) ? { kind: "queue-merge", repository: argument } : unknown;
}

/**
 * The `wake` spec: no argument, or exactly one wait kind.
 *
 * @param args the words after the kind
 * @param unknown why the text is not one of {@link OBSERVE_FORMS}
 * @returns the spec, or why it is not one
 */
function wakeSpec(args: readonly string[], unknown: string): ObserveSpec | string {
  const [argument] = args;
  if (args.length === 0) return { kind: "wake" };
  return args.length === 1 && WAIT_KINDS.includes(argument) ? { kind: "wake", wait: argument as Wait["kind"] } : unknown;
}

/** A spec of the second family read from its words, or why it is not one. PURE. */
function windowedSpec(kind: string, args: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const unknown = unknownSpecOf(kind, args);
  switch (kind) {
    case "run-log": return runLogSpec(args, fields);
    case "merge-queue": return mergeQueueSpec(args, fields, unknown);
    case "ci-history": return ciHistorySpec(args, fields, unknown);
    case "doctor": return doctorSpec(args, fields, unknown);
    case "stack-merge": return stackMergeSpec(args, fields, unknown);
    case "ci-total": return args.length > 0 ? unknown : presentSpecWithWindow("ci-total", fields, { ms: CI_TOTAL_WINDOW_MIN_MS, words: "14d, the two weeks it compares" });
    case "loop-hour": return args.length > 0 ? unknown : presentSpecWithWindow("loop-hour", fields, { ms: LOOP_HOUR_WINDOW_MIN_MS, words: "1h, the hour it judges" });
    default: return releaseAssetsSpec(args, fields, unknown);
  }
}

/**
 * The `run-log` spec: an event kind that has to happen, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @returns the spec, or why it is not one
 */
function runLogSpec(args: readonly string[], fields: ObserveFields): WindowedSpec | string {
  const [first] = args;
  const rest = args.slice(1).join(" ");
  if (!RUN_EVENT_KINDS.includes(first as RunEventKind)) return `\`run-log\` names the event kind "${first ?? ""}", which is not one of ${RUN_EVENT_KINDS.join(", ")}`;
  const window = windowedOf(fields, "run-log", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "run-log", event: first as RunEventKind, ...(rest === "" ? {} : { match: rest }), ...window };
}

/**
 * The `merge-queue` spec: an `owner/name` repository, with an optional `match` text and a window of
 * `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function mergeQueueSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = args;
  const rest = args.slice(1).join(" ");
  if (first === undefined || !REPOSITORY.test(first)) return unknown;
  const window = windowedOf(fields, "merge-queue", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "merge-queue", repository: first, ...(rest === "" ? {} : { match: rest }), ...window };
}

/**
 * The `ci-history` spec: an `owner/name` repository and a workflow, with an optional branch and a window
 * of `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function ciHistorySpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = args;
  if (!isRepository(first) || !hasArguments(args, 2, 3)) return unknown;
  const window = windowedOf(fields, "ci-history", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "ci-history", repository: first, workflow: second, ...(third === undefined ? {} : { branch: third }), ...window };
}

/**
 * The `doctor` spec: a host and a check, with a window of `absent` or `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function doctorSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second] = args;
  if (!hasArguments(args, 2, 2)) return unknown;
  const window = windowedOf(fields, "doctor", ["absent", "present"]);
  return typeof window === "string" ? window : { kind: "doctor", host: first, check: second, ...window };
}

/**
 * The `stack-merge` spec: an `owner/name` repository, with a window that must be `present`.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function stackMergeSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first] = args;
  if (!isRepository(first) || !hasArguments(args, 1, 1)) return unknown;
  const window = windowedOf(fields, "stack-merge", ["present"]);
  return typeof window === "string" ? window : { kind: "stack-merge", repository: first, ...window };
}

/**
 * The `release-assets` spec: an `owner/name` repository, an asset, an optional count and a window that
 * must be `present`. It is the form the second family's kinds end at.
 *
 * @param args the words after the kind
 * @param fields the plan's `Pass:` and `Window:` fields
 * @param unknown why the words are not the spec
 * @returns the spec, or why it is not one
 */
function releaseAssetsSpec(args: readonly string[], fields: ObserveFields, unknown: string): WindowedSpec | string {
  const [first, second, third] = args;
  if (!isRepository(first) || !hasArguments(args, 2, 3) || !isCount(third)) return unknown;
  const window = windowedOf(fields, "release-assets", ["present"]);
  return typeof window === "string" ? window : { kind: "release-assets", repository: first, asset: second, count: Number(third ?? 1), ...window };
}

/** The `kind` of spec that only passes on something happening and takes no argument, read from its `fields` with a window of at least `least`, its length and the words for it, or why they are not that. PURE. */
function presentSpecWithWindow(kind: "ci-total" | "loop-hour", fields: ObserveFields, least: Readonly<{ ms: number; words: string }>): WindowedSpec | string {
  const window = windowedOf(fields, kind, ["present"]);
  if (typeof window === "string") return window;
  return window.windowMs < least.ms ? `\`${kind}\`: the window is shorter than ${least.words}` : { kind, ...window };
}

/** Each open, watched check the facts pass, with its evidence. PURE over the facts. */
export function observedChecks(file: ChecksFile, facts: ObserveFacts): { id: string; evidence: string }[] {
  return Object.values(file.checks).flatMap((check) => {
    const evidence = observed(check, facts);
    return evidence === null ? [] : [{ id: check.id, evidence }];
  });
}

/** The evidence the board passes an open, watched check with, or null when it has not seen what the check's spec names. PURE over the facts. */
export function observed(check: CheckRecord, facts: ObserveFacts): string | null {
  const watch = check.observe;
  if (check.state !== "open" || watch === undefined || isWindowed(watch.spec)) return null;
  const evidence = seen(watch, facts);
  return evidence === null ? null : fitted(evidence);
}

/** What the reader of a watch's spec saw, or null. PURE over the facts. */
function seen(watch: Watch, facts: ObserveFacts): string | null {
  const { spec } = watch;
  switch (spec.kind) {
    case "sweep-ticket": return sweepTicket(spec, watch, facts);
    case "review": return review(spec, facts);
    case "queue-merge": return queueMerge(spec, watch, facts);
    case "wake": return wakeNoted(spec, watch, facts) ?? wakeLogged(spec, watch, facts);
    default: return null;
  }
}

/** A pull request in the repository that merged after the board began to watch, on a run whose log records no action of a person's. */
function queueMerge({ repository }: Extract<ObserveSpec, { kind: "queue-merge" }>, { from }: Watch, facts: ObserveFacts): string | null {
  for (const [key, events] of Object.entries(facts.queue.runLog ?? {})) {
    if (events.some(byPerson)) continue;
    const merge = events.find((event) => event.kind === "merged" && event.at >= from && PULL_URL.exec(event.url)?.[1] === repository);
    if (merge?.kind === "merged") return `${pullLabel(merge.url)} merged with no person (run ${key})`;
  }
  return null;
}

// --- THE WINDOWED SPECS (A11-302) ---

/** The file after every windowed check the board watches was looked at once: a result closes the check (failed on the first breach, passed when its window closes clean), a window that cannot say hands the check to an agent, and any other keeps its watch updated. Returns `file` itself when nothing changed. PURE over the facts. */
export function watchWindows(file: ChecksFile, facts: ObserveFacts, now: number): ChecksFile {
  return Object.values(file.checks).reduce((next, check) => {
    const step = watchStep(check, facts, now);
    if (step === null) return next;
    if ("close" in step) {
      const closed = closeCheck(next, check.id, { ...step.close, by: "board" }, now);
      return closed.ok ? closed.file : next;
    }
    if ("handoff" in step) return { checks: { ...next.checks, [check.id]: { ...check, runner: "agent", handedOff: step.handoff } } };
    return step.watch === check.observe ? next : { checks: { ...next.checks, [check.id]: { ...check, observe: step.watch } } };
  }, file);
}

/** What watching one windowed check comes to, or null while its change is not installed (the window has not begun) or the check is not a windowed one the board watches. PURE over the facts. */
export function watchStep(check: CheckRecord, facts: ObserveFacts, now: number): Step | null {
  const watch = windowedWatchOf(check);
  if (watch === null || awaitsInstall(watch, check, facts)) return null;
  const begun: WindowedWatch = watch.began === undefined ? { ...watch, began: now } : watch;
  switch (begun.spec.kind) {
    case "release-assets": return releaseStep(begun.spec, begun, facts, now);
    case "stack-merge": return stackStep(begun, facts, now);
    case "ci-total": return ciTotalStep(begun, facts, now);
    case "loop-hour": return loopHourStep(begun, facts, now);
    default: return sightingStep(begun.spec, begun, facts, now);
  }
}

/**
 * A stack-merge window (HEY-23): the first stacked pull request of the repository that a BOT settled since the window began passes it, with the repository, the number and who settled it. A stacked pull request a person settled is no pass: the
 * window stays open, and the handoff when it closes names each one with the user, so a verifier can fail the check citing it. A source the code host could not answer is no answer: the check is kept, or handed to an agent when the window closes. PURE over the facts.
 *
 * @param watch the begun watch of a `stack-merge` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function stackStep(watch: Watch, facts: ObserveFacts, now: number): Step {
  const { spec } = watch;
  if (spec.kind !== "stack-merge") return { watch };
  const settles = facts.stackSettles?.(spec.repository) ?? null;
  if (settles === null) return closedOrKept(watch, spec.windowMs, now, `could not read the stacked pull requests of ${spec.repository} from the code host`);
  const reading = stackReading(settles, spec.repository, watch.began ?? now);
  if ("passed" in reading) return { close: { result: "passed", evidence: fitted(reading.passed) } };
  return closedOrKept({ ...watch, reads: (watch.reads ?? 0) + 1 }, spec.windowMs, now, `did not see ${describeSpec(spec)}${reading.people}`);
}

/**
 * A ci-total window (HEY-26): once the second whole week since it began has ended and settled, the CI ledger's two weeks are compared. A ledger that cannot be read is no answer: the check is kept, or handed to an agent when the window closes. PURE over the facts.
 *
 * @param watch the begun watch of a `ci-total` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function ciTotalStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
  const ledger = facts.ciLedger?.() ?? null;
  if (ledger === null) return closedOrKept(watch, watch.spec.windowMs, now, "could not read the CI ledger");
  const { first, second, judgedAt } = comparedWeeks(watch.began ?? now);
  if (now < judgedAt) return { watch };
  if (ledger.since > dayOf(first)) return { handoff: `the ledger began on ${ledger.since}, after the week of ${dayOf(first)} started` };
  return weeksVerdict(weekOf(ledger.days, first), weekOf(ledger.days, second));
}

/**
 * A loop-hour window (HEY-42): once an hour of it has passed, the last hour is judged, and a pass or a fail closes the check with the readings. An hour that decides nothing keeps the check, with why on its watch,
 * until the window closes and an agent is handed it. PURE over the facts.
 *
 * @param watch the begun watch of a `loop-hour` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
function loopHourStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
  if (now - (watch.began ?? now) < HOUR_MS) return { watch };
  const readings = facts.loopReadings?.() ?? null;
  const verdict = readings === null ? null : loopHourVerdict(readings, now);
  if (verdict !== null && verdict.result !== "undecided") return { close: { result: verdict.result, evidence: fitted(verdictEvidence(verdict)) } };
  const why = verdict?.why ?? "the instance's minute record and draw reports could not be read";
  return closedOrKept(watch.undecided === why ? watch : { ...watch, undecided: why }, watch.spec.windowMs, now, `could not decide it: ${why}`);
}

/** A release-assets window: the first `count` releases since it began each need the asset. One of them without it fails the window; all of them with it pass it; a later release is not looked at, since the contract was met or broken by then. PURE over the facts. */
function releaseStep(spec: Extract<WindowedSpec, { kind: "release-assets" }>, watch: Watch, facts: ObserveFacts, now: number): Step {
  const releases = facts.releases?.(spec.repository) ?? null;
  if (releases === null) return closedOrKept(watch, spec.windowMs, now, "could not be read from this host");
  const next = releasesSince(releases, watch.began ?? now).slice(0, spec.count);
  const lacking = next.find((release) => !release.assets.some((asset) => holds(asset, spec.asset)));
  if (lacking !== undefined) return { close: { result: "failed", evidence: fitted(`release ${lacking.tag} of ${spec.repository} (${stamp(lacking.at)}) has no ${spec.asset} asset`) } };
  if (next.length >= spec.count) return { close: { result: "passed", evidence: fitted(`${describeSpec(spec)}: ${next.map((release) => release.tag).join(", ")}`) } };
  return closedOrKept({ ...watch, reads: (watch.reads ?? 0) + 1 }, spec.windowMs, now, `saw ${next.length} of ${spec.count} releases in ${windowWords(spec.windowMs)}`);
}

/**
 * The watch as it stands, or, once its window has closed without a result, the check handed to an agent: the board cannot say what it did not see. The deadline is {@link windowEnd}, which for a `ci-total` watch is later than its
 * written length; `windowMs` only words the handoff. PURE.
 */
function closedOrKept(watch: Watch, windowMs: number, now: number, why: string): Step {
  return now >= windowEnd(watch) ? { handoff: `the window of ${windowWords(windowMs)} closed and the board ${why}` } : { watch };
}

/** The result of one look at a windowed watch's source: a breach fails an `absent` window at once, citing the event; a window that closes clean passes it; a sighting passes a `present` one. PURE over the facts. */
function sightingStep(spec: SightingSpec, watch: Watch, facts: ObserveFacts, now: number): Step {
  const sightings = sightingsOf(spec, facts, now);
  if (sightings === null) return closedOrKept(watch, spec.windowMs, now, `could not read ${describeSpec(spec).replace(/^an? /, "")}'s source from this host`);
  const began = watch.began ?? now;
  const { fresh, baseline } = freshSightings(sightings, watch, began);
  const next: Watch = { ...watch, began, seen: baseline, reads: (watch.reads ?? 0) + 1 };
  if (spec.pass === "absent") return absentStep(spec, next, { breach: fresh[0], now, facts });
  if (fresh[0] !== undefined) return { close: { result: "passed", evidence: fitted(quoted(fresh[0])) } };
  return closedOrKept(next, spec.windowMs, now, `did not see ${describeSpec(spec)}`);
}

/**
 * An `absent` window of `spec` as `watch` has it: the first `breach` fails it at once, citing the event; with none, it passes once it has closed by `now`. A doctor read of `facts` that began before the window ended has
 * not seen the whole of it, so the pass waits for the next one. PURE over the facts.
 */
function absentStep(spec: SightingSpec, watch: Watch, { breach, now, facts }: Readonly<{ breach: Sighting | undefined; now: number; facts: ObserveFacts }>): Step {
  const began = watch.began ?? now;
  if (breach !== undefined) return { close: { result: "failed", evidence: fitted(`${quoted(breach)}: ${describeSpec(spec)} inside the ${windowWords(spec.windowMs)} window from ${stamp(began)}`) } };
  const seenTo = spec.kind === "doctor" ? facts.doctorReadAt ?? now : now;
  if (seenTo < windowEnd(watch)) return { watch };
  const clean = `no ${describeSpec(spec).replace(/^an? /, "")} from ${stamp(began)} to ${stamp(now)} (${windowWords(spec.windowMs)} window, read ${watch.reads} times)`;
  const said = spec.kind === "doctor" ? detailsOf(namedLines(spec, facts)) : "";
  return { close: { result: "passed", evidence: fitted(said === "" ? clean : `${clean}: ${said}`) } };
}

/** What the source of a windowed spec showed, or null when it could not be read. A release-assets, stack-merge, ci-total or loop-hour spec is judged by a step of its own, not here. PURE over the facts. */
function sightingsOf(spec: WindowedSpec, facts: ObserveFacts, now: number): readonly Sighting[] | null {
  switch (spec.kind) {
    case "run-log": return runLogSightings(spec, facts);
    case "merge-queue": return mergeQueueSightings(spec, facts);
    case "ci-history": return facts.ciFailures?.(spec.repository, spec.workflow, spec.branch) ?? null;
    case "doctor": return doctorSightings(spec, facts, now);
    case "release-assets":
    case "stack-merge":
    case "ci-total":
    case "loop-hour": return null;
  }
}

/** The removals from a repository's merge queue the board recorded on its runs, each as a sighting with no time: the board records the count, so the removals there when the window began are the baseline. PURE. */
function mergeQueueSightings({ repository, match }: Extract<WindowedSpec, { kind: "merge-queue" }>, facts: ObserveFacts): Sighting[] {
  return facts.queue.entries.flatMap((entry) => Object.entries(entry.queueHeads ?? {}).flatMap(([url, head]) => {
    if (PULL_URL.exec(url)?.[1] !== repository) return [];
    const jobs = (head.jobs ?? []).join(", ");
    if (!holds(`${jobs} ${head.note ?? ""}`, match)) return [];
    return Array.from({ length: head.removals }, (_, index) => ({ id: `${url}@${head.head}#${index + 1}`, text: `${pullLabel(url)} removed from the merge queue${jobs === "" ? "" : ` (failed: ${jobs})`}` }));
  }));
}

