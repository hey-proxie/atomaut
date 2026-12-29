// @ts-check
/** Judges a look at a window over sightings: the first breach fails an `absent` one, a sighting passes a `present` one. */
import { fitted } from "../event-checks.ts";
import { windowEnd } from "../watch-model.ts";
import type { DoctorLine, Sighting, Step, Watch } from "../watch-model.types.ts";
import { closedOrKept, stamp } from "./closing.ts";
import type { AbsentLook, FreshSightings, SightingStep } from "./sighting-step.types.ts";
import { namedLines, sightingsOf } from "./sightings.ts";
import type { SightingSpec } from "./sightings.types.ts";
import { describeSpec, windowWords } from "./spec-words.ts";

/**
 * A sighting as the evidence quotes it: its text, and when it happened when the source says. PURE.
 * @param sighting the sighting to quote
 */
const quoted = (sighting: Sighting): string => `${sighting.text}${sighting.at === undefined ? "" : ` at ${stamp(sighting.at)}`}`;

/**
 * The result of one look at a windowed watch's source: a breach fails an `absent` window at once, citing the event; a window that closes clean passes it; a sighting passes a `present` one. PURE over the facts.
 * @param step what the step judges
 * @param step.spec the windowed spec
 * @param step.watch the watch of the check
 * @param step.facts what the readers read
 * @param step.now the clock, in epoch milliseconds
 */
export function sightingStep(step: SightingStep): Step {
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
