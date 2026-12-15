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
  const patience = { until: waiting.now() + WAIT_MS, said: new Set<string>() };
  for (let down = await serversDown(servers, waiting.fetch); down.length > 0 && waiting.signal?.aborted !== true; down = await serversDown(servers, waiting.fetch)) {
    await waitOnFor(down, patience, waiting);
  }
}

/** One wait on the `down` servers, as `waiting` says. `patience` holds the time to give up at and the servers already said to be waited for: it says it is waiting for each other one, gives up with an error once the time has passed, and sleeps until the next probe. */
async function waitOnFor(down: readonly Server[], patience: Readonly<{ until: number; said: Set<string> }>, waiting: Waiting): Promise<void> {
  if (waiting.now() >= patience.until) throw new Error(`voice: ${down[0].name} is not answering at ${down[0].url} after ${WAIT_MS / 1000} s`);
  for (const server of down.filter(({ name }) => !patience.said.has(name))) {
    patience.said.add(server.name);
    waiting.log(`voice: waiting for ${server.name} at ${server.url}`);
  }
  await waiting.sleep(PROBE_EVERY_MS);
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
