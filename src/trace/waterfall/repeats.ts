/**
 * The repeats of a row: a thing that happened again at the same head, the same cause, or the same session's context.
 */
import type { TraceEvent } from "../store.ts";
import { wavesByHead } from "./ci-waves.ts";
import { primaryAt } from "./exclusive-time.ts";
import { BETWEEN } from "./phase-names.ts";
import { headAt, reviewIdOf } from "./pulls.ts";
import { duration, short, stamp } from "./time-text.ts";
import { type Context, type Pull, type Repeat, type Resolved } from "./waterfall-types.ts";

/** The phase each kind of repeat belongs to by its nature; one that happens whenever (a wake, a compaction) is in whichever phase was running. */
const OWN_PHASE = { "second review at the same head": "review", "re-queue at the same head": "queue", "CI re-run at the same head": "CI" };

const DEFERRED_MARK = "@deferred";

/** check-run names listed before "and n more" */
const WAVE_NAMES = 4;

export function repeatsOf(ctx: Context, runs: Resolved[]): Repeat[] {
  const found = [...ctx.pulls.flatMap((pull) => [...secondReviews(pull), ...requeues(pull), ...ciReruns(pull)]), ...rewakes(ctx), ...compactions(ctx)];
  return found.sort((a, b) => a.at - b.at).map((repeat) => ({ ...repeat, phase: (OWN_PHASE as Record<string, string>)[repeat.kind] ?? primaryAt(runs, repeat.at)?.phase ?? BETWEEN }));
}

function compactions(ctx: Context): Omit<Repeat, "phase">[] {
  return ctx.events.filter((event) => event.kind === "compaction").map((event) => ({ kind: "compaction", at: event.at, summary: `${event.session} compacted its window`, evidence: [event.id] }));
}

/**
 * A wake whose session and ledger key (without `@deferred`) were delivered before.
 * @param ctx the row's events and turns
 */
function rewakes(ctx: Context): Omit<Repeat, "phase">[] {
  const last: Map<string, TraceEvent> = new Map();
  const repeats: Omit<Repeat, "phase">[] = [];
  for (const wake of ctx.wakes.filter((e) => e.causeKey)) {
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
  return wavesByHead(pull).flatMap(({ sha, waves }) => waves.slice(1).flatMap((wave, index) => {
    const earlier = new Set(waves.slice(0, index + 1).flat().map((run) => String(run.name)));
    const again = [...new Set(wave.map((run) => String(run.name)).filter((name) => earlier.has(name)))];
    if (again.length === 0) return [];
    const before = waves.slice(0, index + 1).findLast((one) => one.some((run) => again.includes(String(run.name)))) ?? waves[index];
    return [{ kind: "CI re-run at the same head", at: Math.min(...wave.filter((run) => again.includes(String(run.name))).map((run) => run.startedAt ?? run.at)),
      summary: `#${pull.number}: ${again.length} ${again.length === 1 ? "check" : "checks"} run again at head ${short(sha)} (wave ${index + 2}: ${again.slice(0, WAVE_NAMES).join(", ")}${again.length > WAVE_NAMES ? `, and ${again.length - WAVE_NAMES} more` : ""})`,
      evidence: [`before: ${waveText(before, again)}`, `again: ${waveText(wave, again)}`] }];
  }));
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
  return pull.adds.flatMap((add, index) => {
    const before = pull.adds.slice(0, index).find((earlier) => headAt(pull, earlier.at) === headAt(pull, add.at) && headAt(pull, add.at) !== null);
    if (!before) return [];
    return [{ kind: "re-queue at the same head", at: add.at, summary: `#${pull.number}: entered the merge queue again at head ${short((headAt(pull, add.at) as string))}`,
      evidence: [`queue entry ${before.id} at ${stamp(before.at)}`, `queue entry ${add.id} at ${stamp(add.at)}`] }];
  });
}

function secondReviews(pull: Pull): Omit<Repeat, "phase">[] {
  const at: Map<string, TraceEvent[]> = new Map();
  for (const review of pull.reviews.filter((e) => e.headSha)) at.set((review.headSha as string), [...(at.get(review.headSha as string) ?? []), review]);
  return [...at].flatMap(([sha, reviews]) => reviews.slice(1).map((again) => ({
    kind: "second review at the same head", at: again.at, summary: `#${pull.number}: review ${reviewIdOf(again)} at head ${short(sha)} after review ${reviewIdOf(reviews[0])}`,
    evidence: reviews.slice(0, reviews.indexOf(again) + 1).map((r) => `review ${reviewIdOf(r)} ${r.state} by ${r.actor} at ${stamp(r.at)}`),
  })));
}
