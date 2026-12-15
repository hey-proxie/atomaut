// @ts-check
/**
 * module: the listener waits for Whisper and Kokoro before it opens the microphone (HEY-71)
 *
 * launchd has no `After=`: `com.voicemode.whisper` and `com.voicemode.kokoro` start at login beside the listener, in no order. So the listener waits itself, for at most `WAIT_MS`, and
 * then ends with a plain failure (exit 1, which launchd restarts after its throttle) and not a refusal: a server that is still starting is a state a restart can mend.
 */
import type { Sleep } from "./seams.ts";
import type { VoiceSettings } from "./settings.ts";

export const PROBE_EVERY_MS = 2000;
export const WAIT_MS = 60_000;

/** A server the listener needs: how to say it, where it listens, and the path that answers when it is up. */
export type Server = Readonly<{ name: string; url: string; path: string }>;

/** Whisper and Kokoro as the listener and doctor both ask for them, at the `sttUrl` and `ttsUrl` of `settings`: where each is, and the path that answers when it is up. */
export const speechServers = (settings: Pick<VoiceSettings, "sttUrl" | "ttsUrl">): readonly [Server, Server] => [
  { name: "Whisper", url: settings.sttUrl, path: "/models" },
  { name: "Kokoro", url: settings.ttsUrl, path: "/audio/voices" },
];

export type Waiting = Readonly<{ fetch: typeof fetch; sleep: Sleep; now: () => number; log: (line: string) => void; signal?: AbortSignal }>;

/**
 * Waits until every one of `servers` answers, asking each `PROBE_EVERY_MS`, and returns early when the signal of `waiting` aborts. Says on its log, once for each, that it is waiting. THROWS, when `WAIT_MS` have passed,
 * an error that names the first server still down; it is not a refusal.
 */
export async function waitForServers(servers: readonly Server[], waiting: Waiting): Promise<void> {
  const patience = new Patience(waiting.now() + WAIT_MS, waiting.log);
  for (let down = await serversDown(servers, waiting.fetch); down.length > 0 && waiting.signal?.aborted !== true; down = await serversDown(servers, waiting.fetch)) {
    patience.spend(down, waiting.now());
    await waiting.sleep(PROBE_EVERY_MS);
  }
}

/** How long the listener waits, and what it has said about it: it says once for each server that it is waiting, and gives up with an error once the time `until` has passed. */
class Patience {
  readonly #until: number;
  readonly #log: (line: string) => void;
  readonly #said = new Set<string>();

  constructor(until: number, log: (line: string) => void) {
    this.#until = until;
    this.#log = log;
  }

  /** Waits one more probe on the `down` servers at the time `now`. THROWS, naming the first, once the time is up. */
  spend(down: readonly Server[], now: number): void {
    if (now >= this.#until) throw new Error(`voice: ${down[0].name} is not answering at ${down[0].url} after ${WAIT_MS / 1000} s`);
    for (const server of down.filter(({ name }) => !this.#said.has(name))) {
      this.#said.add(server.name);
      this.#log(`voice: waiting for ${server.name} at ${server.url}`);
    }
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
