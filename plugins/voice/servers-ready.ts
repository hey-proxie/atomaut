// @ts-check
/**
 * module: the listener waits for Whisper and Kokoro before it opens the microphone (HEY-71)
 *
 * launchd has no `After=`: `com.voicemode.whisper` and `com.voicemode.kokoro` start at login beside the listener, in no order. So the listener waits itself, with the microphone closed, for as long
 * as it takes (HEY-296): a server that is missing is no reason to end, and ending had the service started again every minute for a week, with whatever else the listener does.
 */
import type { Sleep } from "./seams.ts";
import type { VoiceSettings } from "./settings.ts";

export const PROBE_EVERY_MS = 2000;
/** How long the servers are asked every `PROBE_EVERY_MS`, as at a login where they are still starting. After it, one still down is said to be, and asked every `SLOW_PROBE_EVERY_MS`. */
export const PATIENCE_MS = 60_000;
export const SLOW_PROBE_EVERY_MS = 30_000;
/** A pause is slept in pieces of this length, so that a stop does not wait on the whole of it: a timer outlives the signal. */
const PAUSE_PIECE_MS = 1000;

/** A server the listener needs: how to say it, where it listens, and the path that answers when it is up. */
export type Server = Readonly<{ name: string; url: string; path: string }>;

/** Whisper and Kokoro as the listener and doctor both ask for them, at the `sttUrl` and `ttsUrl` of `settings`: where each is, and the path that answers when it is up. */
export const speechServers = (settings: Pick<VoiceSettings, "sttUrl" | "ttsUrl">): readonly [Server, Server] => [
  { name: "Whisper", url: settings.sttUrl, path: "/models" },
  { name: "Kokoro", url: settings.ttsUrl, path: "/audio/voices" },
];

export type Waiting = Readonly<{
  fetch: typeof fetch; sleep: Sleep; now: () => number; log: (line: string) => void; signal?: AbortSignal;
  /** Whether the listener is to end at this quiet moment, its release replaced. */
  endWhenQuiet?: () => boolean;
}>;

/**
 * Waits until every one of `servers` answers, and says whether they did: false when the signal of `waiting` aborts, or when its `endWhenQuiet` says to end, since a
 * listener with a closed microphone is quiet. It never gives up. It says on its log, once for each server, that it is waiting, then, after `PATIENCE_MS`, that the
 * server does not answer, and once that all of them answer again.
 */
export async function waitForServers(servers: readonly Server[], waiting: Waiting): Promise<boolean> {
  const report = new WaitReport(waiting.now() + PATIENCE_MS, waiting.log);
  while (!isOver(waiting)) {
    if (await askThenPause(servers, report, waiting)) return true;
  }
  return false;
}

/** Asks `servers` once and says whether all answered; when one did not, tells `report` and pauses, by `waiting`, before the next ask. */
async function askThenPause(servers: readonly Server[], report: WaitReport, waiting: Waiting): Promise<boolean> {
  const down = await serversDown(servers, waiting.fetch);
  if (down.length === 0) {
    report.answered();
    return true;
  }
  await pause(report.down(down, waiting.now()), waiting);
  return false;
}

const isOver = ({ signal, endWhenQuiet }: Waiting): boolean => signal?.aborted === true || endWhenQuiet?.() === true;

/** Sleeps `ms` through `sleep`, in pieces, and stops at once when `signal` aborts. */
async function pause(ms: number, { sleep, signal }: Waiting): Promise<void> {
  for (let slept = 0; slept < ms && signal?.aborted !== true; slept += PAUSE_PIECE_MS) await sleep(Math.min(PAUSE_PIECE_MS, ms - slept));
}

/** What the listener has said about its wait: each line once for each server. */
class WaitReport {
  readonly #slowFrom: number;
  readonly #log: (line: string) => void;
  readonly #said = new Set<string>();
  #saidClosed = false;

  constructor(slowFrom: number, log: (line: string) => void) {
    this.#slowFrom = slowFrom;
    this.#log = log;
  }

  /** Says what is new about the `servers` that are down at the time `now`, and returns how long to pause before they are asked again. */
  down(servers: readonly Server[], now: number): number {
    const isSlow = now >= this.#slowFrom;
    for (const { name, url } of servers) {
      this.#once(`voice: waiting for ${name} at ${url}`);
      if (isSlow) this.#closed(`voice: ${name} is not answering at ${url}; the microphone stays closed until it does`);
    }
    return isSlow ? SLOW_PROBE_EVERY_MS : PROBE_EVERY_MS;
  }

  /** Says that the servers answer, when it has said that one of them does not. */
  answered(): void {
    if (this.#saidClosed) this.#log("voice: the speech servers answer; opening the microphone");
  }

  #closed(line: string): void {
    this.#saidClosed = true;
    this.#once(line);
  }

  #once(line: string): void {
    if (this.#said.has(line)) return;
    this.#said.add(line);
    this.#log(line);
  }
}

/** Those of `servers` that do not answer `fetchImpl`. */
async function serversDown(servers: readonly Server[], fetchImpl: typeof fetch): Promise<Server[]> {
  const probed = await Promise.all(servers.map(async (server) => ({ server, up: await answers(server, fetchImpl, AbortSignal.timeout(PROBE_EVERY_MS)) })));
  return probed.filter(({ up }) => !up).map(({ server }) => server);
}

/** Whether `server` answers `fetchImpl` at all, with whatever status. `signal` is cut by the caller's own time. */
export async function answers(server: Server, fetchImpl: typeof fetch, signal: AbortSignal): Promise<boolean> {
  try {
    await fetchImpl(`${server.url}${server.path}`, { redirect: "manual", signal });
    return true;
  } catch {
    return false;
  }
}
