// @ts-check
/**
 * module: the voice helper's client: one Unix socket, one request per connection, to the signed app that owns the microphone and the speaker (HEY-72)
 *
 * WHY A HELPER: `AVAudioEngine` voice processing removes from the microphone only what its own engine plays, so one program must record and play, and only a native one can. Every process that
 * speaks (the listener, and `chairman:reply` from its own process) reaches it through the socket. It is started through LaunchServices (`open`), never spawned: a child of node is charged to node's
 * microphone grant, and the point is one stable grant for `VoiceHelper.app`.
 *
 * THE PROTOCOL (version `HELPER_PROTOCOL_VERSION`, the same number as in `helper/VoiceHelper.swift`): a request is one line of JSON.
 * `status` answers a line (with `input`, the device recording, from protocol 2); `capture` (with `device`, the `inputDevice` setting, from protocol 2) answers raw 16 kHz mono s16le until the client closes; `play` takes raw s16le mono PCM until the client half-closes; `play-file` and `play` answer `{"end":"done"|"stopped"}`; `stop` answers `{"ok":true}`.
 */
import { type Socket } from "node:net";
import { join } from "node:path";

import { askOn, type PlayEnd, playOn, type Request, streamOf, tryConnect } from "./helper-socket.ts";
import { exitOf, type Processes, type Sleep } from "./seams.ts";

export type { PlayEnd } from "./helper-socket.ts";

export const HELPER_PROTOCOL_VERSION = 2;
export const HELPER_APP = "VoiceHelper.app";
export const HELPER_SOCKET = "helper.sock";
/** Where `helper/build.sh` installs the app for the user whose home is `home`: a path that does not change with an agent-org update. */
export const helperAppAt = (home: string): string => join(home, "Library", "Application Support", "agent-org", HELPER_APP);
/** Where the helper of the plugin whose state folder is `stateDir` listens. */
export const helperSocketAt = (stateDir: string): string => join(stateDir, "voice", HELPER_SOCKET);
/** macOS's `sockaddr_un` holds 104 bytes, the last for the terminator. */
const MAX_SOCKET_PATH_BYTES = 103;
/** macOS's own `open`, by its path: a launchd agent's PATH is short. */
const OPEN = "/usr/bin/open";
const CONNECT_POLL_MS = 100;
/** How many polls a freshly started helper is given to open its socket: ten seconds. */
const CONNECT_POLLS = 100;

export type Microphone = "granted" | "denied" | "undetermined";
/** `input` is the name of the device the helper last recorded from (protocol 2), null before its first capture. */
export type HelperStatus = Readonly<{ version: number; microphone: Microphone; playing: boolean; input?: string | null }>;

export type HelperPorts = Readonly<{
  app: string; socket: string; processes: Processes; sleep: Sleep; exists: (path: string) => boolean;
}>;

/** What a play is told: `signal` cuts it, and `onPlaying` is called once the helper has the request, which is when the speech queue should record it. */
export type PlayOptions = Readonly<{ signal: AbortSignal; onPlaying?: () => void }>;

/** An error with `message` that restarting cannot mend: a helper that is not built, or one of another protocol. It carries `refusal: true`, which is how the messaging contract says so. */
const refusal = (message: string): Error => Object.assign(new Error(`voice: ${message}`), { refusal: true });

/** The client of the voice helper at the socket of `ports`. It holds no connection between calls. */
export class HelperClient {
  readonly #ports: HelperPorts;

  constructor(ports: HelperPorts) {
    const bytes = Buffer.byteLength(ports.socket);
    if (bytes > MAX_SOCKET_PATH_BYTES) throw refusal(`the voice helper's socket path is ${bytes} bytes, over the ${MAX_SOCKET_PATH_BYTES} macOS allows: ${ports.socket}`);
    this.#ports = ports;
  }

  /** The app's path, which is the program macOS gives the microphone to. */
  get app(): string {
    return this.#ports.app;
  }

  /**
   * The microphone `device`, as chunks of 16 kHz mono s16le, until `signal` aborts or the helper closes the stream. `device` is the `inputDevice` setting, read as ffmpeg reads it (`default`, an index, or the start of
   * a name): the helper points voice processing at it, where it once let voice processing pick. THROWS a refusal when the helper is not built or speaks another protocol.
   */
  async *capture(signal: AbortSignal, device = "default"): AsyncGenerator<Buffer> {
    await this.ready();
    yield* streamOf(await this.#started(), signal, device);
  }

  /** Plays the sound file at `path` to its end, or until the signal of `options` aborts. */
  async playFile(path: string, options: PlayOptions): Promise<PlayEnd> {
    await this.ready();
    return this.#play({ request: { op: "play-file", path }, audio: null, ...options });
  }

  /** Plays `audio`, raw s16le mono at `rate` Hz, as it arrives, to its end, or until the signal of `options` aborts. */
  async playStream(audio: AsyncIterable<Uint8Array>, rate: number, options: PlayOptions): Promise<PlayEnd> {
    await this.ready();
    return this.#play({ request: { op: "play", rate }, audio, ...options });
  }

  /** `play` on a connection of its own. A cut also tells the helper to stop: a closed connection alone would let it play out what it has. */
  async #play(play: Parameters<typeof playOn>[1]): Promise<PlayEnd> {
    return playOn(await this.#started(), play, () => { void this.stop().catch(() => undefined); });
  }

  /** What the helper says of itself, starting it if it is not running. THROWS a refusal when it is not built or speaks another protocol. */
  async ready(): Promise<HelperStatus> {
    const status = await askOn(await this.#started(), { op: "status" }) as HelperStatus;
    if (status.version !== HELPER_PROTOCOL_VERSION) {
      throw refusal(`the voice helper speaks protocol ${String(status.version)} and this plugin ${HELPER_PROTOCOL_VERSION}: rebuild it with plugins/voice/helper/build.sh`);
    }
    return status;
  }

  /** What a running helper says of itself; null when none runs. It starts nothing, so a doctor row does not open the microphone's app. */
  running(): Promise<HelperStatus | null> {
    return this.#askIfThere({ op: "status" }) as Promise<HelperStatus | null>;
  }

  /** Cuts all playback at once, and answers when it has stopped. A helper that is not running has nothing playing, and is not started for this. */
  async stop(): Promise<void> {
    await this.#askIfThere({ op: "stop" });
  }

  /** `request` to the helper that runs, and its one line of answer; null when none runs. It starts nothing. */
  async #askIfThere(request: Request): Promise<unknown> {
    const socket = await tryConnect(this.#ports.socket);
    return socket === null ? null : askOn(socket, request);
  }

  /** A connection to the helper, which is started through LaunchServices when nobody listens. THROWS when it is not built, or does not answer in time. */
  async #started(): Promise<Socket> {
    const there = await tryConnect(this.#ports.socket);
    if (there !== null) return there;
    await this.#launch();
    return this.#awaitSocket();
  }

  /** The helper's socket, once it opens: polled every 100 ms for ten seconds. */
  async #awaitSocket(): Promise<Socket> {
    for (let poll = 0; poll < CONNECT_POLLS; poll += 1) {
      const started = await this.#connectAfterPause();
      if (started !== null) return started;
    }
    throw new Error(`the voice helper did not answer at ${this.#ports.socket} ten seconds after it was started`);
  }

  async #connectAfterPause(): Promise<Socket | null> {
    await this.#ports.sleep(CONNECT_POLL_MS);
    return tryConnect(this.#ports.socket);
  }

  /** `open -g -j -a <app> --args --socket <path>`: the app becomes its own responsible process, so the microphone is charged to it and not to node. */
  async #launch(): Promise<void> {
    const { app, socket, processes, exists } = this.#ports;
    if (!exists(app)) throw refusal(`${app} is not built: run plugins/voice/helper/build.sh on this Mac`);
    const status = await exitOf(processes.spawn(OPEN, ["-g", "-j", "-a", app, "--args", "--socket", socket], { stdio: "ignore" }));
    if (status !== 0) throw new Error(`open could not start ${app}: it exited with ${String(status)}`);
  }
}
