/** What a request's parameters ask for. PURE: a parameter the door does not take as it is, it refuses. */
import { isName } from "../../ticket-mode/failure-alerts/errors.ts";
import type { WindowOutcome } from "./door.types.ts";
import { DEFAULT_WINDOW_MS, MAX_BACK_MS } from "./limits.ts";

export const iso = (at: number): string => new Date(at).toISOString();

/** The window `since` and `until` name at `now`, both in milliseconds since the epoch: the last hour without them, and no further back than the stores keep. */
export function windowOf(params: URLSearchParams, now: number): WindowOutcome {
  const asked = Number(params.get("since") ?? now - DEFAULT_WINDOW_MS);
  // Nothing is stored past now, and a time far past it is none the log line can name.
  const untilMs = Math.min(Number(params.get("until") ?? now), now);
  if (!Number.isFinite(asked) || !Number.isFinite(untilMs)) return { error: "since and until are times in milliseconds since the epoch" };
  const sinceMs = Math.max(asked, now - MAX_BACK_MS);
  if (untilMs <= sinceMs) return { error: "until must be a time after since, and at most 30 days back" };
  const cut = sinceMs === asked ? [] : [`the window starts at ${iso(sinceMs)}: the store keeps 30 days`];
  return { window: { sinceMs, untilMs }, cut };
}

/** The `host` and `unit` named, or why one of them is not a name. */
export function namesOf(params: URLSearchParams): { host?: string; unit?: string } | { error: string } {
  const named = (["host", "unit"] as const).flatMap((field) => {
    const value = params.get(field);
    return value === null ? [] : [[field, value] as const];
  });
  const bad = named.find(([, value]) => !isName(value));
  return bad === undefined ? Object.fromEntries(named) : { error: `${bad[0]} must be a ${bad[0]}'s name` };
}

/** The whole number above 0 that `name` holds, `missing` without it, and null for anything else. */
export function countOf(params: URLSearchParams, name: string, missing: number): number | null {
  const text = params.get(name);
  if (text === null) return missing;
  const count = Number(text);
  return Number.isInteger(count) && count > 0 ? count : null;
}
