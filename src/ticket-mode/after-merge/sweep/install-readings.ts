// @ts-check
/**
 * What one sweep reads before it judges a check: whether its change is in a release installed on this host, and the events the postponed checks wait for (HEY-469).
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { toolPinOf } from "../../pool-prepare/pool-pin.ts";
import { readsOf } from "../../repeated-reads/board-reads.ts";
import type { CheckRecord, ChecksFile } from "../checks.ts";
import { handOverdueToAgent } from "../dispatch.ts";
import { heldBySweep, isInstalled, mergesIn, otherRepositoryOf, ownRepositoryOf } from "../due/installed.ts";
import type { InstalledReads, Merge } from "../due/installed.types.ts";
import { releaseReading } from "../due/release-reading.ts";
import type { Released } from "../due/release-reading.types.ts";
import { awaitedReleases, mergeAmong } from "../due/wait-event.ts";
import type { EventFacts } from "../due/wait-event.types.ts";
import { isWindowed } from "../observe/watch-model.ts";
import type { Installed, ReleaseWaits, SweepReadings } from "../sweep.types.ts";
import { routeParked } from "../verify/capability.ts";
import type { CheckRunner } from "../verify/capability.types.ts";
import { checkRunnersOf } from "../verify/journal-runners.ts";
import { memoryOf } from "./memory.ts";

/**
 * What one sweep reads before it judges a check: whether a check's change is in a release installed on this host, from the run log, the tool folder this instance runs from, the running version's history and the releases of the other repositories the open checks of `file` wait on;
 * and the events the postponed checks wait for (HEY-469), from the merges of every run log and the same releases and history.
 * An `agent` check with a `dueAt` reads as installed: one is set only after its change did, so a read that fails later never sends it back to wait.
 *
 * @param context the pool's context, whose run log, tool folder and code host are read
 * @param file the checks file, whose open checks the sweep asks about
 */
export async function sweepReadings(context: PoolContext, file: ChecksFile): Promise<SweepReadings> {
  const sources = { toolRoot: toolPinOf(context).toolRoot, merges: (key: string) => mergesIn(context.store.get().runLog?.[key]) };
  const keys = Object.values(file.checks).flatMap(({ state, key }) => (state === "open" ? [key] : []));
  const waiting = Object.values(asThisSweepLeaves(file, context.now(), checkRunnersOf(context)).checks).filter(isAwaitingInstall);
  const mergeOf = recordedMergeOf(context);
  const awaited = awaitedReleases(file, mergeOf, context.now());
  const released = await releasedBySweep(context, sources, { waiting, awaited });
  const held = await heldBySweep(sources, keys, awaited);
  const reads: InstalledReads = { ...sources, now: context.now, held, released };
  const isChangeInstalled: Installed = (check) => (check.runner === "agent" && check.dueAt !== undefined) || isInstalled(reads, check.key);
  return { isChangeInstalled, events: eventFacts(reads, mergeOf) };
}

/** The repository the tool in `toolRoot` was installed from, or null when there is no tool folder or it names none. */
const toolRepositoryOf = (toolRoot: string | undefined): string | null => (toolRoot === undefined ? null : ownRepositoryOf(toolRoot));

/** The merge of the pull request at an address, as any run log of `context` records it. */
function recordedMergeOf(context: PoolContext): EventFacts["mergeOf"] {
  const recorded = Object.values(context.store.get().runLog ?? {}).flatMap(mergesIn);
  return (url) => mergeAmong(recorded, url);
}

/** The events a sweep knows, with each merge as `mergeOf` finds it: one into the repository of `toolRoot` is released once the running version holds its commit (`held`), any other once a release does (`released`), and never by the hour. */
function eventFacts({ toolRoot, held, released }: InstalledReads, mergeOf: EventFacts["mergeOf"]): EventFacts {
  const own = toolRepositoryOf(toolRoot);
  const isReleased = (merge: Merge): boolean => otherRepositoryOf(merge, own) === null ? merge.commit !== undefined && held.has(merge.commit) : released?.(merge) === true;
  return { mergeOf, isReleased };
}

/** The checks of `file` as the sweep will leave them at `now` before it gives any to a run: routed to one of `runners`, or handed to an agent. One of those waits for its release in this sweep. PURE. */
const asThisSweepLeaves = (file: ChecksFile, now: number, runners: readonly CheckRunner[]): ChecksFile => handOverdueToAgent(routeParked(file, runners), now);

/** Whether a check waits for its change to be installed: its `state` is open, and it is an `agent` check (`runner`) no run holds (`verifier`) or has scheduled (`dueAt`) and no capability parks (`needs`), or a windowed `board` watch (`observe`) that has not begun. An event the board watches for waits for no install. PURE. */
function isAwaitingInstall({ state, runner, dueAt, verifier, needs, observe }: CheckRecord): boolean {
  if (state !== "open") return false;
  if (runner === "board") return observe !== undefined && isWindowed(observe.spec) && observe.began === undefined;
  const isParked = needs !== undefined && needs.routedTo === undefined;
  return runner === "agent" && dueAt === undefined && (verifier?.run ?? null) === null && !isParked;
}

/** What the releases of the other repositories say of the merges of the `waiting` checks and of the `awaited` merges, read through the code host of `context`; `toolRoot` names the tool's own repository, and `merges` the merges of a ticket. */
function releasedBySweep(context: PoolContext, { toolRoot, merges }: Pick<InstalledReads, "toolRoot" | "merges">, { waiting, awaited }: ReleaseWaits): Promise<Released> {
  const { codeHost, now } = context;
  const own = toolRepositoryOf(toolRoot);
  return releaseReading({ codeHost, memory: memoryOf(context).releases, now, reads: readsOf(context), own }, waiting.flatMap(({ key }) => merges(key)), awaited);
}
