// @ts-check
/** Watches a windowed check each time the board looks at it: a sighting, a release, a stacked merge, the CI ledger or the loop hour decides the window, and a window that closes with no answer goes to an agent. */
import { pullLabel } from "../../board-view/pull-label.ts";
import { dayOf, weekOf } from "../../ci-spend/ledger.ts";
import type { WeekCi } from "../../ci-spend/ledger.types.ts";
import type { RunEvent } from "../../queue/run-log.ts";
import { type CheckRecord, type ChecksFile,closeCheck } from "../checks.ts";
import { loopHourVerdict, verdictEvidence } from "../loop-hour.ts";
import { stackReading } from "../stack-merge.ts";
import { fitted, windowedWatchOf } from "./event-checks.ts";
import { comparedWeeks, DAY_MS, HOUR_MS, isWindowed, MINUTE_MS, PULL_URL, windowEnd } from "./watch-model.ts";
import type { DoctorLine, ObserveFacts, ObserveSpec, Release, Sighting, Step, Watch, WindowedSpec, WindowedWatch } from "./watch-model.types.ts";
import type { AbsentLook, ClosingStep, DoctorSpec, FreshSightings, MergeQueueSpec, ReleaseStep, RunLogSpec, SightingSpec, SightingStep,WatchLook } from "./window-steps.types.ts";

/**
 * A date as the evidence says it: the day and the minute, in UTC. PURE.
 * @param at the time, in epoch milliseconds
 */
const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/** Whether `text` holds `match`, ignoring case; any text holds no match. PURE. */
const hasMatch = (text: string, match: string | undefined): boolean => match === undefined || text.toLowerCase().includes(match.toLowerCase());

/**
 * The releases published since the window began, oldest first. PURE.
 * @param releases the repository's releases
 * @param began when the window began, in epoch milliseconds
 */
const releasesSince = (releases: readonly Release[], began: number): Release[] => releases.filter((release) => release.at >= began).toSorted((a, b) => a.at - b.at);

/**
 * A sighting as the evidence quotes it: its text, and when it happened when the source says. PURE.
 * @param sighting the sighting to quote
 */
const quoted = (sighting: Sighting): string => `${sighting.text}${sighting.at === undefined ? "" : ` at ${stamp(sighting.at)}`}`;

/** The file after every windowed check the board watches was looked at once: a result closes the check (failed on the first breach, passed when its window closes clean), a window that cannot say hands the check to an agent, and any other keeps its watch updated. Returns `file` itself when nothing changed. PURE over the facts.
 * @param file the board's checks
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchWindows(file: ChecksFile, facts: ObserveFacts, now: number): ChecksFile {
  let next = file;
  for (const check of Object.values(file.checks)) next = watchCheck(next, check, { facts, now });
  return next;
}

/**
 * The file after one windowed check was looked at: the check closed or handed to an agent, its watch updated, or the file as it was. PURE over the facts.
 * @param file the board's checks
 * @param check the check looked at
 * @param look what the readers read, and the clock in epoch milliseconds
 */
function watchCheck(file: ChecksFile, check: CheckRecord, look: WatchLook): ChecksFile {
  const step = watchStep(check, look.facts, look.now);
  if (step === null) return file;
  if ("close" in step) {
    const closed = closeCheck(file, check.id, { request: { ...step.close, by: "board" }, now: look.now });
    return closed.ok ? closed.file : file;
  }
  if ("handoff" in step) return { checks: { ...file.checks, [check.id]: { ...check, runner: "agent", handedOff: step.handoff } } };
  return step.watch === check.observe ? file : { checks: { ...file.checks, [check.id]: { ...check, observe: step.watch } } };
}

/**
 * What watching one windowed check comes to, or null while its change is not installed (the window has not begun) or the check is not a windowed one the board watches. PURE over the facts.
 * @param check the check to watch
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchStep(check: CheckRecord, facts: ObserveFacts, now: number): Step | null {
  const watch = windowedWatchOf(check);
  if (watch === null || isAwaitingInstall(watch, check, facts)) return null;
  const begun: WindowedWatch = watch.began === undefined ? { ...watch, began: now } : watch;
  switch (begun.spec.kind) {
    case "release-assets": { return releaseStep({ spec: begun.spec, watch: begun, facts, now });
    }
    case "stack-merge": { return stackStep(begun, facts, now);
    }
    case "ci-total": { return ciTotalStep(begun, facts, now);
    }
    case "loop-hour": { return loopHourStep(begun, facts, now);
    }
    default: { return sightingStep({ spec: begun.spec, watch: begun, facts, now });
    }
  }
}

/**
 * Whether the window of `watch` has not begun because the change of `check` does not read as installed in `facts`. PURE over the facts.
 * A window is about the release that carries its change, and the time before that release reaches this host says nothing, so the window begins when the change first reads as installed and a sighting before that is no breach.
 */
const isAwaitingInstall = (watch: Watch, check: CheckRecord, facts: ObserveFacts): boolean => watch.began === undefined && facts.installed?.(check) === false;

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
  if (settles === null) return closedOrKept({ watch, windowMs: spec.windowMs, now, why: `could not read the stacked pull requests of ${spec.repository} from the code host` });
  const reading = stackReading(settles, spec.repository, watch.began ?? now);
  if ("passed" in reading) return { close: { result: "passed", evidence: fitted(reading.passed) } };
  return closedOrKept({ watch: { ...watch, reads: (watch.reads ?? 0) + 1 }, windowMs: spec.windowMs, now, why: `did not see ${describeSpec(spec)}${reading.people}` });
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
  if (ledger === null) return closedOrKept({ watch, windowMs: watch.spec.windowMs, now, why: "could not read the CI ledger" });
  const { first, second, judgedAt } = comparedWeeks(watch.began ?? now);
  if (now < judgedAt) return { watch };
  if (ledger.since > dayOf(first)) return { handoff: `the ledger began on ${ledger.since}, after the week of ${dayOf(first)} started` };
  return weeksVerdict(weekOf(ledger.days, first), weekOf(ledger.days, second));
}

/**
 * The week `after` passes against the week `before` when its weighted CI minutes are fewer, and fails otherwise, citing both. A first week with no minutes, or a second with no jobs, cannot be compared, and hands the check to an agent: a
 * week nothing was recorded in is not a fall. A second week whose jobs weigh nothing is one. PURE.
 */
function weeksVerdict(before: WeekCi, after: WeekCi): Step {
  if (before.weighted === 0 || after.jobs === 0) return { handoff: `the ledger holds no minutes for the week of ${before.weighted === 0 ? before.from : after.from}` };
  const evidence = `week of ${before.from}: ${before.weighted} weighted min; week of ${after.from}: ${after.weighted}`;
  return { close: { result: after.weighted < before.weighted ? "passed" : "failed", evidence } };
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
  return closedOrKept({ watch: watch.undecided === why ? watch : { ...watch, undecided: why }, windowMs: watch.spec.windowMs, now, why: `could not decide it: ${why}` });
}

/**
 * A release-assets window: the first `count` releases since it began each need the asset. One of them without it fails the window; all of them with it pass it; a later release is not looked at, since the contract was met or broken by then. PURE over the facts.
 * @param step what the step judges
 * @param step.spec the `release-assets` spec
 * @param step.watch the watch of the check
 * @param step.facts what the readers read
 * @param step.now the clock, in epoch milliseconds
 */
function releaseStep(step: ReleaseStep): Step {
  const { spec, watch, facts, now } = step;
  const releases = facts.releases?.(spec.repository) ?? null;
  if (releases === null) return closedOrKept({ watch, windowMs: spec.windowMs, now, why: "could not be read from this host" });
  const next = releasesSince(releases, watch.began ?? now).slice(0, spec.count);
  const lacking = next.find((release) => release.assets.every((asset) => !hasMatch(asset, spec.asset)));
  if (lacking !== undefined) return { close: { result: "failed", evidence: fitted(`release ${lacking.tag} of ${spec.repository} (${stamp(lacking.at)}) has no ${spec.asset} asset`) } };
  if (next.length >= spec.count) return { close: { result: "passed", evidence: fitted(`${describeSpec(spec)}: ${next.map((release) => release.tag).join(", ")}`) } };
  return closedOrKept({ watch: { ...watch, reads: (watch.reads ?? 0) + 1 }, windowMs: spec.windowMs, now, why: `saw ${next.length} of ${spec.count} releases in ${windowWords(spec.windowMs)}` });
}

/**
 * A window as a person reads it: the largest whole unit it is. PURE.
 * @param ms the window's length, in milliseconds
 */
function windowWords(ms: number): string {
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} d`;
  return ms % HOUR_MS === 0 ? `${ms / HOUR_MS} h` : `${Math.round(ms / MINUTE_MS)} min`;
}

/**
 * The watch as it stands, or, once its window has closed without a result, the check handed to an agent: the board cannot say what it did not see.
 * A source the board could not read is never a clean window. The deadline is {@link windowEnd}, which for a `ci-total` watch is later than its
 * written length; `windowMs` only words the handoff. PURE.
 * @param closing what the step judges
 * @param closing.watch the windowed watch being judged
 * @param closing.windowMs the window's written length, in milliseconds
 * @param closing.now the clock, in epoch milliseconds
 * @param closing.why what the board could not read or see
 */
function closedOrKept(closing: ClosingStep): Step {
  const { watch, windowMs, now, why } = closing;
  return now >= windowEnd(watch) ? { handoff: `the window of ${windowWords(windowMs)} closed and the board ${why}` } : { watch };
}

/**
 * What a windowed spec watches, as the evidence and the handoff say it. PURE.
 * @param spec the windowed spec
 */
export function describeSpec(spec: WindowedSpec): string {
  switch (spec.kind) {
    case "run-log": { return `a ${spec.event} event in the run log${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    }
    case "merge-queue": { return `a removal from ${spec.repository}'s merge queue${spec.match === undefined ? "" : ` naming "${spec.match}"`}`;
    }
    case "ci-history": { return `a failed ${spec.workflow} run of ${spec.repository}${spec.branch === undefined ? "" : ` on ${spec.branch}`}`;
    }
    case "doctor": { return `${spec.host}'s doctor ${spec.pass === "absent" ? "failing" : "passing"} ${spec.check}`;
    }
    case "release-assets": { return `${spec.count === 1 ? "the next release" : `the next ${spec.count} releases`} of ${spec.repository} carrying ${spec.asset}`;
    }
    case "stack-merge": { return `a stacked pull request of ${spec.repository} settled by a bot`;
    }
    case "ci-total": { return "a fall in the weekly CI total";
    }
    case "loop-hour": { return "a decided hour of the event loop and page reads";
    }
  }
}

/**
 * The result of one look at a windowed watch's source: a breach fails an `absent` window at once, citing the event; a window that closes clean passes it; a sighting passes a `present` one. PURE over the facts.
 * @param step what the step judges
 * @param step.spec the windowed spec
 * @param step.watch the watch of the check
 * @param step.facts what the readers read
 * @param step.now the clock, in epoch milliseconds
 */
function sightingStep(step: SightingStep): Step {
  const { spec, watch, facts, now } = step;
  const sightings = sightingsOf(spec, facts, now);
  if (sightings === null) return closedOrKept({ watch, windowMs: spec.windowMs, now, why: `could not read ${describeSpec(spec).replace(/^an? /, "")}'s source from this host` });
  const began = watch.began ?? now;
  const { fresh, baseline } = freshSightings(sightings, watch, began);
  const next: Watch = { ...watch, began, seen: baseline, reads: (watch.reads ?? 0) + 1 };
  if (spec.pass === "absent") return absentStep(spec, next, { breach: fresh[0], now, facts });
  if (fresh[0] !== undefined) return { close: { result: "passed", evidence: fitted(quoted(fresh[0])) } };
  return closedOrKept({ watch: next, windowMs: spec.windowMs, now, why: `did not see ${describeSpec(spec)}` });
}

/**
 * An `absent` window of `spec` as `watch` has it: the first `breach` fails it at once, citing the event; with none, it passes once it has closed by `now`. A doctor read of `facts` that began before the window ended has
 * not seen the whole of it, so the pass waits for the next one. PURE over the facts.
 */
function absentStep(spec: SightingSpec, watch: Watch, { breach, now, facts }: AbsentLook): Step {
  const began = watch.began ?? now;
  if (breach !== undefined) return { close: { result: "failed", evidence: fitted(`${quoted(breach)}: ${describeSpec(spec)} inside the ${windowWords(spec.windowMs)} window from ${stamp(began)}`) } };
  const seenTo = spec.kind === "doctor" ? facts.doctorReadAt ?? now : now;
  if (seenTo < windowEnd(watch)) return { watch };
  const clean = `no ${describeSpec(spec).replace(/^an? /, "")} from ${stamp(began)} to ${stamp(now)} (${windowWords(spec.windowMs)} window, read ${watch.reads} times)`;
  const said = spec.kind === "doctor" ? detailsOf(namedLines(spec, facts)) : "";
  return { close: { result: "passed", evidence: fitted(said === "" ? clean : `${clean}: ${said}`) } };
}

/** What `lines` say, those that say anything. PURE. */
const detailsOf = (lines: readonly DoctorLine[]): string => lines.map((line) => line.detail).filter((detail) => detail !== "").join("; ");

/**
 * The sightings a look at the source adds to what the window already saw: the ones not in its baseline, and none that happened before the window began, earliest first. The baseline is the sightings with no time that were there at the first look. PURE.
 * @param sightings what the source showed on this look
 * @param watch the watch of the check
 * @param began when the window began, in epoch milliseconds
 */
function freshSightings(sightings: readonly Sighting[], watch: Watch, began: number): FreshSightings {
  const baseline = new Set(watch.seen ?? sightings.filter((sighting) => sighting.at === undefined).map(({ id }) => id));
  const fresh = sightings.filter((sighting) => !baseline.has(sighting.id) && (sighting.at === undefined || sighting.at >= began)).toSorted((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { fresh, baseline: [...baseline] };
}

/**
 * What the source of a windowed spec showed, or null when it could not be read. A release-assets, stack-merge, ci-total or loop-hour spec is judged by a step of its own, not here. PURE over the facts.
 * @param spec the windowed spec
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function sightingsOf(spec: WindowedSpec, facts: ObserveFacts, now: number): readonly Sighting[] | null {
  switch (spec.kind) {
    case "run-log": { return runLogSightings(spec, facts);
    }
    case "merge-queue": { return mergeQueueSightings(spec, facts);
    }
    case "ci-history": { return facts.ciFailures?.(spec.repository, spec.workflow, spec.branch) ?? null;
    }
    case "doctor": { return doctorSightings(spec, facts, now);
    }
    case "release-assets":
    case "stack-merge":
    case "ci-total":
    case "loop-hour": { return null;
    }
  }
}

/**
 * The events of the run log of the kind the spec names, each as a sighting. PURE.
 * @param spec the `run-log` spec
 * @param spec.event the kind of event named
 * @param spec.match the text the event must hold, when the spec names one
 * @param facts what the readers read
 */
function runLogSightings({ event, match }: RunLogSpec, facts: ObserveFacts): Sighting[] {
  const runs = Object.entries(facts.queue.runLog ?? {});
  return runs.flatMap(([key, events]) => events.filter((each) => each.kind === event).map((each) => runLogSighting(key, each, match))).filter((sighting): sighting is Sighting => sighting !== null);
}

/**
 * One event of a run's log as a sighting, or null when the text the spec names is not in it. PURE.
 * @param key the run's key
 * @param each the event
 * @param match the text the event must hold, when the spec names one
 */
function runLogSighting(key: string, each: RunEvent, match: string | undefined): Sighting | null {
  const words = Object.entries(each).filter(([name, value]) => name !== "kind" && typeof value === "string").map(([, value]) => value as string).join(" ");
  return hasMatch(words, match) ? { id: `${key}@${each.at}:${each.kind}`, at: each.at, text: `${key}: ${each.kind}${words === "" ? "" : ` ${words}`}` } : null;
}

/**
 * The removals from a repository's merge queue the board recorded on its runs, each as a sighting with no time: the board records the count, so the removals there when the window began are the baseline. PURE.
 * @param spec the `merge-queue` spec
 * @param spec.repository the repository whose queue is watched
 * @param spec.match the text the removal must hold, when the spec names one
 * @param facts what the readers read
 */
function mergeQueueSightings({ repository, match }: MergeQueueSpec, facts: ObserveFacts): Sighting[] {
  return facts.queue.entries.flatMap((entry) => Object.entries(entry.queueHeads ?? {}).flatMap(([url, head]) => {
    if (PULL_URL.exec(url)?.[1] !== repository) return [];
    const jobs = (head.jobs ?? []).join(", ");
    if (!hasMatch(`${jobs} ${head.note ?? ""}`, match)) return [];
    return Array.from({ length: head.removals }, (_, index) => ({ id: `${url}@${head.head}#${index + 1}`, text: `${pullLabel(url)} removed from the merge queue${jobs === "" ? "" : ` (failed: ${jobs})`}` }));
  }));
}

/**
 * The lines of the host's doctor in `facts` that carry the check the spec names; none when it cannot be read. PURE over the facts.
 * @param spec the `doctor` spec
 * @param spec.host the host whose doctor is read
 * @param spec.check the name the doctor's check must contain
 * @param facts what the readers read
 */
const namedLines = ({ host, check }: DoctorSpec, facts: ObserveFacts): DoctorLine[] =>
  facts.doctor?.(host)?.filter((line) => line.name.toLowerCase().includes(check.toLowerCase())) ?? [];

/**
 * The lines of a host's doctor the spec asks for: the named check failing for `absent`, passing for `present`. Null when the host's doctor cannot be read, or shows no such check, so a clean window is never read from nothing. PURE.
 * @param spec the `doctor` spec
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
function doctorSightings(spec: DoctorSpec, facts: ObserveFacts, now: number): Sighting[] | null {
  const { host, pass } = spec;
  const named = namedLines(spec, facts);
  if (named.length === 0) return null;
  return named.filter((line) => (pass === "present" ? line.ok : !line.ok)).map((line) => ({ id: `${host}:${line.name}`, at: line.at ?? now, text: `${host} doctor: ${line.name} ${line.ok ? "ok" : "not ok"}${line.detail === "" ? "" : ` (${line.detail})`}` }));
}

/**
 * Whether any open board check watches a source that is read from outside the queue, so the sweep reads it only then: the code host's workflow runs, a host's doctor, a repository's releases. PURE.
 * @param file the board's checks
 */
export const watchedSources = (file: ChecksFile): ReadonlySet<WindowedSpec["kind"]> =>
  new Set(Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    return watch !== null && isWindowed(watch.spec) ? [watch.spec.kind] : [];
  }));

/**
 * What any spec watches for, as a ticket's Run detail says it. PURE.
 * @param spec the event, merge or wait the check watches for
 */
export function describeObserve(spec: ObserveSpec): string {
  switch (spec.kind) {
    case "sweep-ticket": { return `a ticket filed by the dependency sweep${spec.scope === undefined ? "" : ` for ${spec.scope}`}`;
    }
    case "review": { return `a review on ${spec.url}`;
    }
    case "queue-merge": { return `a pull request merged in ${spec.repository} with no person`;
    }
    case "wake": { return `the board waking a run on its declared wait${spec.wait === undefined ? "" : ` (${spec.wait})`}`;
    }
    case "ci-total": { return describeSpec(spec);
    }
    default: { return `${spec.pass === "absent" ? "no " : ""}${describeSpec(spec).replace(/^an? /, "")} within ${windowWords(spec.windowMs)}`;
    }
  }
}
