// @ts-check
/**
 * The log of the requests agents handed the ticket writer (HEY-161): one JSON line, `{ "id": "<request id>", "at": <ms> }`, in the board's state directory, appended when a request is queued and never rewritten. The daily cap counts
 * today's lines (`agent-hold.ts`), so a request that a person dismisses before the filing pass runs still counts, and two writers (the route and the pass) cannot lose each other's line, as they could in the ledger, which only the pass writes.
 * THE BOARD'S ALONE: no run writes it (`hook.ts` lists its name among the board's files).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { utcDay } from "../ledger.ts";
import type { RequestLine } from "./agent-requests.types.ts";

/** The log's file name, the board's to write: a run that writes it is refused by the ticket hook. */
export const AGENT_REQUESTS_FILE = "agent-requests.jsonl";

/**
 * The path of the log in `stateDirectory`.
 * @param stateDirectory the board's state directory
 */
export const agentRequestsPath = (stateDirectory: string): string => join(stateDirectory, AGENT_REQUESTS_FILE);

/**
 * Append the request `id`, queued at `at` (ms), to the log in `stateDirectory`.
 * @param stateDirectory the board's state directory
 * @param id the id of the writer run the request was queued as
 * @param at when it was queued (ms)
 */
export function logAgentRequest(stateDirectory: string, id: string, at: number): void {
  mkdirSync(stateDirectory, { recursive: true });
  appendFileSync(agentRequestsPath(stateDirectory), `${JSON.stringify({ id, at })}\n`);
}

/**
 * How many requests the log in `stateDirectory` holds for the UTC day of `now`; none when there is no log. A line that cannot be read (a partial write, corruption) is counted as today's, so the cap never fails open on a damaged log. A log that cannot be opened THROWS, and the request is refused.
 * @param stateDirectory the board's state directory
 * @param now the time (ms)
 */
export function agentRequestsToday(stateDirectory: string, now: number): number {
  const path = agentRequestsPath(stateDirectory);
  if (!existsSync(path)) return 0;
  const today = utcDay(now);
  return readFileSync(path, "utf8").split("\n").filter((line) => line.trim() !== "").map(atOf).filter((at) => at === null || utcDay(at) === today).length;
}

/**
 * The time `line` of the log records, or null when it is no line of the log. PURE.
 * @param line one line of the log
 */
function atOf(line: string): number | null {
  try {
    const { at } = JSON.parse(line) as RequestLine;
    return typeof at === "number" && Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}
