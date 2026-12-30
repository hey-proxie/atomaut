// @ts-check
/** A command of `budget run` that its review's memory cap holds, having no scope of its own (HEY-610). */
import type { CommandDependencies } from "../jobserver/index.types.ts";
import { LOST_OUTPUT_EXIT } from "../jobserver/leased-command/output-loss.ts";
import { LOCAL_LEASE } from "../jobserver/share/budget-share.ts";
import type { EndedCommand, HeldInReview, MemoryKills, ReviewCommand, ReviewReading } from "./review-cap.types.ts";
import { capBytesOf, memoryKillsOf, reviewStopWords, wasKilledIn } from "./review-stop.ts";

/**
 * The command `held` describes, as its review's cap holds it, with the review's kills counted from now, through `dependencies`; null when no review's cap holds it.
 *
 * @param dependencies reads the files of this process's cgroup
 * @param held whether the command is a review's, and its scope
 */
export function cappedCommandOf(dependencies: CommandDependencies, held: HeldInReview): ReviewCommand | null {
  if (reviewCapOf(dependencies, held) === null) return null;
  const kills = (): MemoryKills | null => memoryKillsOf(dependencies.ownCgroupFile?.("memory.events") ?? null);
  const before = kills();
  return { stopWords: (name, share, ended) => stopWords({ name, share, ended }, { before, after: kills(), capBytes: reviewCapOf(dependencies, held) }) };
}

/**
 * The cap of the review, read through `dependencies`, that holds the command `held` describes, or null when none does: one of another run, one with a scope of its own, or one in a review that is not capped.
 *
 * @param dependencies reads the files of this process's cgroup
 * @param held whether the command is a review's, and its scope
 */
export function reviewCapOf(dependencies: CommandDependencies, held: HeldInReview): number | null {
  if (held.isReview !== true || held.scope !== null) return null;
  return capBytesOf(dependencies.ownCgroupFile?.("memory.max") ?? null);
}

/** The line that says the `ended` command `name`, under `share`, was stopped for memory in its review, whose kills `before` and `after` it and `capBytes` were read, or null for any other end: it ended well, its output was lost, or nothing in the review was killed. */
function stopWords({ name, share, ended }: EndedCommand, { before, after, capBytes }: ReviewReading): string | null {
  if (ended === 0 || ended === LOST_OUTPUT_EXIT || capBytes === null) return null;
  const end = { before, after, capBytes, leaseBytes: share.lease === LOCAL_LEASE ? null : share.memoryBytes };
  return wasKilledIn(end) ? reviewStopWords(name, end) : null;
}

/** The line for the command `name` of a review that ended killed while nothing in the review was killed for memory. PURE. */
export const uncappedInReviewWords = (name: string): string => `budget: ${name} was killed (exit code 137), and why is not known: the review's memory cap stopped nothing while it ran`;
