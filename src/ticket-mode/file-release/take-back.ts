/**
 * A run that is no longer idle in the wait it gave files up in takes them back (HEY-595): a path no other run holds is its own again, and one another run holds stays out of its claim until that run lets go. Settled before a
 * wake prompt is sent and at the start of each pass, before queued runs are chosen, so the run has a free path back before a queued ticket is offered it.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { hasMergedStepPull, isIdleOnNote, isReadForThisWait, isWaitingOutside } from "../board-view/file-holds/file-release.ts";
import type { FileRelease, OutPath } from "../board-view/file-holds/file-release.types.ts";
import { holderClaimOf, isLive } from "../board-view/file-holds/overlap-hold/claims.ts";
import { repositoryPath } from "../board-view/file-holds/overlap-hold/counted-paths.ts";
import { isHolding } from "../board-view/file-holds/overlap-hold/holding-runs.ts";
import { sharedPaths } from "../board-view/file-holds/overlap-hold/path-overlap.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { sayUnmarked, writeMark } from "./mark.ts";

/**
 * Settle the record of every run that has one, one after another: each sees what the earlier ones took.
 * @param context the pool
 */
export function takeBackFiles(context: PoolContext): void {
  for (const { ticket } of context.store.get().entries) {
    const entry = context.store.get().entries.find((each) => each.ticket.key === ticket.key);
    if (entry?.fileRelease !== undefined) settle(context, entry, entry.fileRelease);
  }
}

function settle(context: PoolContext, entry: Entry, record: FileRelease): void {
  if (!isLive(entry)) return drop(context, entry, record);
  if (isKeepingRelease(entry, record)) return;
  const next = takenBack(entry, record, context.store.get().entries);
  if (next === null) return drop(context, entry, record);
  if (JSON.stringify(next) === JSON.stringify(record)) return;
  update(context, (queue) => replace(queue, entry.ticket.key, (held) => ({ ...held, fileRelease: next })));
  void writeMark(context, entry).catch(sayUnmarked(entry));
}

/** Whether `entry` is still idle in the wait it gave files up in, as its `record` says. PURE. */
const isKeepingRelease = (entry: Entry, record: FileRelease): boolean =>
  record.released !== undefined && isCurrentRead(entry) && isWaitingOutside(entry) && hasMergedStepPull(entry);

const isCurrentRead = (entry: Entry): boolean => isReadForThisWait(entry) && isIdleOnNote(entry);

/** The `record` of `entry` with its paths taken back but those a run of `entries` holds, or null when nothing is left to say. PURE. */
function takenBack(entry: Entry, record: FileRelease, entries: readonly Entry[]): FileRelease | null {
  const candidates = record.released ?? record.out?.map(({ path }) => path) ?? [];
  const out = heldByOthers(entry, candidates, entries);
  const rest = withoutKeys(record, "released", "out");
  if (out.length > 0) return { ...rest, out };
  return isCurrentRead(entry) ? rest : null;
}

/** Forget the `record` of `entry`, and mark nothing through `context` when it had marked something. */
function drop(context: PoolContext, entry: Entry, record: FileRelease): void {
  update(context, (queue) => replace(queue, entry.ticket.key, (held) => withoutKeys(held, "fileRelease")));
  if (record.released !== undefined || record.out !== undefined || record.marked === true) void writeMark(context, entry).catch(sayUnmarked(entry));
}

/** The paths of `candidates` a run of `entries` other than that of `entry` holds, each with the run and its pull request: inside a folder or a repository given up, the narrower paths the other run holds. PURE. */
function heldByOthers(entry: Entry, candidates: readonly string[], entries: readonly Entry[]): OutPath[] {
  const own = new Set(entry.fileRelease?.unmerged);
  const taken = entries.filter((other) => isOtherHolder(entry, other)).flatMap((other) => takenBy(other, candidates)).filter(({ path }) => !own.has(path));
  return new Map(taken.toReversed().map((each) => [each.path, each])).values().toArray().toReversed();
}

const isOtherHolder = (entry: Entry, other: Entry): boolean =>
  other.ticket.key !== entry.ticket.key && (entry.batch === undefined || other.batch !== entry.batch) && isHolding(other);

/** Those of `candidates` the run `other` holds. PURE. */
function takenBy(other: Entry, candidates: readonly string[]): OutPath[] {
  const pull = parsePull(openPulls(other)[0]?.url ?? "")?.number;
  return sharedWith(candidates, holderClaimOf(other)).map((path) => ({ path, key: other.ticket.key, ...(pull !== undefined && { pull }) }));
}

/** The paths of `candidates` that `claim` also names, a whole repository on either side included. PURE. */
function sharedWith(candidates: readonly string[], claim: ReturnType<typeof holderClaimOf>): string[] {
  return candidates.flatMap((candidate) => {
    const [repository, path] = repositoryPath(candidate);
    if (claim.repoWide !== null) return claim.repoWide === repository ? [candidate] : [];
    if (path === "") return claim.paths.filter((held) => repositoryPath(held)[0] === repository);
    return sharedPaths([candidate], claim.paths);
  });
}
