// @ts-check
/**
 * module: one send's turn at the speaker: it waits for the head of the queue, plays, and notices an interrupt for as long as it holds the place (HEY-70)
 */
import type { Claim } from "./claim.ts";
import type { Child } from "./seams.types.ts";
import type { Outcome, Play, TurnPorts } from "./turn.types.ts";

const TURN_POLL_MS = 100;
export const TURN_TIMEOUT_MS = 5 * 60_000;
const CUT_POLL_MS = 50;

/** Holds a place in the queue of `ports` while `play` runs, and answers whether an interrupt cut it. */
export async function inTurn(ports: TurnPorts, play: Play): Promise<Outcome> {
  return inClaim(ports.queue.claim(), ports, play);
}

/** Runs `play` only if the speaker of `ports` is free now. For a sound that would say nothing if it came late. */
export async function inTurnNow(ports: TurnPorts, play: Play): Promise<void> {
  const claim = ports.queue.claim();
  if (claim.isHead()) await inClaim(claim, ports, play);
  else claim.release();
}

async function inClaim(claim: Claim, ports: TurnPorts, play: Play): Promise<Outcome> {
  const turn = new Turn(claim);
  // eslint-disable-next-line unicorn/prefer-dispose -- the release must follow the awaited play at once, in a try and finally as here; the repository does not use explicit resource management yet, and the engines (Node 24) are not checked for it
  try {
    return await turn.take(ports, play);
  } finally {
    turn.end();
  }
}

/** One claim on the speaker, watched for an interrupt for as long as it is held. */
class Turn {
  readonly #claim: Claim;
  readonly #cut = new AbortController();
  readonly #watch: NodeJS.Timeout;

  constructor(claim: Claim) {
    this.#claim = claim;
    this.#watch = setInterval(() => this.#noticeCut(), CUT_POLL_MS);
  }

  /** Waits in `ports`' queue for the head, then runs `play`. A failure of a send that was cut is the cut. */
  async take(ports: TurnPorts, play: Play): Promise<Outcome> {
    try {
      return await this.#playInTurn(ports, play);
    } catch (error) {
      return this.#cutOr(error);
    }
  }

  end(): void {
    clearInterval(this.#watch);
    this.#claim.release();
  }

  async #playInTurn(ports: TurnPorts, play: Play): Promise<Outcome> {
    if (!await isTurnTaken(this.#claim, ports)) return { interrupted: true };
    await play({ signal: this.#cut.signal, hold: (child, file) => this.#hold(child, file), holdHelper: () => this.#holdHelper() });
    return { interrupted: !this.#claim.isCurrent() };
  }

  /** Records `child` and the `file` it plays. An interrupt between its start and this record did not see it, so the ticket is read again after. */
  #hold(child: Child, file?: string): void {
    if (child.pid === undefined) return;
    this.#claim.playing(child.pid, file);
    this.#noticeCut();
  }

  /** Records that the voice helper plays for this send. An interrupt before this did not see it, so the ticket is read again after. */
  #holdHelper(): void {
    this.#claim.playingInHelper(process.pid);
    this.#noticeCut();
  }

  #noticeCut(): void {
    if (!this.#claim.isCurrent()) this.#cut.abort();
  }

  #cutOr(error: unknown): Outcome {
    if (this.#claim.isCurrent()) throw error;
    return { interrupted: true };
  }
}

/** Waits for `claim` to head the queue of `ports`: false when the send was cut first. THROWS when the queue does not free. */
async function isTurnTaken(claim: Claim, ports: TurnPorts): Promise<boolean> {
  const deadline = ports.now() + TURN_TIMEOUT_MS;
  while (claim.isCurrent() && !claim.isHead()) await waitBefore(deadline, ports);
  return claim.isCurrent();
}

async function waitBefore(deadline: number, ports: TurnPorts): Promise<void> {
  if (ports.now() >= deadline) throw new Error("the speech queue did not free within 5 minutes");
  await ports.sleep(TURN_POLL_MS);
}
