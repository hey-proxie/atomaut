// @ts-check
/**
 * The dollars of one triage run, shared over its sessions (HEY-675).
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { Budget, SessionAsk } from "./budget.types.ts";
import type { SessionReply } from "./triage.types.ts";

/** What a run may spend: each session takes what is left divided by those still to start, and gives back what it did not spend. */
export class SharedBudget implements Budget {
  #left: number;
  #waiting: number;
  #spent = 0;

  /**
   * @param maxUsd the most the run may spend
   * @param sessions how many sessions it will start
   */
  constructor(maxUsd: number, sessions: number) {
    this.#left = maxUsd;
    this.#waiting = sessions;
  }

  /** One session asked through `ask` with its share. One that throws is counted as having spent it all. */
  async spend(ask: SessionAsk): Promise<SessionReply> {
    const share = this.#left / this.#waiting--;
    this.#left -= share;
    const reply = await attemptAsync(() => ask(share));
    const usd = reply.ok && reply.value.isCostUnknown !== true ? reply.value.usd : share;
    this.#left += share - usd;
    this.#spent += usd;
    return reply.ok ? reply.value : { text: "", usd, error: messageOf(reply.error) };
  }

  spent(): number {
    return this.#spent;
  }
}
