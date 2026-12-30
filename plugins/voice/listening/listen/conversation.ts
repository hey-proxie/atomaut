import type { Intent } from "../../../../src/messaging/providers/provider-contract.types.ts";
import type { IntentMatcher, Match } from "../../intent.types.ts";
import type { Earcon } from "../../send.ts";
import type { HeardAsleepOptions, Said, WakeOptions } from "../listen.types.ts";
import type { Vad } from "../vad.ts";
import type { ConversationParts } from "./conversation.types.ts";
import { forwardUtterance, TALKED_OVER } from "./forwarding.ts";
import type { ForwardContext } from "./forwarding.types.ts";
import { MS_PER_SECOND } from "./log-figures.ts";

/** Awake or asleep, and what an utterance does in each. */
export class Conversation {
  readonly #context: ForwardContext;
  readonly #matcher: IntentMatcher;
  readonly #vad: Vad;
  #isAwake = false;
  #lastActivity = 0;

  constructor({ context, matcher, vad }: ConversationParts) {
    this.#context = context;
    this.#matcher = matcher;
    this.#vad = vad;
  }

  get isAwake(): boolean {
    return this.#isAwake;
  }

  /** Asleep, a stop phrase acts only while there is speech to stop; `hasCut` says there was, and `match` is what was said; `said` is how it was heard, for what it goes on to forward. */
  async heardAsleep(match: Match, { hasCut, said }: HeardAsleepOptions): Promise<void> {
    const hasSpeechToStop = hasCut || this.#context.ports.queue.isBusy();
    if (hasSpeechToStop && match.kind === "stop") return this.#stop();
    if (match.kind !== "wake") return;
    await this.#wake({ answered: match.rest !== "" });
    if (match.rest !== "") await this.heardAwake(match.rest, this.#matcher.match(match.rest), { ...said, overReply: false });
  }

  /** Acts on `text`, which `match` read, awake; `said` says whether it cut a reply that was playing (`overReply`). */
  async heardAwake(text: string, match: Match, said: Said): Promise<void> {
    this.#lastActivity = this.#context.ports.now();
    if (match.kind === "stop") return this.stopAndSleep();
    if (match.kind === "sleep") return this.#sleepOnRequest();
    if (match.kind === null) return forwardUtterance(said.overReply ? `${TALKED_OVER} ${text}` : text, said, this.#context);
    if (match.rest === "") return this.#context.lanes.sounds.start(this.#context.ports.earcon("wake"));
    await this.heardAwake(match.rest, this.#matcher.match(match.rest), said);
  }

  /** Wakes. The wake cue is played only when `answered` is false, "hey Claude" on its own: a question said with it gets the acknowledgement instead, so it is not answered twice. */
  async #wake({ answered = false }: WakeOptions = {}): Promise<void> {
    this.#isAwake = true;
    this.#lastActivity = this.#context.ports.now();
    if (!answered) this.#context.lanes.sounds.start(this.#context.ports.earcon("wake"));
    await this.#intent("wake");
  }

  /** Sleeps when asked to ("stop listening"), until the wake phrase. It stops first, as a stop does: the speech, and the liaison's turn, so nothing it was saying is heard after. */
  async #sleepOnRequest(): Promise<void> {
    await this.#stop();
    await this.#goToSleep("bye");
  }

  /** Stops, as a stop does, then sleeps if awake: after a stop, talk in the room is not for the listener until the wake phrase. */
  async stopAndSleep(): Promise<void> {
    await this.#stop();
    if (this.#isAwake) await this.#goToSleep();
  }

  /** Sleeps until the wake phrase, with the `cue` for it: `bye` when asked to, `sleep` after quiet. */
  async #goToSleep(cue: Earcon = "sleep"): Promise<void> {
    this.#isAwake = false;
    this.#context.lanes.sounds.start(this.#context.ports.earcon(cue));
    await this.#intent("sleep");
  }

  /** Stops the speech at once, then tells core, which stops it again and interrupts the liaison. */
  async #stop(): Promise<void> {
    try {
      await this.#context.ports.interrupt();
    } finally {
      await this.#intent("stop");
    }
  }

  async #intent(kind: Intent["kind"]): Promise<void> {
    await this.#context.options.onIntent?.({ kind });
  }

  async sleepWhenQuiet(at: number): Promise<void> {
    if (!this.#isAwake) return;
    if (this.#context.ports.queue.isBusy()) this.#lastActivity = at;
    const isBusy = this.#vad.active || this.#context.lanes.hearing.pending > 0;
    if (!isBusy && at - this.#lastActivity >= this.#context.ports.settings.sleepAfterSeconds * MS_PER_SECOND) await this.#goToSleep();
  }
}
