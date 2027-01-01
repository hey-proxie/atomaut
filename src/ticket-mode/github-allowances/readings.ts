/**
 * Which reading of an allowance stands, which figures it gives, and what is said of it. PURE.
 * @module
 */
import type { AllowanceReading } from "../../plugins/contracts/allowances.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { Known, ReadKnown } from "./github-allowances.types.ts";

/** Below this share of its limit an allowance is low. Exactly this share is not. */
const LOW_SHARE = 0.2;
const POOL_NAMES = { graphql: "GraphQL", rest: "REST" } as const;
const ACT = "look at atomaut_github_points_last_hour for who spends it (atomaut monitoring figures)";

/** The name the allowance `pool` of `app` is kept by. */
export const keyOf = ({ app, pool }: Pick<AllowanceReading, "app" | "pool">): string => `${app} ${pool}`;

/**
 * Which reading stands at `now` once `read` arrives after `known`. One App can show two counters at once, so until its reset the reading with the least left stands; one that could not be read leaves a standing reading as it is.
 * @param known what stood before
 * @param read what was read now
 * @param now the time in ms
 */
export function standing(known: Known | undefined, read: AllowanceReading, now: number): Known {
  const kept = known !== undefined && known.left !== null && now < known.resetsAt ? known : null;
  if (read.left === null) return kept ?? { ...read, since: known?.left === null ? known.since : now };
  return kept !== null && kept.left <= read.left ? kept : { ...read, since: now };
}

const percentOf = ({ left, limit }: Pick<ReadKnown, "left" | "limit">): number => Math.floor((left / limit) * 100);
const isLow = (known: Known): boolean => known.left !== null && known.left < known.limit * LOW_SHARE;

/** The figures of the allowances of `known` that were read on `host`; one not read is not sent, so its line stops rather than showing 0. */
export function figuresOf(host: string, known: readonly Known[]): Sample[] {
  return known.flatMap((each) => {
    if (each.left === null) return [];
    const labels = { host, app: each.app, pool: each.pool };
    const figures = { left: each.left, limit: each.limit, left_percent: percentOf(each), resets_at_seconds: Math.round(each.resetsAt / 1000) };
    return Object.entries(figures).map(([name, value]) => ({ labels: { __name__: `atomaut_github_allowance_${name}`, ...labels }, value }));
  });
}

/** The signals of the allowances of `known` that are low or could not be read, each with the line `check_in` says. */
export function signalsOf(known: readonly Known[]): BoardSignal[] {
  return known.flatMap((each): BoardSignal[] => {
    const name = `${each.app} ${POOL_NAMES[each.pool]}`;
    const signal = { key: null, target: name, since: each.since, act: ACT };
    if (each.left === null) return [{ ...signal, kind: "github-allowance-unread", reason: `GitHub allowance not read: ${name}` }];
    if (!isLow(each)) return [];
    const slower = each.pool === "graphql" ? ", so the board reads its lists every 15 minutes" : "";
    return [{ ...signal, kind: "github-allowance-low", reason: `GitHub allowance low: ${name}, ${percentOf(each)}% left (${each.left} of ${each.limit}), resets ${new Date(each.resetsAt).toISOString().slice(11, 16)}Z${slower}` }];
  });
}
