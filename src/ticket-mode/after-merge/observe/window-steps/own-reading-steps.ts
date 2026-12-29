// @ts-check
/** Judges the windows with a reader of their own: the releases, the stacked merges, the CI ledger and the loop hour. */
import { dayOf, weekOf } from "../../../ci-spend/ledger.ts";
import type { WeekCi } from "../../../ci-spend/ledger.types.ts";
import { loopHourVerdict, verdictEvidence } from "../../loop-hour.ts";
import { stackReading } from "../../stack-merge.ts";
import { fitted } from "../event-checks.ts";
import { comparedWeeks,HOUR_MS } from "../watch-model.ts";
import type { ObserveFacts, Release, Step, Watch, WindowedWatch } from "../watch-model.types.ts";
import { closedOrKept, stamp } from "./closing.ts";
import type { ReleaseStep } from "./own-reading-steps.types.ts";
import { hasMatch } from "./sightings.ts";
import { describeSpec, windowWords } from "./spec-words.ts";

/**
 * The releases published since the window began, oldest first. PURE.
 * @param releases the repository's releases
 * @param began when the window began, in epoch milliseconds
 */
const releasesSince = (releases: readonly Release[], began: number): Release[] => releases.filter((release) => release.at >= began).toSorted((a, b) => a.at - b.at);

/**
 * A stack-merge window (HEY-23): the first stacked pull request of the repository that a BOT settled since the window began passes it, with the repository, the number and who settled it. A stacked pull request a person settled is no pass: the
 * window stays open, and the handoff when it closes names each one with the user, so a verifier can fail the check citing it. A source the code host could not answer is no answer: the check is kept, or handed to an agent when the window closes. PURE over the facts.
 *
 * @param watch the begun watch of a `stack-merge` check
 * @param facts what the board reads
 * @param now the clock, in epoch milliseconds
 */
export function stackStep(watch: Watch, facts: ObserveFacts, now: number): Step {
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
export function ciTotalStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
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
export function loopHourStep(watch: WindowedWatch, facts: ObserveFacts, now: number): Step {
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
export function releaseStep(step: ReleaseStep): Step {
  const { spec, watch, facts, now } = step;
  const releases = facts.releases?.(spec.repository) ?? null;
  if (releases === null) return closedOrKept({ watch, windowMs: spec.windowMs, now, why: "could not be read from this host" });
  const next = releasesSince(releases, watch.began ?? now).slice(0, spec.count);
  const lacking = next.find((release) => release.assets.every((asset) => !hasMatch(asset, spec.asset)));
  if (lacking !== undefined) return { close: { result: "failed", evidence: fitted(`release ${lacking.tag} of ${spec.repository} (${stamp(lacking.at)}) has no ${spec.asset} asset`) } };
  if (next.length >= spec.count) return { close: { result: "passed", evidence: fitted(`${describeSpec(spec)}: ${next.map((release) => release.tag).join(", ")}`) } };
  return closedOrKept({ watch: { ...watch, reads: (watch.reads ?? 0) + 1 }, windowMs: spec.windowMs, now, why: `saw ${next.length} of ${spec.count} releases in ${windowWords(spec.windowMs)}` });
}
