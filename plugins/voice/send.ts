// @ts-check
/**
 * module: the voice provider's `send` and `interrupt`: a text to its spoken form, queued, and played (HEY-70)
 *
 * Core hands a spoken provider its spoken form already (`src/messaging/answers/spoken.ts`); this refuses a text that still holds a URL or a trailing stamp, as the
 * contract asks, and then takes out what only reads well on a screen. The two patterns are copies of core's, since a plugin imports core's types only.
 */
import type { FrontAnswer } from "./front.ts";
import { ACKNOWLEDGEMENT, AUDIENCE_OF_NONE, AUDIENCES } from "./contract-constants.ts";
import type { SpeechQueue } from "./queue.ts";
import type { Ack } from "./settings.ts";
import { discardReplyFile } from "./reply-file.ts";
import type { Sleep } from "./seams.ts";
import { finished, playFileInHelper, speakAloud, type Synthesis } from "./tts.ts";
import { inTurn, inTurnNow, type Outcome, type Play } from "./turn.ts";

export const MAX_TEXT = 600;
const STOP_POLL_MS = 20;
const STOP_WAIT_MS = 500;

const URL_IN_TEXT = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]}]/i;
const TRAILING_STAMP = /(?:(?:^|\n)[ \t]*as of \d{2}:\d{2}Z)+\s*$/;
const ISO_STAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const CLOCK = /(?:\bas of )?\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?Z?\b/gi;

/** The longest a reply waits for the person to stop talking before it is said anyway. */
export const HOLD_FOR_PERSON_MS = 20_000;
/** How often a held reply looks again whether the person has stopped. */
const HOLD_CHECK_MS = 100;
export const EARCONS = Object.freeze({ wake: "Pop", ack: "Tink", sleep: "Bottle", bye: "Bottle" });
/** What `ack: "spoken"` says, in turn, so that two messages in a row are not acknowledged in the same words. Short, so that the liaison's reply is not held behind it. */
export const ACK_PHRASES = Object.freeze(["Got it.", "On it.", "One sec."]);
/** What a spoken `ack` ("spoken" or "front") says in place of the wake sound, when "hey Claude" is said on its own: an answer, so the person knows they were heard and can go on. */
export const WAKE_PHRASES = Object.freeze(["Yeah?", "I'm here.", "Go ahead."]);
/** What a spoken `ack` says for `bye`, the sleep someone asked for, so they know it has stopped listening. The `sleep` sound, at start and after quiet, is never spoken. */
export const SLEEP_WORDS = "Okay, I'll stop listening.";
export type Earcon = keyof typeof EARCONS;

/** `text` as it is to be said: no markdown, no address and no time stamp, on any line. Empty when there is nothing left to say. */
export function spokenWords(text: string): string {
  return text
    .replaceAll(/\[([^\]]*)\](?:\([^)]*\))?/g, "$1")
    .replaceAll(/\bwww\.[^\s<>]*[^\s<>.,;:!?'")\]}]/gi, "")
    .replaceAll(ISO_STAMP, "").replaceAll(CLOCK, "")
    .replaceAll(/^[ \t]*(?:#{1,6}|[-+*])[ \t]+/gm, "")
    .replaceAll(/[`*~]+/g, "").replaceAll(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
    .replaceAll(/\(\s*\)/g, "").replaceAll(/[ \t]+/g, " ").replaceAll(/ +([.,;:!?])/g, "$1").replaceAll(/ *\n\s*/g, "\n")
    .trim();
}

export type SpeakerPorts = Readonly<{
  queue: SpeechQueue; synthesis: Synthesis; sleep: Sleep; now: () => number; log: (line: string) => void;
  settings: Readonly<{ earcons: boolean; speak: boolean; ack?: Ack }>;
  /** Told each reply the liaison gives, as it is said: the voice front's memory of the conversation. */
  told?: (reply: string) => void;
  /** Whether the microphone is in the middle of an utterance: no earcon is played over it. */
  isHearing: () => boolean;
}>;

export type Sent = { messageRef: string; silent: boolean; audience: string; interrupted?: boolean };

export class Speaker {
  readonly #ports: SpeakerPorts;
  #sent = 0;
  #acks = 0;
  #wakes = 0;
  #frontSpoke = false;

  constructor(ports: SpeakerPorts) {
    this.#ports = ports;
  }

  /** Says the text of `message`. The listener's fixed acknowledgement is not said as written: it is the `ack` setting's sound, short phrase, or nothing. */
  async send(message: Readonly<{ text: string; audience?: string }>): Promise<Sent> {
    const result = this.#resultOf(message);
    if (message.text === ACKNOWLEDGEMENT) {
      await this.#acknowledge();
      return result;
    }
    const words = spokenWords(message.text);
    this.#ports.told?.(words);
    const { interrupted } = await this.#say(words);
    return interrupted ? { ...result, interrupted } : result;
  }

  /** Acknowledges a message the listener took, as the `ack` setting says. A spoken one is left out, as a sound is, while the person is still talking or something else plays; it is cut as a reply is. */
  async #acknowledge(): Promise<void> {
    const ack = this.#ports.settings.ack ?? "earcon";
    if (ack === "earcon") return this.earcon("ack");
    if (ack === "off") return;
    if (ack === "front" && this.#frontSpoke) {
      this.#frontSpoke = false;
      return;
    }
    await this.#sayShort(ACK_PHRASES[this.#acks++ % ACK_PHRASES.length], "acknowledgement");
  }

  /**
   * Says the voice front's `answer` now, as a short phrase is said. When it passes the message on to the liaison, that message's acknowledgement is not said again; a
   * sentence that is the whole answer is followed by no acknowledgement, so it leaves none to skip.
   */
  async front(answer: FrontAnswer): Promise<void> {
    this.#frontSpoke = answer.pass;
    await this.#sayShort(spokenWords(answer.say), "front's answer");
  }

  /** Says the short `phrase` now, unless the person is talking or speech is off; it is cut as a reply is, and one that cannot be said is logged as the `what`. */
  async #sayShort(phrase: string, what: string): Promise<void> {
    const { settings, synthesis, isHearing, log } = this.#ports;
    if (!settings.speak || isHearing()) return;
    await inTurnNow(this.#ports, (playback) => speakAloud(phrase, synthesis, playback)).catch((error: unknown) => log(`voice: the ${what} was not said: ${String(error)}`));
  }

  /** Stops what is playing and drops everything queued, in every process. A sound the voice helper plays is stopped by telling the helper: the pid on record is its sender's, which is not to be killed. */
  async interrupt(): Promise<void> {
    const player = this.#ports.queue.clear();
    if (player === null) return;
    const { helper } = this.#ports.synthesis;
    if (player.helper === true) await helper?.stop();
    else await stopPlayer(player.pid, this.#ports);
    if (player.file !== undefined) discardReplyFile(player.file);
  }

  /** Plays the macOS system sound for `name`, unless something else is playing. It never rejects: a sound that cannot be played is logged, and nothing else depends on it. */
  async earcon(name: Earcon): Promise<void> {
    const words = this.#spokenCue(name);
    if (words !== null) return this.#sayShort(words, name);
    const { settings, synthesis, isHearing, log } = this.#ports;
    const play = earconPlayer(`/System/Library/Sounds/${EARCONS[name]}.aiff`, synthesis);
    if (!settings.earcons || play === null || isHearing()) return;
    await inTurnNow(this.#ports, play).catch((error: unknown) => log(`voice: the ${name} sound did not play: ${String(error)}`));
  }

  /** What a spoken `ack` ("spoken" or "front") says for `name` in place of its sound; null for a sound, or for any other `ack`. */
  #spokenCue(name: Earcon): string | null {
    if (this.#ports.settings.ack !== "spoken" && this.#ports.settings.ack !== "front") return null;
    if (name === "bye") return SLEEP_WORDS;
    return name === "wake" ? WAKE_PHRASES[this.#wakes++ % WAKE_PHRASES.length] : null;
  }

  /** What `send` answers for a message of `text` to `audience`. THROWS for one that cannot be said. */
  #resultOf({ text, audience = AUDIENCE_OF_NONE }: Readonly<{ text: string; audience?: string }>): Sent {
    const refusal = refusalOf(text) ?? (AUDIENCES.includes(audience) ? null : `${JSON.stringify(audience)} is not an audience`);
    if (refusal !== null) throw new TypeError(`voice: ${refusal}`);
    this.#sent += 1;
    return { messageRef: `voice-${this.#ports.now()}-${this.#sent}`, silent: false, audience };
  }

  /** Says `words`, or logs them when the project turned speech off. */
  async #say(words: string): Promise<Outcome> {
    const { settings, synthesis, log } = this.#ports;
    if (words !== "" && settings.speak && this.#ports.isHearing()) await this.#waitForQuiet();
    if (words !== "" && settings.speak) return inTurn(this.#ports, (playback) => speakAloud(words, synthesis, playback));
    if (words !== "") log(`voice: not spoken: ${words}`);
    return { interrupted: false };
  }

  /**
   * Waits while the person is talking, up to {@link HOLD_FOR_PERSON_MS}, so a reply does not start over them (2026-12-17: a reply to the first half of
   * what they said started while they were still saying the second half). Short phrases are left out instead; a reply is held, because it is the answer.
   */
  async #waitForQuiet(): Promise<void> {
    const { isHearing, sleep, now } = this.#ports;
    const until = now() + HOLD_FOR_PERSON_MS;
    while (isHearing() && now() < until) await sleep(HOLD_CHECK_MS);
  }
}

/** How the sound file at `file` is played with `synthesis`: by the voice helper when there is one, else by `afplay`; null when there is no way to play it. */
function earconPlayer(file: string, synthesis: Synthesis): Play | null {
  const { helper, findProgram, processes } = synthesis;
  if (helper !== undefined) return (playback) => playFileInHelper(file, helper, playback);
  const afplay = findProgram("afplay");
  return afplay === null ? null : (playback) => finished(processes.spawn(afplay, [file], { stdio: "ignore" }), "afplay", playback);
}

/** Why `text` cannot be sent, or null. */
function refusalOf(text: unknown): string | null {
  if (typeof text !== "string" || text === "") return "there is no text to say";
  if (text.length > MAX_TEXT) return `the text is ${text.length} characters, over the ${MAX_TEXT} a spoken message may be`;
  return URL_IN_TEXT.test(text) || TRAILING_STAMP.test(text) ? "the text holds a URL or a time stamp, which cannot be spoken" : null;
}

/** Kills the player `pid` through `ports` and waits for it to be gone. */
async function stopPlayer(pid: number, ports: SpeakerPorts): Promise<void> {
  const { processes } = ports.synthesis;
  processes.signal(pid, "SIGTERM");
  await waitWhileAlive(pid, ports);
  if (processes.isAlive(pid)) processes.signal(pid, "SIGKILL");
}

async function waitWhileAlive(pid: number, ports: SpeakerPorts): Promise<void> {
  const { processes } = ports.synthesis;
  for (let waited = 0; processes.isAlive(pid) && waited < STOP_WAIT_MS; waited += STOP_POLL_MS) await ports.sleep(STOP_POLL_MS);
}
