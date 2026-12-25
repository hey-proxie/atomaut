// @ts-check
import { readFileSync } from "node:fs";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { plannedBlockers } from "../plan-claims/plan-blockers.ts";

/**
 * The tickets the plan files `files` of ticket `key` name as its blockers. A planner cannot write to the tracker, so it names a step's dependency in the plan itself. Read at once, so a plan that names none awaits nothing and the slot it frees is filled in the same pass.
 * @param files the paths of the plan files of the ticket
 * @param key the ticket the plans are for
 */
export const blockersOfPlan = (files: readonly string[], key: string): string[] => plannedBlockers(files.map((file) => readFileSync(file, "utf8")), key);

/**
 * Record `blockers`, the tickets a plan names, as blockers of ticket `key` in the tracker, and return the keys it recorded. Recorded when the plan is attached, so the queue holds the ticket behind them from the start rather than a worker finding the wait mid-run. A tracker that refuses the lot is asked for each key alone, so one key it does not know does not
 * lose the others; one that takes none records none. Every refusal is logged and the plan stands without that relation; only the log says the queue will not order the two.
 * @param ctx the pool's context, with the tracker it writes to
 * @param key the ticket the plan is attached to
 * @param blockers the tickets the plan names as blocking it
 */
export async function writePlanBlockers(ctx: PoolContext, key: string, blockers: readonly string[]): Promise<readonly string[]> {
  const { source } = ctx;
  if (source.addBlockers === undefined) {
    log(`${blockers.join(", ")} could not be recorded as blocking ${key}: this tracker takes no blockers, so the queue does not order them`);
    return [];
  }
  return recordEachBlocker({ add: source.addBlockers.bind(source), key, blockers });
}

async function recordEachBlocker({ add, key, blockers }: { add: (key: string, blockerKeys: readonly string[]) => Promise<void>; key: string; blockers: readonly string[] }): Promise<readonly string[]> {
  const attempt = (keys: readonly string[]) => tryRecordBlockers({ add, key, keys });
  if (await attempt(blockers)) return blockers;
  if (blockers.length === 1) return [];
  const each = [];
  for (const blocker of blockers) if (await attempt([blocker])) each.push(blocker);
  return each;
}

async function tryRecordBlockers({ add, key, keys }: { add: (key: string, blockerKeys: readonly string[]) => Promise<void>; key: string; keys: readonly string[] }): Promise<boolean> {
  try {
    await add(key, keys);
    return true;
  } catch (err) {
    log(`${keys.join(", ")} could not be recorded as blocking ${key}: ${messageOf(err)}`);
    return false;
  }
}
