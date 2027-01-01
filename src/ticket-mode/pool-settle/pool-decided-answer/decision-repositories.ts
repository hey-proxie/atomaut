// @ts-check
/**
 * Which of the host's repositories keep decisions, read ahead of time: settling an outcome cannot wait on `git`, and a host with none parks a question at once, as it always has.
 */
import { GUIDANCE_FOLDER, guidanceSourceOf } from "../../guidance/git-source.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import type { ReadRepositories } from "./decision-repositories.types.ts";

/** How long a reading stands. */
const READ_AGAIN_MS = 60_000;

/** One reading for each board, by its store. */
const readings = new WeakMap<PoolContext["store"], ReadRepositories>();

/**
 * Reads again which repositories keep decisions, when a run is under way and the last reading is old; null when there is nothing to read, so a pass waits on nothing.
 * @param context the pool
 */
export function readDecisionRepositories(context: PoolContext): Promise<void> | null {
  const { store, now } = context;
  const at = now();
  if (at - (readings.get(store)?.at ?? -Infinity) < READ_AGAIN_MS || store.get().entries.every((entry) => entry.phase !== "running")) return null;
  return readAll(context, at);
}

async function readAll({ store, settings }: PoolContext, at: number): Promise<void> {
  const clones = Object.entries(settings.clones);
  const found = await Promise.all(clones.map(async ([repository, clone]) => ((await isKeeping(clone)) ? [repository] : [])));
  readings.set(store, { at, repositories: new Set(found.flat()) });
}

async function isKeeping(clone: string): Promise<boolean> {
  const source = await guidanceSourceOf(clone, log);
  return source?.files.some(({ path }) => path.startsWith(`${GUIDANCE_FOLDER}/decisions/`)) === true;
}

/**
 * Whether the repository kept decisions when last read.
 * @param context the pool
 * @param context.store the board's store, which the reading is kept by
 * @param repository its name in the host file's `clones`
 */
export const hasDecisions = ({ store }: PoolContext, repository: string): boolean => readings.get(store)?.repositories.has(repository) === true;
