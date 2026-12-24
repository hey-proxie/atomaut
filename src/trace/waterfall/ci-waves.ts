/**
 * The check-runs of a pull request grouped into the waves each head ran them in.
 */
import type { TraceEvent } from "../store.ts";
import { MS_PER_SECOND } from "./time-text.ts";
import { type Pull } from "./waterfall-types.ts";

/** A check-run starting within a minute of the last one finishing is a job that needed it, not a retrigger. */
const WAVE_GAP_MS = 60 * MS_PER_SECOND;

/**
 * The heads a pull request's CI ran at, first run first.
 * @param pull the pull request
 */
export const headsRun = (pull: Pull): string[] => [...new Set(pull.ci.flatMap((run) => (run.headSha ? [run.headSha] : [])))];

/**
 * Each head's waves, first head first.
 * @param pull the pull request
 */
export const wavesByHead = (pull: Pull): { sha: string; waves: TraceEvent[][]; }[] => headsRun(pull).map((sha) => ({ sha, waves: wavesOf(pull.ci.filter((run) => run.headSha === sha)) }));

/**
 * The check-runs of one head in WAVES: a new wave starts when a run begins more than `WAVE_GAP_MS` after every earlier run finished. Two runs of one name that overlap are two
 * triggers of one wave (measured on #3406: two triggers a few seconds apart), not a re-run; a second wave is checks started again, as the ready mark does.
 * `runs`: one head's runs, by start
 */
function wavesOf(runs: TraceEvent[]): TraceEvent[][] {
  const waves: TraceEvent[][] = [];
  let until = Number.NEGATIVE_INFINITY;
  for (const run of runs) {
    if ((run.startedAt ?? run.at) > until + WAVE_GAP_MS) waves.push([run]);
    else waves.at(-1)?.push(run);
    until = Math.max(until, run.completedAt ?? Number.POSITIVE_INFINITY);
  }
  return waves;
}

/**
 * When the wave's last check-run completed, or `null` while one is still going.
 * @param wave the check-runs of one wave
 */
export const waveEnd = (wave: TraceEvent[]): number | null => (wave.some((run) => run.completedAt === null || run.completedAt === undefined) ? null : Math.max(...wave.map((run) => (run.completedAt as number))));
