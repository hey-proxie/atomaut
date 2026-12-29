// @ts-check
/** A room for the listener's tests (`listen.test.ts`, `listen-voiceprint.test.ts`): frames are made here, and each utterance's loudness says which words Whisper "hears" in it. */
import type { InboundEvent, ListenOptions } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { FrontAnswer } from "../front.types.ts";
import type { TextCarrier } from "../index.types.ts";
import { DEFAULTS } from "../settings.ts";
import { FRAME_MS, FRAME_SAMPLES } from "./levels.ts";
import { runListener } from "./listen.ts";
import type { ListenerPorts } from "./listen.types.ts";
import type { Room, Run, SayOptions, Scene, Wake } from "./room.test.support.types.ts";

export const BASE_AMPLITUDE = 6000;
const AMPLITUDE_STEP = 100;
const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** What happens when `said` is said to a listener whose voice front answers `answer`: what the front was asked and said, and what reached the liaison. */
export async function withFront(said: string, answer: FrontAnswer) {
  const front: string[] = [];
  const { did } = await listen(async (room) => { await room.say(`hey claude, ${said}`); },
    { front: { answer: async (heard) => { front.push(`asked ${heard}`); return answer; }, say: async ({ say, pass }) => { front.push(`says ${say}${pass ? "" : " alone"}`); } } });
  return { front, forwarded: did.filter((line) => line.startsWith("forward")) };
}

/** Runs the listener over `scene`, and answers everything it did, in order. `run` holds the classifier's answer (`reply`), core's consumer (`forward`), the stored offset, core's intent handler, the voice front, the voiceprint (asked of the words heard), and the rest are settings. */
export async function listen(scene: Scene, run: Run = {}) {
  const room = new FakeRoom(run);
  const running = runToEnd(room);
  await scene(room, room.did);
  const endedByItself = room.ended;
  room.end();
  await running;
  return { endedByItself, did: room.did, accepted: room.accepted, logged: room.logged, transcribed: room.transcribed, offset: room.offset };
}

/** Runs the listener of `room` until it ends, and marks the room ended then. */
async function runToEnd(room: FakeRoom): Promise<void> {
  try {
    await runListener(room.options(), room.ports());
  } finally {
    room.markEnded();
  }
}

/** What of `run` is settings: everything but the room's own keys. */
const settingsIn = (run: Run): Partial<typeof DEFAULTS> => Object.fromEntries(Object.entries(run).filter(([key]) => !ROOM_KEYS.has(key)));
const ROOM_KEYS = new Set(["reply", "forward", "offset", "onIntent", "front", "isEnrolledVoice", "endWhenQuiet", "finishedTurn"]);

/** The room a listener hears: frames are made here, and the loudness of each utterance says which words were said in it. */
class FakeRoom implements Room {
  readonly did: string[] = [];
  readonly accepted: InboundEvent[] = [];
  readonly logged: string[] = [];
  #ended = false;
  #transcribed = 0;
  #offset: number | undefined;
  readonly #run: Run;
  readonly #settings: ListenerPorts["settings"];
  readonly #words: (string | null)[] = [];
  readonly #pending: (Int16Array | null)[] = [];
  #at = 1_000_000;
  #isPlaying = false;
  #isQueued = false;
  #wake: Wake | undefined;

  constructor(run: Run) {
    this.#run = run;
    this.#offset = run.offset;
    this.#settings = { ...DEFAULTS, ...settingsIn(run) };
  }

  /** Whether the listener has ended: frames sent after it are never taken, and are not waited for. */
  get ended(): boolean {
    return this.#ended;
  }

  /** Marks the listener ended. */
  markEnded(): void {
    this.#ended = true;
  }

  /** How many utterances were transcribed. */
  get transcribed(): number {
    return this.#transcribed;
  }

  /** The offset core last stored. */
  get offset(): number | undefined {
    return this.#offset;
  }

  async say(heard: string | null, { ms = 900 }: SayOptions = {}): Promise<void> {
    await this.talk(heard, ms);
    await this.hush();
  }

  async talk(heard: string | null, ms: number): Promise<void> {
    const amplitude = BASE_AMPLITUDE + this.#words.length * AMPLITUDE_STEP;
    this.#words.push(heard);
    await this.#feed(amplitude, Math.ceil(ms / FRAME_MS));
  }

  hush(): Promise<void> {
    return this.#feed(0, Math.ceil(this.#settings.endSilenceMs / FRAME_MS) + 7);
  }

  quiet(ms: number): Promise<void> {
    return this.#feed(0, Math.ceil(ms / FRAME_MS));
  }

  playing(isPlaying: boolean): void {
    this.#isPlaying = isPlaying;
    this.#isQueued = isPlaying;
  }

  queued(isQueued: boolean): void {
    this.#isQueued = isQueued;
  }

  /** Ends the frames, so the listener ends. */
  end(): void {
    this.#pending.push(null);
    this.#wake?.();
  }

  /** The listener's ports, over this room. */
  ports(): ListenerPorts {
    const { front, isEnrolledVoice, finishedTurn } = this.#run;
    return {
      settings: this.#settings, frames: this.#frames(), transcribe: async (samples) => this.#transcribe(samples),
      queue: { isBusy: () => this.#isQueued, isPlaying: () => this.#isPlaying }, now: () => this.#at, onHearing: () => {},
      send: async ({ text }) => { this.did.push(`say ${text}`); }, interrupt: async () => this.#interrupted(), earcon: async (name) => { this.did.push(`earcon ${name}`); },
      ...(front !== undefined && { front }),
      ...(isEnrolledVoice !== undefined && { isEnrolledVoice: (samples: Int16Array) => isEnrolledVoice(this.#wordsIn(samples)) }),
      ...(finishedTurn !== undefined && { finishedTurn: (samples: Int16Array) => { this.did.push(`turn asked ${this.#wordsIn(samples)}`); return finishedTurn(this.#wordsIn(samples)); } }),
    };
  }

  /** What core gives the listener, as this room's run says. */
  options(): ListenOptions {
    const { forward, onIntent, endWhenQuiet } = this.#run;
    return {
      ...(endWhenQuiet !== undefined && { endWhenQuiet }),
      inbound: { handle: () => ({ action: "ignore", reason: "unused", chatId: null, chatType: null }), accept: (event) => this.#accepted(event) },
      offsets: { read: () => this.#offset, write: (value) => { this.#offset = value; this.did.push("offset"); } },
      chairman: { userId: 1, chatId: 1 }, sleep: async () => {}, log: (line) => { this.logged.push(line); },
      onForward: forward ?? ((message) => { this.did.push(`forward ${String((message as TextCarrier).text)}`); }),
      onIntent: onIntent ?? (({ kind }) => { this.did.push(`intent ${kind}`); }),
    };
  }

  #accepted(event: InboundEvent): ReturnType<NonNullable<ListenOptions["inbound"]["accept"]>> {
    this.accepted.push(event);
    const answer = (this.#run.reply ?? (() => null))(event);
    return answer === null ? { action: "forward", accepted: { ...event, kind: "message" } as never } : { action: "reply", text: answer, reason: "", chatId: 1, deleteMessage: null };
  }

  #interrupted(): void {
    this.did.push("interrupt");
    this.#isPlaying = false;
    this.#isQueued = false;
  }

  #transcribe(samples: Int16Array): string | null {
    this.#transcribed += 1;
    return this.#wordsIn(samples);
  }

  /** The words the loudness of `samples` stands for. */
  #wordsIn(samples: Int16Array): string | null {
    let loudest = 0;
    for (const sample of samples) loudest = Math.max(loudest, sample);
    return this.#words[Math.round((loudest - BASE_AMPLITUDE) / AMPLITUDE_STEP)] ?? null;
  }

  async *#frames(): AsyncGenerator<Int16Array> {
    for (let frame = await this.#nextFrame(); frame !== null; frame = await this.#nextFrame()) yield this.#counted(frame);
  }

  async #nextFrame(): Promise<Int16Array | null> {
    while (this.#pending.length === 0) await new Promise<void>((resolve) => { this.#wake = resolve; });
    return this.#pending.shift() as Int16Array | null;
  }

  #counted(frame: Int16Array): Int16Array {
    this.#wake?.();
    this.#at += FRAME_MS;
    return frame;
  }

  /** Sends `count` frames of a tone at `amplitude` (0 is silence), then waits until the listener has taken them all. */
  async #feed(amplitude: number, count: number): Promise<void> {
    for (let sent = 0; sent < count; sent += 1) this.#pending.push(Int16Array.from({ length: FRAME_SAMPLES }, (_, i) => (i % 2 === 0 ? amplitude : -amplitude)));
    this.#wake?.();
    while (this.#pending.length > 0 && !this.#ended) await settle();
    for (let turn = 0; turn < 5; turn += 1) await settle();
  }
}
