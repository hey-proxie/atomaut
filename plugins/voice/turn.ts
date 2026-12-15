// @ts-check
/**
 * module: one send's turn at the speaker: it waits for the head of the queue, plays, and notices an interrupt for as long as it holds the place (HEY-70)
 */
import type { Claim } from "./claim.ts";
import type { SpeechQueue } from "./queue.ts";
import type { Child, Sleep } from "./seams.ts";
import type { Playback } from "./tts.ts";

const TURN_POLL_MS = 100;
export const TURN_TIMEOUT_MS = 5 * 60_000;
const CUT_POLL_MS = 50;

export type TurnPorts = Readonly<{ queue: SpeechQueue; sleep: Sleep; now: () => number }>;
export type Outcome = Readonly<{ interrupted: boolean }>;
export type Play = (playback: Playback) => Promise<void>;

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
    if (!await awaitTurn(this.#claim, ports)) return { interrupted: true };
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
async function awaitTurn(claim: Claim, ports: TurnPorts): Promise<boolean> {
  const deadline = ports.now() + TURN_TIMEOUT_MS;
  while (claim.isCurrent() && !claim.isHead()) await waitBefore(deadline, ports);
  return claim.isCurrent();
}

async function waitBefore(deadline: number, ports: TurnPorts): Promise<void> {
  if (ports.now() >= deadline) throw new Error("the speech queue did not free within 5 minutes");
  await ports.sleep(TURN_POLL_MS);
}
