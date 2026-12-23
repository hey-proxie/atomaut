// @ts-check
/**
 * Keeps the board told of a share for as long as its holder has it (HEY-339, ADR 0030): a board that restarts forgets its leases, and one that was away when the share was taken never had it. Whenever there is no
 * open connection, the holder connects again and sends `hold` with what it really has.
 *
 * IT NEVER AFFECTS THE COMMAND: a board that is away, refuses (one of an earlier release does not know `hold`) or does not answer is tried again, silently. Its timer does not keep the process alive.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync } from "../../lib/attempt.ts";
import type { Share, ShareSeams } from "./budget-share.ts";
import type { JobserverClient } from "./client.ts";
import type { HoldAsk } from "./desk.ts";

/** How long a share with no connection is left before the board is tried again. */
export const HOLD_RETRY_MS = 2_000;

/** What says what a share holds, and the connection that holds it now, if any. */
type Holding = Readonly<{ held: HoldAsk; client: JobserverClient | null }>;

/** `share`, held on the board through `seams` as `holding` says until it is closed, which closes whatever connection is open. */
export function keptHeld(seams: ShareSeams, share: Share, holding: Holding): Share {
  const keeper = new Keeper(seams, holding);
  void keeper.keep();
  return { ...share, close: () => keeper.close() };
}

/** The keeper of one share: the connection that holds it now, and whether the share is given back. */
class Keeper {
  readonly #seams: ShareSeams;
  readonly #held: HoldAsk;
  #client: JobserverClient | null;
  #isClosed = false;

  constructor(seams: ShareSeams, { held, client }: Holding) {
    this.#seams = seams;
    this.#held = held;
    this.#client = client;
  }

  /** Give the share back: close the open connection, and make no other. */
  close(): void {
    this.#isClosed = true;
    this.#client?.close();
  }

  /** Whenever there is no open connection, connect again and say what is held, until the share is closed. */
  async keep(): Promise<void> {
    while (!this.#isClosed) await this.#holdOnce();
  }

  /** Wait out the open connection, if any, and then make one try at another. */
  async #holdOnce(): Promise<void> {
    await this.#client?.closed;
    this.#client = null;
    if (this.#isClosed) return;
    await (this.#seams.pause ?? unrefPause)(HOLD_RETRY_MS);
    if (!this.#isClosed) await attemptAsync(() => this.#connectAgain());
  }

  /** Connect and say what is held: the connection is kept when the board takes it, and closed when it does not. */
  async #connectAgain(): Promise<void> {
    const client = await this.#seams.connect();
    if (this.#isClosed) return client.close();
    this.#client = client;
    const told = await attemptAsync(() => client.hold(this.#held));
    if (!told.ok || !told.value.ok) client.close();
  }
}

const unrefPause = (ms: number): Promise<unknown> => sleep(ms, undefined, { ref: false });
