/**
 * What the stall tick reads of herdr and of the restart memory: the workspace listing and the session ids a claim is judged against, the time herdr last
 * restarted, and the record of which holder sessions were already told of a restart, which a missed write only ever repeats, never drops.
 */
import { systemctlRun } from "../reads.ts";
import { readHerdrRestart } from "../../claims/claim-stall.ts";
import { readAgents, readAgentSessions } from "../../agents/herdr-agents.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { attempt } from "../../lib/attempt.ts";
import type { LineSink } from "../index.types.ts";
import type { ListedPaneStatus } from "./index.types.ts";

/**
 * The herdr workspace listing `goneReading` needs (#2747): the caller's reading when it has one, else a live `herdr
 * workspace list` -- and only when some row is claimed, so a quiet org makes no herdr call either. Mirrors `restartFor`
 * exactly, for the same testability reason this file's own header states about "who is free": a live default is a seam,
 * never the only path, so the gate stays runnable from CI on a fixture alone.
 * @param held the claimed rows
 * @param given the caller's workspace listing, `null` for none, or `undefined` to read it live
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- `undefined` (the caller left `agents` out) reads live, and `null` is the caller's own unreadable listing
export function agentsFor(held: any[], given: ListedPaneStatus[] | null | undefined): ListedPaneStatus[] | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readAgents() : null;
}
/**
 * The restart the no-progress clock may not precede: the caller's reading when it has one, else `systemctl`'s -- and only when
 * some row is claimed, so a quiet org spawns nothing.
 * @param held the claimed rows
 * @param given the caller's restart time, `null` for none, or `undefined` to read it live
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- `undefined` (the caller left `restartAt` out) reads live, and `null` is the caller's own unknown restart
export function restartFor(held: any[], given: number | null | undefined): number | null {
  if (given !== undefined) return given;
  return held.length > 0 ? readHerdrRestart(systemctlRun) : null;
}
export function writeAckedSessions(path: string, acked: Record<string, string>, log: LineSink) {
  const text = `${JSON.stringify(acked, null, 2)}\n`;
  const written = attempt(() => {
    if (text !== `${JSON.stringify(readAckedSessions(path), null, 2)}\n`) writeFileSync(path, text);
  });
  if (!written.ok) log(`claim-stall: the restart memory could not be written (${String((written.error as any)?.message ?? written.error).split("\n", 1)[0]}) -- a restart notice may be offered again.\n`);
}

/**
 * What each holder's session was last told about, `{}` when the file is missing or unreadable: an unreadable memory only ever MISSES a notice, never repeats one.
 * @param path the restart memory's file
 */
export function readAckedSessions(path: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
/**
 * The herdr agent listing's session ids the restart notice reads (#458): the caller's reading when it has one, else a live one -- unless the caller
 * supplied the workspace listing (`agents`) and not this, which is a fixture, and makes no herdr call. Only when some row is claimed.
 * @param held the claimed rows
 * @param given the caller's session ids, or `undefined` to read them live
 * @param agents the caller's workspace listing, if it gave one
 */
export function agentSessionsFor(held: any[], given: Map<string, string> | undefined, agents: unknown): Map<string, string> | null {
  if (given !== undefined) return given;
  return agents === undefined && held.length > 0 ? readAgentSessions() : null;
}
