// @ts-check
/** The seconds of garbage collection by kind (HEY-677), added up from Node's `gc` performance entries of the thread that observes them. */
import { constants } from "node:perf_hooks";

import type { Collection, CollectionTimes } from "./board-use.types.ts";

const MS_PER_SECOND = 1000;
const KINDS: ReadonlyMap<number, string> = new Map([
  [constants.NODE_PERFORMANCE_GC_MINOR, "minor"], [constants.NODE_PERFORMANCE_GC_MAJOR, "major"],
  [constants.NODE_PERFORMANCE_GC_INCREMENTAL, "incremental"], [constants.NODE_PERFORMANCE_GC_WEAKCB, "weakcb"],
]);

/** Times with no collection yet. */
export function collectionTimes(): CollectionTimes {
  const totals = new Map<string, number>();
  const add = ({ duration, detail }: Collection): void => {
    const kind = KINDS.get(detail?.kind ?? 0) ?? "other";
    totals.set(kind, (totals.get(kind) ?? 0) + duration / MS_PER_SECOND);
  };
  return { add, seconds: () => Object.fromEntries(totals) };
}
