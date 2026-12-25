/**
 * The repeats of a row: a thing that happened again at the same head, the same cause, or the same session's context.
 */
import type { TraceEvent } from "../store.ts";
import { wavesByHead } from "./ci-waves.ts";
import type { ShaWaves } from "./ci-waves.types.ts";
import { primaryAt } from "./exclusive-time.ts";
import { BETWEEN } from "./phase-names.ts";
import { headAt, reviewIdOf } from "./pulls.ts";
import { duration, short, stamp } from "./time-text.ts";
import { type Context, type Pull, type Repeat, type Resolved } from "./index.types.ts";

/** The phase each kind of repeat belongs to by its nature; one that happens whenever (a wake, a compaction) is in whichever phase was running. */
const OWN_PHASE = { "second review at the same head": "review", "re-queue at the same head": "queue", "CI re-run at the same head": "CI" };

const DEFERRED_MARK = "@deferred";

/** check-run names listed before "and n more" */
const WAVE_NAMES = 4;

export function repeatsOf(context: Context, runs: Resolved[]): Repeat[] {
  const found = [...context.pulls.flatMap((pull) => [...secondReviews(pull), ...requeues(pull), ...ciReruns(pull)]), ...rewakes(context), ...compactions(context)];
  return found.toSorted((a, b) => a.at - b.at).map((repeat) => ({ ...repeat, phase: (OWN_PHASE as Record<string, string>)[repeat.kind] ?? primaryAt(runs, repeat.at)?.phase ?? BETWEEN }));
}

function compactions(context: Context): Omit<Repeat, "phase">[] {
  return context.events.filter((event) => event.kind === "compaction").map((event) => ({ kind: "compaction", at: event.at, summary: `${event.session} compacted its window`, evidence: [event.id] }));
}

/**
 * A wake whose session and ledger key (without `@deferred`) were delivered before.
 * @param context the row's events and turns
 */
function rewakes(context: Context): Omit<Repeat, "phase">[] {
  const last: Map<string, TraceEvent> = new Map();
  const repeats: Omit<Repeat, "phase">[] = [];
  const withCause = context.wakes.filter((event) => event.causeKey);
  for (const wake of withCause) {
    const before = noteWake(wake, last);
    if (before) repeats.push({ kind: "re-wake with the same cause key", at: wake.at, summary: `${wake.session}: ${wake.causeKey}`,
      evidence: [`delivered ${stamp(before.at)} (${before.id})`, `delivered again ${stamp(wake.at)} (${wake.id}), ${duration(wake.at - before.at)} later`] });
  }
  return repeats;
}

/** The wake `last` holds under the same session and cause key as `wake`, which takes its place there. */
function noteWake(wake: TraceEvent, last: Map<string, TraceEvent>): TraceEvent | undefined {
  const key = `${wake.session}\t${String(wake.causeKey).split(DEFERRED_MARK)[0]}`;
  const before = last.get(key);
  last.set(key, wake);
  return before;
}

/**
 * Checks run again at a head they had already been run at: a check of a later WAVE whose name ran in an earlier one. A wave of checks no earlier wave ran (the ready mark and the
 * queue start their own) is not a re-run, and neither is a second trigger of the same wave.
 * @param pull the pull request
 */
function ciReruns(pull: Pull): Omit<Repeat, "phase">[] {
  return wavesByHead(pull).flatMap((head) => headRerunsOf(pull, head));
}

/**
 * The re-runs of one head's checks: each later wave that runs a check an earlier wave of the head ran.
 * @param pull the pull request
 * @param head the head and its waves, first first
 */
function headRerunsOf(pull: Pull, head: ShaWaves): Omit<Repeat, "phase">[] {
  const repeats: Omit<Repeat, "phase">[] = [];
  for (let index = 1; index < head.waves.length; index += 1) {
    const repeat = ciRerunAt(pull, head, index);
    if (repeat) repeats.push(repeat);
  }
  return repeats;
}

/**
 * The re-run of checks at a head, when wave `index` runs a check an earlier wave of the head ran; `null` when none does.
 * @param pull the pull request
 * @param head the head and its waves, first first
 * @param index the wave that may re-run checks, counting from the first (never 0)
 */
function ciRerunAt(pull: Pull, head: ShaWaves, index: number): Omit<Repeat, "phase"> | null {
  const wave = head.waves[index];
  const earlierWaves = head.waves.slice(0, index);
  const earlier = new Set(earlierWaves.flat().map((run) => String(run.name)));
  const again = [...new Set(wave.map((run) => String(run.name)).filter((name) => earlier.has(name)))];
  if (again.length === 0) return null;
  const before = earlierWaves.findLast((one) => one.some((run) => again.includes(String(run.name)))) ?? head.waves[index - 1];
  return { kind: "CI re-run at the same head", at: Math.min(...wave.filter((run) => again.includes(String(run.name))).map((run) => run.startedAt ?? run.at)),
    summary: `#${pull.number}: ${again.length} ${again.length === 1 ? "check" : "checks"} run again at head ${short(head.sha)} (wave ${index + 1}: ${again.slice(0, WAVE_NAMES).join(", ")}${again.length > WAVE_NAMES ? `, and ${again.length - WAVE_NAMES} more` : ""})`,
    evidence: [`before: ${waveText(before, again)}`, `again: ${waveText(wave, again)}`] };
}

/**
 * `only`: the names to list, else all
 * @param wave the check-runs of one wave
 * @param only the names to list
 */
function waveText(wave: TraceEvent[], only?: string[]) {
  const runs = wave.filter((run) => !only || only.includes(String(run.name)));
  const names = [...new Set(runs.map((run) => String(run.name)))];
  const listed = names.length <= WAVE_NAMES ? names.join(", ") : `${names.slice(0, WAVE_NAMES).join(", ")}, and ${names.length - WAVE_NAMES} more`;
  return `${runs.length} check-runs from ${stamp(Math.min(...runs.map((run) => run.startedAt ?? run.at)))} (${listed})`;
}

function requeues(pull: Pull): Omit<Repeat, "phase">[] {
  const repeats: Omit<Repeat, "phase">[] = [];
  for (const [index, add] of pull.adds.entries()) {
    const before = pull.adds.slice(0, index).find((earlier) => headAt(pull, earlier.at) === headAt(pull, add.at) && headAt(pull, add.at) !== null);
    if (before) {
      repeats.push({ kind: "re-queue at the same head", at: add.at, summary: `#${pull.number}: entered the merge queue again at head ${short((headAt(pull, add.at) as string))}`,
        evidence: [`queue entry ${before.id} at ${stamp(before.at)}`, `queue entry ${add.id} at ${stamp(add.at)}`] });
    }
  }
  return repeats;
}

function secondReviews(pull: Pull): Omit<Repeat, "phase">[] {
  const at: Map<string, TraceEvent[]> = new Map();
  const withHead = pull.reviews.filter((event) => event.headSha);
  for (const review of withHead) at.set((review.headSha as string), [...(at.get(review.headSha as string) ?? []), review]);
  return [...at].flatMap(([sha, reviews]) => reviews.slice(1).map((again) => ({
    kind: "second review at the same head", at: again.at, summary: `#${pull.number}: review ${reviewIdOf(again)} at head ${short(sha)} after review ${reviewIdOf(reviews[0])}`,
    evidence: reviews.slice(0, reviews.indexOf(again) + 1).map((r) => `review ${reviewIdOf(r)} ${r.state} by ${r.actor} at ${stamp(r.at)}`),
  })));
}
