/**
 * What a run has spent, against its two caps. The first one reached stops new starts.
 */
import type { Trial } from "../results.types.ts";
import type { Spend, SpendLimits } from "./run.types.ts";

/** A trial that would start with less than this of the dollar cap left is not worth starting. */
const LEAST_USD = 0.01;

class Account implements Spend {
  readonly #limits: SpendLimits;
  #tokens = 0;
  #spent = 0;
  #held = 0;
  #running = 0;

  constructor(limits: SpendLimits) {
    this.#limits = limits;
  }

  allot(): ReturnType<Spend["allot"]> {
    const { maxUsd, tokenCap, jobs } = this.#limits;
    if (this.#tokens >= tokenCap) return { stop: `the token cap of ${tokenCap} was reached (tickets.evalTokenCap)` };
    if (maxUsd === null) return { maxUsd: null };
    return this.#hold(maxUsd, (maxUsd - this.#spent - this.#held) / Math.max(1, jobs - this.#running));
  }

  settle(allotted: number | null, trial: Pick<Trial, "tokens" | "costUsd">): void {
    this.#tokens += trial.tokens ?? 0;
    this.#held -= allotted ?? 0;
    this.#running -= allotted === null ? 0 : 1;
    this.#spent += trial.costUsd ?? allotted ?? 0;
  }

  /** Holds `share` of the cap `maxUsd` for one trial, or says that too little is left. */
  #hold(maxUsd: number, share: number): ReturnType<Spend["allot"]> {
    if (share < LEAST_USD) return { stop: `the dollar cap of ${maxUsd} was reached (--max-usd)` };
    this.#held += share;
    this.#running += 1;
    return { maxUsd: share };
  }
}

/**
 * The spend of one run. A trial is allotted an even share, among the slots free as it starts, of what no other trial holds, so the trials running together cannot pass the cap; one whose cost is unknown is counted at its share.
 * @param limits the run's caps: `maxUsd`, null for no dollar cap, `tokenCap`, and the `jobs` that run at a time
 */
export const spendOf = (limits: SpendLimits): Spend => new Account(limits);
