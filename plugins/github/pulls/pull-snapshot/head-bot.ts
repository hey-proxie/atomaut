import type { AsyncGh } from "../../index.types.ts";
import { hasHeadMergeBotAsync } from "../../merge-flow/merge-flow/merge-bot.ts";
import type { Clock, PullSnapshots } from "../pull-snapshot.types.ts";
import { setInBoundedMap } from "./bounded-map.ts";
import type { HeadBotReading } from "./head-bot.types.ts";
import { SNAPSHOT_TTL_MS } from "./lifetimes.ts";

/**
 * Whether a head holds the merge bot, read once for a head that does (it always does) and again after a sweep for one that does not (that may be a reading that failed).
 * @param gh the asynchronous executor each `gh` call goes through
 * @param now the clock, in ms
 */
export function headBotReader(gh: AsyncGh, now: Clock): PullSnapshots["headHoldsMergeBot"] {
  const heads = new Map<string, HeadBotReading>();
  return async (repository, number, head) => {
    const key = `${repository}#${number}@${head}`;
    const kept = heads.get(key);
    if (kept !== undefined && now() < kept.until) return kept.holds;
    const holdsBot = await hasHeadMergeBotAsync(repository, number, gh);
    setInBoundedMap(heads, key, { holds: holdsBot, until: holdsBot ? Infinity : now() + SNAPSHOT_TTL_MS });
    return holdsBot;
  };
}
