// @ts-check
/**
 * A SOCKET THAT HAS JUST STARTED TO LISTEN KEEPS EVERY `acquire` AND `suite` for a while (HEY-339), so the commands that run are back on the ledger, by `hold`, before any core is given out. It then answers them in the order they say they first asked (HEY-552).
 */
import { present } from "../../../lib/present.ts";
import type { KeptAnswer, KeptRequest } from "../socket.types.ts";

/** The requests kept until the jobserver has settled, answered as {@link inAskedOrder} orders them. It keeps none when it takes no time to settle. */
export class Gate {
  readonly #settleMs: number;
  #kept: KeptRequest[] | null;
  #timer: NodeJS.Timeout | null = null;

  constructor(settleMs: number) {
    this.#settleMs = settleMs;
    this.#kept = settleMs > 0 ? [] : null;
  }

  /** Count the time to settle from now. */
  opensLater(): void {
    if (this.#kept !== null) this.#timer = setTimeout(() => this.#open(), this.#settleMs);
  }

  /** Keep `answer`, of a request first made at `askedAt`, for when the jobserver has settled; false when it already has, and `answer` is not kept. */
  keep(answer: KeptAnswer, askedAt: number = Infinity): boolean {
    this.#kept?.push({ answer, askedAt });
    return this.#kept !== null;
  }

  /** Answer nothing more that was kept. */
  drop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
  }

  #open(): void {
    const kept = this.#kept ?? [];
    this.#kept = null;
    for (const { answer } of inAskedOrder(kept)) answer();
  }
}

/** The `kept` requests, those that say when they were first made in that order among themselves, and every other where it arrived: only a suite says so, and it passes no ask of another kind. PURE. */
function inAskedOrder(kept: readonly KeptRequest[]): KeptRequest[] {
  const saying = kept.filter(isSayingWhen).toSorted((a, b) => a.askedAt - b.askedAt);
  let next = 0;
  return kept.map((each) => (isSayingWhen(each) ? present(saying[next++], "a kept request for each place of one that says when") : each));
}

const isSayingWhen = ({ askedAt }: KeptRequest): boolean => askedAt !== Infinity;
