
import { readFile } from "node:fs/promises";

/** The receiver writes its heartbeat every 30 s; one this old or older is a dead receiver, not a quiet queue (agent-org#981). */
export const HEARTBEAT_MAX_AGE_SECONDS = 120;

/**
 * {@link heartbeatAgeSeconds} with no synchronous call, for the board thread.
 * @param path the heartbeat file
 * @param nowMs the time now, in ms
 */
export async function readHeartbeatAgeSeconds(path: string, nowMs: number): Promise<number | null> {
  try {
    return ageOf(await readFile(path, "utf8"), nowMs);
  } catch {
    return null;
  }
}

/**
 * Seconds since the time a heartbeat file holds, or null for one that cannot vouch for the receiver: unparseable or from the future. PURE.
 * @param text what the heartbeat file holds: an ISO time
 * @param nowMs the time now, in ms
 */
function ageOf(text: string, nowMs: number): number | null {
  const at = Date.parse(text.trim());
  return Number.isNaN(at) || at > nowMs ? null : Math.floor((nowMs - at) / 1000);
}
