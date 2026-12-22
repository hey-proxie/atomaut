/**
 * Split out of `src/ticket-mode/after-merge/observe.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CI_TOTAL_SETTLE_MS, CI_TOTAL_WINDOW_MIN_MS, DAY_MS, DoctorLine, HOUR_MS, LOOP_HOUR_WINDOW_MIN_MS, MINUTE_MS, OBSERVE_FORMS, ObserveFacts, ObserveFields, ObserveSpec, PERSON_ROUNDS, PassMode, RUN_EVENT_KINDS, RUN_EVENT_KIND_SET, Release, Sighting, SightingSpec, Step, WINDOW, WINDOWED_KINDS, WINDOW_MAX_MS, WakeLogged, Watch, Windowed, WindowedSpec, WindowedWatch, awaitsInstall, byPerson, closeObserved, comparedWeeks, describeObserve, describeSpec, detailsOf, doctorSightings, endedOn, filedKeys, fitted, freshSightings, hasArguments, holds, inScope, isCount, isWindowed, namedLines, openWatchOf, parseWindow, quoted, releasesSince, review, runLogSightings, stackWatchOf, stamp, sweepTicket, unknownSpecOf, wakeLogged, wakeNoted, watchedCiHistories, watchedReviewUrls, watchedSources, watchedStackMerges, watchesSweep, weeksVerdict, windowWords, windowedEnd, windowedOf, windowedWatchOf, withFiledBaselines, wordsOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { subjectOf, WAIT_ITEM_SEPARATOR, type Wait } from "../wait-on/wait-types.ts";
import { weekStart, WEEK_MS, type CiLedger, type WeekCi } from "../ci-spend/ledger.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent, RunEventKind } from "../queue/run-log.ts";
import type { StackSettle } from "../../plugins/contracts/code-host.ts";
import { closeCheck, EVIDENCE_CHARS, type CheckRecord, type ChecksFile } from "./checks.ts";
import { earliestByRepository, type StackWatch } from "./stack-merge.ts";
import { type LoopReadings } from "./loop-hour.ts";

const MINUTE_MS = 60_000;

export const HOUR_MS = 60 * MINUTE_MS;

export const DAY_MS = 24 * HOUR_MS;

/** The longest window a spec may name. */
export const WINDOW_MAX_MS = 31 * DAY_MS;

/** The shortest window of a `ci-total` spec: the two weeks it compares. */
export const CI_TOTAL_WINDOW_MIN_MS = 2 * WEEK_MS;

/** How long after the second week of a `ci-total` window it is judged: its last runs have to complete, be read and reach the ledger. It is the longest a hosted job may run. */
const CI_TOTAL_SETTLE_MS = 6 * HOUR_MS;

/** The shortest window of a `loop-hour` spec: the hour it judges. */
export const LOOP_HOUR_WINDOW_MIN_MS = HOUR_MS;

/** What a spec of the second family adds: whether it passes on nothing happening in its window (`absent`) or on something happening (`present`), and how long the window is. */
type Windowed = Readonly<{ pass: PassMode; windowMs: number }>;

/** Whether a window passes when nothing of the kind happens in it (`absent`, failing on the first that does), or when something does (`present`). */
export type PassMode = "absent" | "present";

/**
 * What the board watches for to pass a check by itself: the dependency sweep filing a ticket (for one `<repo>:<package>`, or any), a review landing on a pull request's head, a run's pull request in a repository
 * merging with no person's action on the run, or the board waking a worker on its declared wait (of one kind, or any).
 */
export type ObserveSpec =
  | Readonly<{ kind: "sweep-ticket"; scope?: string }>
  | Readonly<{ kind: "review"; url: string }>
  | Readonly<{ kind: "queue-merge"; repository: string }>
  | Readonly<{ kind: "wake"; wait?: Wait["kind"] }>
  | WindowedSpec;

/**
 * The specs of the second family (A11-302), each over one source: an event of the run log, optionally with a text in it; a removal of a pull request of a repository from the merge queue, optionally with a failed job named; a failed workflow
 * run of a repository's branch; a check of a host's doctor, failing (`absent`) or ok (`present`); the next `count` releases of a repository each carrying an asset (`pass` is `present`: the first release without it is the breach); a pull request
 * of a repository that is in a stack and that a bot queued or merged (HEY-23, `pass` is `present`); a fall in the weighted CI minutes from the first whole week of the window to the second (HEY-26, `pass` is `present`);
 * an hour with a run live throughout that decides the event loop and page reads, passed or failed (HEY-42, `pass` is `present`).
 */
export type WindowedSpec =
  | (Windowed & Readonly<{ kind: "run-log"; event: RunEventKind; match?: string }>)
  | (Windowed & Readonly<{ kind: "merge-queue"; repository: string; match?: string }>)
  | (Windowed & Readonly<{ kind: "ci-history"; repository: string; workflow: string; branch?: string }>)
  | (Windowed & Readonly<{ kind: "doctor"; host: string; check: string }>)
  | (Windowed & Readonly<{ kind: "release-assets"; repository: string; asset: string; count: number }>)
  | (Windowed & Readonly<{ kind: "stack-merge"; repository: string }>)
  | (Windowed & Readonly<{ kind: "ci-total" }>)
  | (Windowed & Readonly<{ kind: "loop-hour" }>);

/** The kinds of the second family. */
export const WINDOWED_KINDS: readonly string[] = ["run-log", "merge-queue", "ci-history", "doctor", "release-assets", "stack-merge", "ci-total", "loop-hour"] satisfies readonly WindowedSpec["kind"][];

/** What the board keeps of a check it watches: when it began to watch, and what it has read since. */
export type Watch = Readonly<{
  spec: ObserveSpec;
  /** When the board began to watch: the check's listing, or the migration that gave it this spec. */
  from: number;
  /** For `sweep-ticket`, the dependency sweep's filed keys then. */
  filed?: readonly string[];
  /** For a windowed spec: when the check's change first read as installed, which is when its window began. */
  began?: number;
  /** For a windowed spec: the ids of the sightings with no time that were there when the window began, which are no breach. */
  seen?: readonly string[];
  /** For a windowed spec: how many times the source was read since the window began. */
  reads?: number;
  /** For `loop-hour`: why the last hour looked at decided nothing (HEY-42). */
  undecided?: string;
}>;

/** When the window of `spec` begun at `start` closes. A `ci-total` window stays open until the second week it compares is judged, however short it was written. PURE. */
export const windowedEnd = (spec: WindowedSpec, start: number): number => (spec.kind === "ci-total" ? Math.max(start + spec.windowMs, comparedWeeks(start).judgedAt) : start + spec.windowMs);

/** The two weeks a `ci-total` window begun at `began` compares: the first whole ISO week from then on and the one after it, and when they are judged. Nothing from before `began` is in them. PURE. */
export function comparedWeeks(began: number): Readonly<{ first: number; second: number; judgedAt: number }> {
  const first = weekStart(began) === began ? began : weekStart(began) + WEEK_MS;
  return { first, second: first + WEEK_MS, judgedAt: first + 2 * WEEK_MS + CI_TOTAL_SETTLE_MS };
}

/** The specs, as a plan writes them: the kind, then its one argument. */
export const OBSERVE_FORMS = [
  "sweep-ticket [<repo>:<package>]", "review <pull request URL>", "queue-merge <owner/repo>", "wake [fleetJob|ciRun|pullRequest|ticket]",
  "run-log <event kind> [<text>]", "merge-queue <owner/repo> [<failed job>]", "ci-history <owner/repo> <workflow> [<branch>]", "doctor <host> <check>", "release-assets <owner/repo> <asset> [<count>]", "stack-merge <owner/repo>", "ci-total", "loop-hour",
] as const;

/** Every kind of event a run's log holds: a record, so a kind added to the log fails the typecheck here until `run-log` can name it. */
const RUN_EVENT_KIND_SET: Readonly<Record<RunEventKind, true>> = {
  queued: true, planned: true, started: true, round: true, "round-dropped": true, "pr-opened": true, verdict: true, rereview: true, standoff: true, cap: true, "needs-you": true, "push-check": true, "command-stopped": true, "ticket-process": true, answered: true, "pane-input": true, "auto-answered": true, published: true, merged: true,
  "base-merge": true, "cancelled-rerun": true, "tracker-write": true, "outcome-unread": true, wake: true, finished: true, dismissed: true, removed: true, requeued: true,
};

/** The kinds of event a run's log holds, which `run-log` names. */
export const RUN_EVENT_KINDS = Object.keys(RUN_EVENT_KIND_SET) as readonly RunEventKind[];

/** The fields a plan gives a spec of the second family beside `Observe:`. */
export type ObserveFields = Readonly<{ pass?: string; window?: string }>;

const WINDOW = /^(\d+)\s*(m|h|d)$/;

/** Whether a spec has between `least` and `most` arguments. PURE. */
export const hasArguments = (args: readonly string[], least: number, most: number): boolean => args.length >= least && args.length <= most;

/** Whether the optional count of a `release-assets` spec is absent or a number from 1 to 99. PURE. */
export const isCount = (word: string | undefined): boolean => word === undefined || /^[1-9]\d?$/.test(word);

/**
 * Why `[kind, ...args]` is not the form the spec is read as: the form is the declared one the kind starts
 * with, else the kind itself.
 *
 * @param kind the spec's first word
 * @param args the words after the kind
 * @returns the refusal naming the form
 */
export function unknownSpecOf(kind: string, args: readonly string[]): string {
  const form = OBSERVE_FORMS.find((each) => each.startsWith(kind)) ?? kind;
  return `\`${[kind, ...args].join(" ")}\` is not \`${form}\``;
}

/** The pass condition and window a spec of the second family is given, or why they are not. PURE. */
export function windowedOf({ pass, window }: ObserveFields, kind: string, passes: readonly PassMode[]): Windowed | string {
  const given = pass === undefined ? "" : pass.trim().replace(/^`+(.*?)`+$/, "$1");
  if (!passes.includes(given as PassMode)) return `\`${kind}\` needs \`Pass: ${passes.join(" | ")}\`${given === "" ? "" : `, not "${given}"`}`;
  const windowMs = parseWindow(window);
  return typeof windowMs === "string" ? `\`${kind}\`: ${windowMs}` : { pass: given as PassMode, windowMs };
}

/** A window as a plan writes it ("30m", "6h", "7d"), in milliseconds, or why it is not one. PURE. */
export function parseWindow(text: string | undefined): number | string {
  const given = text === undefined ? "" : text.trim().replace(/^`+(.*?)`+$/, "$1");
  const [, count, unit] = WINDOW.exec(given) ?? [];
  if (count === undefined) return `the window ${given === "" ? "is missing" : `"${given}" is not a number of minutes, hours or days, such as 30m, 6h or 7d`}`;
  const ms = Number(count) * (unit === "m" ? MINUTE_MS : unit === "h" ? HOUR_MS : DAY_MS);
  if (ms <= 0) return "the window is empty";
  return ms > WINDOW_MAX_MS ? "the window is longer than 31 days" : ms;
}

/** Words as a plan writes them: separated by white space, a double-quoted run being one word. PURE. */
export function wordsOf(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare);
}

/** What the readers read: the dependency sweep's requests by key (null when its file could not be read), the queue's runs and run log, and the review standing on a pull request's current head. */
export type ObserveFacts = Readonly<{
  dependencyTickets: Readonly<Record<string, DependencyEntry>> | null;
  queue: Pick<Queue, "entries" | "runLog">;
  /** The newest approving or change-requesting review on the pull request's current head; null when there is none, or it cannot be read. */
  reviewOn: (url: string) => "APPROVED" | "CHANGES_REQUESTED" | null;
  /** The failed workflow runs of a repository's branch (the default when none is named), each as a sighting, or null when the code host could not be asked (A11-302). Absent: the host cannot be asked. */
  ciFailures?: (repository: string, workflow: string, branch: string | undefined) => readonly Sighting[] | null;
  /** The lines of a host's doctor, or null when that host's doctor cannot be read from here (A11-302). Absent: no host's can. */
  doctor?: (host: string) => readonly DoctorLine[] | null;
  /** When the read of those lines began (HEY-28): the board keeps a read for some minutes. Absent: they are read now. */
  doctorReadAt?: number;
  /** The releases of a repository with the assets each carries, or null when they cannot be read from here (A11-302). Absent: none can. */
  releases?: (repository: string) => readonly Release[] | null;
  /** The stacked pull requests of a repository settled since its watches began, each with who settled it, or null when the code host could not be asked (HEY-23). Absent: the host cannot be asked. */
  stackSettles?: (repository: string) => readonly StackSettle[] | null;
  /** The CI ledger (HEY-26): the day it began and its days, or null when it cannot be read. Absent: it cannot be. */
  ciLedger?: () => Pick<CiLedger, "since" | "days"> | null;
  /** The instance's minutes and the pages' draw reports (HEY-42), or null when they cannot be read. Absent: they cannot be. */
  loopReadings?: () => LoopReadings | null;
  /** Whether the check's change is in a release installed on this host (A11-302): a window begins when it first is. Absent: every change reads as installed. */
  installed?: (check: CheckRecord) => boolean;
}>;

/** One thing a source showed that a windowed spec looks for: a stable `id`, its `text` as the evidence quotes it, and when it happened when the source says (`at`). A sighting with no time is judged against what was there when the window began. */
export type Sighting = Readonly<{ id: string; text: string; at?: number }>;

/** One line of a host's doctor: the name of the check, whether it is ok, and what it says; and, when the doctor gives them, whether a failing check is only a warning, and the command that fixes it (A11-504). `at` is when what failed it happened, for a row that looks back over time; a line without it says how the host stands now (HEY-28). */
export type DoctorLine = Readonly<{ name: string; ok: boolean; detail: string; warning?: true; fix?: string | null; at?: number }>;

/** A release of a repository: its tag, when it was published (epoch milliseconds) and the names of its assets. */
export type Release = Readonly<{ tag: string; at: number; assets: readonly string[] }>;

/** The dependency sweep's keys whose request filed a ticket. PURE. */
export const filedKeys = (tickets: Readonly<Record<string, DependencyEntry>>): string[] => Object.entries(tickets).filter(([, entry]) => entry.state === "filed").map(([key]) => key);

/** The causes of a round a person's word queued: Respond, approving draft pull requests, and talking to the run. */
const PERSON_ROUNDS: readonly string[] = ["asked", "approved", "talk"];

/** Whether an event records a person's action on a run: an answer of any kind (the terminal's included), something a person typed into its pane (HEY-5), or a round a person queued. PURE. */
export const byPerson = (event: RunEvent): boolean => event.kind === "answered" || (event.kind === "pane-input" && event.by === "person") || (event.kind === "round" && PERSON_ROUNDS.includes(event.cause));

/** One line of evidence, cut to the length a close takes. PURE. */
export const fitted = (evidence: string): string => (evidence.length > EVIDENCE_CHARS ? `${evidence.slice(0, EVIDENCE_CHARS - 1)}…` : evidence);

/** The pull requests the open checks that watch for a review name, once each. PURE. */
export const watchedReviewUrls = (file: ChecksFile): string[] => [...new Set(Object.values(file.checks).flatMap((check) => {
  const spec = check.state === "open" ? check.observe?.spec : undefined;
  return spec?.kind === "review" ? [spec.url] : [];
}))];

/**
 * The `ci-history` specs the open board checks with a windowed watch hold, once each by repository, workflow and branch. A watch that has not begun while its change is not installed is not looked at (`watchStep`), so its runs are not read either. PURE.
 */
export function watchedCiHistories(file: ChecksFile, installed?: (check: CheckRecord) => boolean): Extract<WindowedSpec, { kind: "ci-history" }>[] {
  const specs = Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    if (watch === null || watch.spec.kind !== "ci-history") return [];
    return watch.began === undefined && installed?.(check) === false ? [] : [watch.spec];
  });
  return [...new Map(specs.map((spec) => [JSON.stringify([spec.repository, spec.workflow, spec.branch]), spec] as const)).values()];
}

/**
 * The repositories whose `stack-merge` watches the open board checks hold, each with the earliest time a watch of it began (its window, or now while the board has not begun it): the time the sweep reads settles from. A watch that has
 * not begun while its change is not installed is not looked at (`watchStep`), so its repository is not read either. PURE.
 *
 * @param file the checks
 * @param now the clock, in epoch milliseconds
 * @param installed whether a check's change is in a release installed on this host; absent: every change reads as installed
 */
export function watchedStackMerges(file: ChecksFile, now: number, installed?: (check: CheckRecord) => boolean): StackWatch[] {
  return earliestByRepository(Object.values(file.checks).flatMap((check) => stackWatchOf(check, now, installed)));
}

/**
 * The repository a check's `stack-merge` watch reads and when it began, as a one-item list, or none for any other check or a watch that has not begun while its change is not installed. PURE.
 *
 * @param check one check of the board's file
 * @param now the clock, in epoch milliseconds
 * @param installed whether a check's change is in a release installed on this host
 */
function stackWatchOf(check: CheckRecord, now: number, installed?: (check: CheckRecord) => boolean): StackWatch[] {
  const watch = windowedWatchOf(check);
  if (watch === null || watch.spec.kind !== "stack-merge") return [];
  if (watch.began === undefined && installed?.(check) === false) return [];
  return [{ repository: watch.spec.repository, since: watch.began ?? now }];
}

/** Whether any open check watches the dependency sweep: only then is its file read. PURE. */
export const watchesSweep = (file: ChecksFile): boolean => Object.values(file.checks).some((check) => check.state === "open" && check.observe?.spec.kind === "sweep-ticket");

/** The file with the dependency sweep's filed keys `filed` recorded on each open `sweep-ticket` check that has none yet, so only a ticket filed after it began to watch passes it. Returns `file` itself when none needs them. PURE. */
export function withFiledBaselines(file: ChecksFile, filed: readonly string[]): ChecksFile {
  const needing = Object.values(file.checks).filter((check) => check.state === "open" && check.observe?.spec.kind === "sweep-ticket" && check.observe.filed === undefined);
  if (needing.length === 0) return file;
  return { checks: { ...file.checks, ...Object.fromEntries(needing.map((check) => [check.id, { ...check, observe: { ...check.observe!, filed: [...filed] } }])) } };
}

/** A ticket the dependency sweep filed, for a key it had not filed when the board began to watch. */
export function sweepTicket({ scope }: Extract<ObserveSpec, { kind: "sweep-ticket" }>, { filed }: Watch, facts: ObserveFacts): string | null {
  if (filed === undefined || facts.dependencyTickets === null) return null;
  const before = new Set(filed);
  for (const [key, entry] of Object.entries(facts.dependencyTickets)) {
    if (entry.state === "filed" && !before.has(key) && inScope(key, scope)) return `${entry.ticket} filed by the dependency sweep for ${key}`;
  }
  return null;
}

/** Whether a dependency store key is one of `scope`'s (`<repo>:<package>`), at any major: a major update's key is `<repo>:<package>@<major>`, its package in lower case. PURE. */
const inScope = (key: string, scope: string | undefined): boolean => scope === undefined || key.toLowerCase().startsWith(`${scope.toLowerCase()}@`);

/** A review standing on the named pull request's current head. */
export function review({ url }: Extract<ObserveSpec, { kind: "review" }>, facts: ObserveFacts): string | null {
  const state = facts.reviewOn(url);
  return state === null ? null : `review ${state} on ${url}`;
}

/** A run whose worker the board woke, after the watch's `from`, because what the run declared it waits on (of the spec's `wait` kind, when it names one) finished or failed: read from the `working` note of each run in `facts`. */
export function wakeNoted({ wait }: Extract<ObserveSpec, { kind: "wake" }>, { from }: Watch, facts: ObserveFacts): string | null {
  for (const entry of facts.queue.entries) {
    const note = entry.working;
    if (note?.woke === undefined || note.woke.why === "late" || note.woke.at < from) continue;
    const items = (note.ended ?? note.waits ?? []).filter((item) => wait === undefined || item.kind === wait);
    if (wait !== undefined && items.length === 0) continue;
    return `${entry.ticket.key} woken by the board on ${items.map(subjectOf).join("; ") || "its declared wait"}`;
  }
  return null;
}

/** A run whose log in `facts` has a `wake` event after the watch's `from` for a finished or failed wait (of the spec's `wait` kind, when it names one). The log outlasts the `working` note, so a run whose card was dismissed still counts (HEY-43). A prompt herdr refused woke nobody. */
export function wakeLogged({ wait }: Extract<ObserveSpec, { kind: "wake" }>, { from }: Watch, facts: ObserveFacts): string | null {
  const counts = (event: RunEvent): event is WakeLogged => event.kind === "wake" && event.accepted && event.why !== "late" && event.at >= from && (wait === undefined || endedOn(event, wait));
  for (const [key, events] of Object.entries(facts.queue.runLog ?? {})) {
    const woken = events.find(counts);
    if (woken !== undefined) return `${key} woken by the board on ${woken.wait} (${woken.why})`;
  }
  return null;
}

/** A `wake` event of a run's log. */
type WakeLogged = Extract<RunEvent, { kind: "wake" }>;

/** Whether a wake is known to have ended on an item of kind `wait`, from its `why` and the items its `wait` field `declared`: a finished wait ended every one, and a failed one ended some, which the event does not name, so then every item must be of the kind. PURE. */
function endedOn({ why, wait: declared }: WakeLogged, wait: Wait["kind"]): boolean {
  const ofKind = (item: string): boolean => item.startsWith(`${wait} `);
  const items = declared.split(WAIT_ITEM_SEPARATOR);
  return why === "finished" ? items.some(ofKind) : items.every(ofKind);
}

/** The file with each of `passes` closed passed by the board, with its evidence. A check closed meanwhile stays as it was. PURE. */
export function closeObserved(file: ChecksFile, passes: readonly { id: string; evidence: string }[], now: number): ChecksFile {
  return passes.reduce((next, { id, evidence }) => {
    const closed = closeCheck(next, id, { result: "passed", evidence, by: "board" }, now);
    return closed.ok ? closed.file : next;
  }, file);
}

/** What watching a windowed check once comes to: a result with its evidence, the check handed to an agent with why, or the watch as it now stands. */
export type Step = Readonly<{ close: { result: "passed" | "failed"; evidence: string } } | { handoff: string } | { watch: Watch }>;

/** The releases published since the window began, oldest first. PURE. */
export const releasesSince = (releases: readonly Release[], began: number): Release[] => releases.filter((release) => release.at >= began).sort((a, b) => a.at - b.at);

/** A sighting as the evidence quotes it: its text, and when it happened when the source says. PURE. */
export const quoted = (sighting: Sighting): string => `${sighting.text}${sighting.at === undefined ? "" : ` at ${stamp(sighting.at)}`}`;

/** A date as the evidence says it: the day and the minute, in UTC. PURE. */
export const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/** A watch whose spec is windowed. */
export type WindowedWatch = Watch & Readonly<{ spec: WindowedSpec }>;

/** Whether the window of `watch` has not begun because the change of `check` does not read as installed in `facts`. PURE over the facts. */
export const awaitsInstall = (watch: Watch, check: CheckRecord, facts: ObserveFacts): boolean => watch.began === undefined && facts.installed?.(check) === false;

/**
 * The week `after` passes against the week `before` when its weighted CI minutes are fewer, and fails otherwise, citing both. A first week with no minutes, or a second with no jobs, cannot be compared, and hands the check to an agent: a
 * week nothing was recorded in is not a fall. A second week whose jobs weigh nothing is one. PURE.
 */
export function weeksVerdict(before: WeekCi, after: WeekCi): Step {
  if (before.weighted === 0 || after.jobs === 0) return { handoff: `the ledger holds no minutes for the week of ${before.weighted === 0 ? before.from : after.from}` };
  const evidence = `week of ${before.from}: ${before.weighted} weighted min; week of ${after.from}: ${after.weighted}`;
  return { close: { result: after.weighted < before.weighted ? "passed" : "failed", evidence } };
}

/** The windowed specs whose source is a list of sightings: every one but the four with a reader of their own. */
export type SightingSpec = Exclude<WindowedSpec, { kind: "release-assets" | "stack-merge" | "ci-total" | "loop-hour" }>;

/** What `lines` say, those that say anything. PURE. */
export const detailsOf = (lines: readonly DoctorLine[]): string => lines.map((line) => line.detail).filter((detail) => detail !== "").join("; ");

/** The sightings a look at the source adds to what the window already saw: the ones not in its baseline, and none that happened before the window began, earliest first. The baseline is the sightings with no time that were there at the first look. PURE. */
export function freshSightings(sightings: readonly Sighting[], watch: Watch, began: number): Readonly<{ fresh: Sighting[]; baseline: string[] }> {
  const baseline = new Set(watch.seen ?? sightings.filter((sighting) => sighting.at === undefined).map(({ id }) => id));
  const fresh = sightings.filter((sighting) => !baseline.has(sighting.id) && (sighting.at === undefined || sighting.at >= began)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { fresh, baseline: [...baseline] };
}

/** The events of the run log of the kind the spec names, each as a sighting. PURE. */
export function runLogSightings({ event, match }: Extract<WindowedSpec, { kind: "run-log" }>, facts: ObserveFacts): Sighting[] {
  return Object.entries(facts.queue.runLog ?? {}).flatMap(([key, events]) => events.flatMap((each) => {
    if (each.kind !== event) return [];
    const words = Object.entries(each).filter(([name, value]) => name !== "kind" && typeof value === "string").map(([, value]) => value as string).join(" ");
    return holds(words, match) ? [{ id: `${key}@${each.at}:${each.kind}`, at: each.at, text: `${key}: ${each.kind}${words === "" ? "" : ` ${words}`}` }] : [];
  }));
}

/** Whether `text` holds `match`, ignoring case; any text holds no match. PURE. */
export const holds = (text: string, match: string | undefined): boolean => match === undefined || text.toLowerCase().includes(match.toLowerCase());

/** The lines of a host's doctor the spec asks for: the named check failing for `absent`, passing for `present`. Null when the host's doctor cannot be read, or shows no such check, so a clean window is never read from nothing. PURE. */
export function doctorSightings(spec: Extract<WindowedSpec, { kind: "doctor" }>, facts: ObserveFacts, now: number): Sighting[] | null {
  const { host, pass } = spec;
  const named = namedLines(spec, facts);
  if (named.length === 0) return null;
  return named.filter((line) => line.ok === (pass === "present")).map((line) => ({ id: `${host}:${line.name}`, at: line.at ?? now, text: `${host} doctor: ${line.name} ${line.ok ? "ok" : "not ok"}${line.detail === "" ? "" : ` (${line.detail})`}` }));
}

/** The lines of the host's doctor in `facts` that carry the check the spec names; none when it cannot be read. PURE over the facts. */
export const namedLines = ({ host, check }: Extract<WindowedSpec, { kind: "doctor" }>, facts: ObserveFacts): DoctorLine[] =>
  facts.doctor?.(host)?.filter((line) => line.name.toLowerCase().includes(check.toLowerCase())) ?? [];

/** Whether any open board check watches a source that is read from outside the queue, so the sweep reads it only then: the code host's workflow runs, a host's doctor, a repository's releases. PURE. */
export const watchedSources = (file: ChecksFile): ReadonlySet<WindowedSpec["kind"]> =>
  new Set(Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    return watch !== null && isWindowed(watch.spec) ? [watch.spec.kind] : [];
  }));

/** The watch of an open `board` check whose spec is windowed, or null for any other check. PURE. */
export function windowedWatchOf(check: CheckRecord): WindowedWatch | null {
  const watch = openWatchOf(check);
  return watch !== null && isWindowed(watch.spec) ? (watch as WindowedWatch) : null;
}

/** Whether a spec is of the second family. PURE. */
export const isWindowed = (spec: ObserveSpec): spec is WindowedSpec => WINDOWED_KINDS.includes(spec.kind);

/** The watch of an open `board` check, or null for any other check. PURE. */
export const openWatchOf = (check: CheckRecord): Watch | null => (check.state === "open" && check.runner === "board" && check.observe !== undefined ? check.observe : null);

/** What any spec watches for, as a ticket's Run detail says it. PURE. */
export function describeObserve(spec: ObserveSpec): string {
  switch (spec.kind) {
    case "sweep-ticket": return `a ticket filed by the dependency sweep${spec.scope === undefined ? "" : ` for ${spec.scope}`}`;
    case "review": return `a review on ${spec.url}`;
    case "queue-merge": return `a pull request merged in ${spec.repository} with no person`;
    case "wake": return `the board waking a run on its declared wait${spec.wait === undefined ? "" : ` (${spec.wait})`}`;
    case "ci-total": return describeSpec(spec);
    default: return `${spec.pass === "absent" ? "no " : ""}${describeSpec(spec).replace(/^an? /, "")} within ${windowWords(spec.windowMs)}`;
  }
}

/** A window as a person reads it: the largest whole unit it is. PURE. */
export function windowWords(ms: number): string {
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} d`;
  return ms % HOUR_MS === 0 ? `${ms / HOUR_MS} h` : `${Math.round(ms / MINUTE_MS)} min`;
}

/** What a windowed spec watches, as the evidence and the handoff say it. PURE. */
export function describeSpec(spec: WindowedSpec): string {
  switch (spec.kind) {
    case "run-log": return `a ${spec.event} event in the run log${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    case "merge-queue": return `a removal from ${spec.repository}'s merge queue${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    case "ci-history": return `a failed ${spec.workflow} run of ${spec.repository}${spec.branch === undefined ? "" : ` on ${spec.branch}`}`;
    case "doctor": return `${spec.host}'s doctor ${spec.pass === "absent" ? "failing" : "passing"} ${spec.check}`;
    case "release-assets": return `${spec.count === 1 ? "the next release" : `the next ${spec.count} releases`} of ${spec.repository} carrying ${spec.asset}`;
    case "stack-merge": return `a stacked pull request of ${spec.repository} settled by a bot`;
    case "ci-total": return "a fall in the weekly CI total";
    case "loop-hour": return "a decided hour of the event loop and page reads";
  }
}
