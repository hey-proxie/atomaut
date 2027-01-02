// @ts-check
/**
 * HEY-705: the host file's `clones` as they are now, so that a repository taken out of them stops being held without a restart.
 *
 * THE BOARD READS `clones` ONCE, WHEN IT STARTS, and `settings.clones` only ever gains a key after that (`pool-prepare/pool-org-repos.ts`). A held practice repository whose line was taken out kept its card in Needs you, and no person could clear it.
 * The file is read again beside every pass. ONLY THE HOLD CHECKS LEARN THAT A CLONE IS GONE: `settings.clones` is not changed, because live runs, overlap reads and worktrees use it. A hold keyed `owner/name` never was a clone and is left alone.
 * A DOUBTFUL READ CHANGES NOTHING: a file that is missing, is not JSON or has no `clones` object leaves the last good answer and every hold in place. An empty `clones` object is a real answer.
 */
import { readFile } from "node:fs/promises";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import type { StartReadsState } from "../pool-start/pool-start-reads.types.ts";
import { releaseRepository } from "./holds.ts";
import type { ClonesRefresh, HostClones, LiveClones } from "./live-clones.types.ts";

const pools = new WeakMap<StartReadsState, LiveClones>();

/**
 * Whether the last good read found `repository` gone from the host file's clones.
 *
 * @param context the pool
 * @param repository a clone key
 */
export const isCloneGone = (context: PoolContext, repository: string): boolean => liveClonesOf(context).gone.has(repository);

/**
 * The board's clones without those the last good read found gone.
 *
 * @param context the pool
 */
export function clonesInForce(context: PoolContext): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(context.settings.clones).filter(([repository]) => !isCloneGone(context, repository)));
}

/**
 * Read the host file's clones, and release every hold of a clone key they no longer list, whatever its kind and with the hold under it.
 *
 * @param context the pool
 */
export async function refreshLiveClones(context: PoolContext): Promise<ClonesRefresh> {
  const known = [...Object.keys(context.settings.clones), ...heldCloneKeys(context)];
  const path = context.hostFile ?? hostFilePath();
  const read = await attemptAsync(() => readCloneKeys(path));
  if (!read.ok) {
    sayUnread(context, path, read.error);
    return { newlyGone: [], released: [] };
  }
  const newlyGone = recordGone(context, known.filter((repository) => !read.value.has(repository)));
  return { newlyGone, released: releaseGone(context) };
}

/**
 * The clone keys the host file at `path` lists. REJECTS when it cannot be read or has no `clones` object.
 *
 * @param path the host file
 */
export async function readCloneKeys(path: string): Promise<ReadonlySet<string>> {
  const host: unknown = JSON.parse(await readFile(path, "utf8"));
  const clones = (host as HostClones | null)?.clones;
  if (typeof clones !== "object" || clones === null || Array.isArray(clones)) throw new Error("it has no clones object");
  return new Set(Object.keys(clones));
}

/**
 * Record what a good read found gone, and answer what the read before it did not.
 *
 * @param context the pool
 * @param gone the keys the host file no longer lists
 */
function recordGone(context: PoolContext, gone: readonly string[]): string[] {
  const { gone: before } = liveClonesOf(context);
  pools.set(context.startReads, { gone: new Set(gone) });
  return gone.filter((repository) => !before.has(repository));
}

/**
 * The pool's record of the clones, nothing gone before the first good read.
 *
 * @param context the pool
 */
function liveClonesOf(context: PoolContext): LiveClones {
  return pools.get(context.startReads) ?? { gone: new Set<string>() };
}

/**
 * The held keys that are clone keys: every one but an `owner/name`.
 *
 * @param context the pool
 */
function heldCloneKeys(context: PoolContext): string[] {
  return Object.keys(context.store.get().repoHolds ?? {}).filter((repository) => !repository.includes("/"));
}

/**
 * Release each hold whose clone is gone, saying each in one line, and answer which they were.
 *
 * @param context the pool
 */
function releaseGone(context: PoolContext): string[] {
  const released = heldCloneKeys(context).filter((repository) => isCloneGone(context, repository));
  for (const repository of released) {
    update(context, (queue) => releaseRepository(queue, repository));
    log(`${repository}: it is no longer in the host file's clones, so it is no longer held`);
  }
  return released;
}

/**
 * Say once, until a read succeeds again, that the host file was not read.
 *
 * @param context the pool, whose record keeps what was said
 * @param path the host file
 * @param error why it was not read
 */
function sayUnread(context: PoolContext, path: string, error: unknown): void {
  const line = `the host file ${path} was not read for its clones, so no repository is taken as removed: ${messageOf(error)}`;
  const held = liveClonesOf(context);
  if (held.said === line) return;
  pools.set(context.startReads, { ...held, said: line });
  log(line);
}
