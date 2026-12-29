// @ts-check
/** What a board remembers for the life of its process about approval-only reds: the reasons read from job logs, and the reruns it made. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Memory, Rerun } from "./board-memory.types.ts";

const memories = new WeakMap<PoolContext, Memory>();

/**
 * The memory of the pool `ctx`, made on first use: no field of the pool's context holds it, so the pool's shape is unchanged.
 * @param context The pool context.
 */
export function memoryOf(context: PoolContext): Memory {
  const kept = memories.get(context);
  if (kept !== undefined) return kept;
  const made = { reasons: new Map<string, readonly string[]>(), unreadAt: new Map<string, number>(), reruns: new Map<string, Rerun>() };
  memories.set(context, made);
  return made;
}
