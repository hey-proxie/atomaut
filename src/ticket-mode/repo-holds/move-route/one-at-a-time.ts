// @ts-check
/** One move of a key at a time, with the pool held from starting it: a second call beside a slow first one would file a second ticket. */

import type { Answer } from "../../board-routes/index.types.ts";
import type { MoveRouteDependencies } from "../move-route.types.ts";
import type { MoveAction } from "./one-at-a-time.types.ts";

/** The keys being moved now, for each board's queue: a second call beside a slow first one would file a second ticket. */
const moving = new WeakMap<MoveRouteDependencies["store"], Set<string>>();

/**
 * Run `act` for `key`, unless a move of it is running, which is a 409. No run of it starts meanwhile: one could be cancelled under its worker.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param act the move
 */
export async function oneAtATime(dependencies: MoveRouteDependencies, key: string, act: MoveAction): Promise<Answer> {
  const busy = busyOf(dependencies.store);
  if (busy.has(key)) return [409, { error: `${key} is being moved: wait for that call to answer` }];
  busy.add(key);
  return actWhileHeld(dependencies, key, act);
}

/**
 * The keys being moved now for the queue `store`, which is made the first time it is asked for.
 *
 * @param store the queue's store
 */
const busyOf = (store: MoveRouteDependencies["store"]): Set<string> => {
  const busy = moving.get(store) ?? new Set<string>();
  moving.set(store, busy);
  return busy;
};

/**
 * Run `act` with the pool held from starting `key`, and the key no longer busy once it has answered.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param act the move
 */
async function actWhileHeld(dependencies: MoveRouteDependencies, key: string, act: MoveAction): Promise<Answer> {
  const release = dependencies.holdStart(key);
  try {
    return await act();
  } finally {
    busyOf(dependencies.store).delete(key);
    release();
  }
}
