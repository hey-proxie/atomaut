/** A breaking release with live runs: whether it waits, and the drain record it waits under. */

import type { BreakingFacts, DrainCheck, DrainFacts, DrainStart, DrainWrite, Target } from "../../update.types.ts";
import { breakingLines } from "../breaking-release.ts";
import type { UpdateDependencies } from "../index.types.ts";
import { HOUR_MS } from "../update-safety.ts";
import { recordStatus } from "./status-record.ts";

/**
 * The breaking lines between what is installed and `target`, read from the target tag's changelog; none on the main channel or when the changelog cannot be read.
 * @param dependencies what reads the changelog
 * @param facts what the move is to and from
 * @param facts.target the release being moved to
 * @param facts.installed the installed release, or null when none is known
 * @param facts.channel `release` or `main`
 */
export function breakingTo(dependencies: UpdateDependencies, { target, installed, channel }: BreakingFacts): ReturnType<typeof breakingLines> {
  if (channel === "main") return [];
  return changelogBreakingLines(dependencies, target, installed);
}

/**
 * The breaking lines read from the target's changelog. A changelog that cannot be read is treated as breaking, since it is not known not to be: with runs live the move waits, and a wait is bounded.
 * @param dependencies what reads the changelog
 * @param target the release being moved to
 * @param installed the installed release, or null when none is known
 */
function changelogBreakingLines(dependencies: UpdateDependencies, target: Target, installed: string | null): ReturnType<typeof breakingLines> {
  try {
    return breakingLines(dependencies.git(["show", `${target.ref}:CHANGELOG.md`]), installed, target.name);
  } catch (error) {
    return [{ release: target.name, summary: `Breaking: its changelog could not be read (${String((error as Error).message).split("\n", 1)[0]})` }];
  }
}

/**
 * Whether a breaking release waits on live runs: it is breaking, `--force` is not given, and the instance has a live run (a queue that cannot be read has none to wait for).
 * A run that started before a breaking release may not be resumable on it, so the release waits for the live runs.
 * @param facts what the move is judged by
 * @param facts.breaking whether the move is breaking
 * @param facts.force whether `--force` is given
 * @param facts.live the live runs, or null when the queue cannot be read
 */
export function shouldDrain({ breaking, force, live }: DrainCheck): boolean {
  return breaking && !force && (live ?? 0) > 0;
}

/**
 * Write the drain record, keeping the start of an earlier one: a release that supersedes the one being waited for does not give the live runs a fresh wait.
 * The instance starts no run while the record exists, and stops and re-queues the live runs once `tickets.updateMaxDeferHours` has passed.
 * @param dependencies what writes the record and the status file
 * @param facts what the drain is for
 * @param facts.target the release being waited for
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the installed version, or null when none is known
 * @param facts.channel `release` or `main`
 * @param facts.live the live runs
 * @param facts.lines the breaking changelog lines, as `release: summary`
 * @returns false, since nothing moved
 */
export function didDrain(dependencies: UpdateDependencies, { target, latest, installed, channel, live, lines }: DrainFacts): false {
  const { since, startedAt } = drainStart(dependencies);
  writeDrainRecord(dependencies, { target, since, startedAt });
  dependencies.out.log(`atomaut update: ${target.name} is breaking (${lines.join("; ")}). ${live} ${live === 1 ? "run is" : "runs are"} live, so it is built and waits: no new run starts, the live runs finish, and any still live `
    + `${dependencies.maxDeferHours} ${dependencies.maxDeferHours === 1 ? "hour" : "hours"} after ${new Date(startedAt).toISOString()} are stopped and re-queued. \`atomaut update --force\` applies it now.`);
  recordStatus(dependencies, channel, { latest, installed: installed ?? target.name });
  return false;
}

/**
 * The drain record read now, and the moment the drain began: the earlier record's start, or now when there is none.
 * @param dependencies what reads the record and the clock
 */
function drainStart(dependencies: UpdateDependencies): DrainStart {
  const earlier = dependencies.drain.read();
  const since = earlier.kind === "draining" ? earlier.record : null;
  return { since, startedAt: since === null ? dependencies.now() : Date.parse(since.since) };
}

function writeDrainRecord(dependencies: UpdateDependencies, { target, since, startedAt }: DrainWrite): void {
  dependencies.drain.write({
    target: target.name, since: new Date(startedAt).toISOString(), deadline: new Date(startedAt + dependencies.maxDeferHours * HOUR_MS).toISOString(),
    stopped: since?.stopped ?? [], ...(since?.forcedAt !== undefined && { forcedAt: since.forcedAt }),
  });
}
