// @ts-check
/** What the source of a windowed spec showed: the run log, the merge queue, the CI history and a host's doctor, each as sightings. */
import { pullLabel } from "../../../board-view/pull-label.ts";
import type { RunEvent } from "../../../queue/run-log.ts";
import { PULL_URL } from "../watch-model.ts";
import type { DoctorLine, ObserveFacts, Sighting, WindowedSpec } from "../watch-model.types.ts";
import type { DoctorSpec, MergeQueueSpec, RunLogSpec } from "./sightings.types.ts";

/** Whether `text` holds `match`, ignoring case; any text holds no match. PURE. */
export const hasMatch = (text: string, match: string | undefined): boolean => match === undefined || text.toLowerCase().includes(match.toLowerCase());

/**
 * What the source of a windowed spec showed, or null when it could not be read. A release-assets, stack-merge, ci-total or loop-hour spec is judged by a step of its own, not here. PURE over the facts.
 * @param spec the windowed spec
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function sightingsOf(spec: WindowedSpec, facts: ObserveFacts, now: number): readonly Sighting[] | null {
  switch (spec.kind) {
    case "run-log": { return runLogSightings(spec, facts); }
    case "merge-queue": { return mergeQueueSightings(spec, facts); }
    case "ci-history": { return facts.ciFailures?.(spec.repository, spec.workflow, spec.branch) ?? null; }
    case "doctor": { return doctorSightings(spec, facts, now); }
    case "release-assets":
    case "stack-merge":
    case "ci-total":
    case "loop-hour": { return null; }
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
export const namedLines = ({ host, check }: DoctorSpec, facts: ObserveFacts): DoctorLine[] =>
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
