// @ts-check
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { agentOrgHome } from "../paths.ts";
import type { Env } from "../paths.types.ts";
import { writeAtomic } from "../write-atomic.ts";
import { attempt } from "../../lib/attempt.ts";

export type DrainRecord = Readonly<{
  /** The release being waited for, `v0.280.0`. */
  target: string;
  /** When the drain began, ISO. */
  since: string;
  /** `since` + `tickets.updateMaxDeferHours`, ISO: the live runs are stopped and re-queued once it has passed. */
  deadline: string;
  /** Set by the instance when it stopped and re-queued the live runs at the deadline, ISO. */
  forcedAt?: string;
  /** The keys of the runs it stopped, set with `forcedAt`. */
  stopped: readonly string[];
}>;

/**
 * The file that holds the drain. The board reads it for its banner.
 * @param env the environment, which may name the agent org's home
 * @param home the user's home folder, used when the environment names no absolute home
 */
export const drainPath = (env: Env, home: string): string => join(agentOrgHome(env, home), "update-drain.json");

/**
 * What the file holds: no drain, a drain, or a file that cannot be read (never taken for no drain: a corrupt file must not let runs start during an update).
 * While a drain exists the instance starts no run, and a breaking release does not swap while runs are live.
 */
export type Drain = Readonly<{ kind: "none" }> | Readonly<{ kind: "draining"; record: DrainRecord }> | Readonly<{ kind: "unreadable"; why: string }>;

const isText = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

export function readDrain(path: string): Drain {
  if (!existsSync(path)) return { kind: "none" };
  const parsed = attempt((): unknown => JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.ok) return { kind: "unreadable", why: `${path} cannot be read: ${(parsed.error as Error).message}` };
  const record = recordOf(parsed.value);
  return record === null ? { kind: "unreadable", why: `${path} does not hold a target, a start, a deadline and the runs stopped` } : { kind: "draining", record };
}

/**
 * The record a parsed value holds, or null when it is not one.
 * @param value the parsed JSON of the drain file, of any shape
 */
function recordOf(value: unknown): DrainRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { target, since, deadline, forcedAt, stopped } = value as Record<string, unknown>;
  const keys = Array.isArray(stopped) && stopped.every((key) => typeof key === "string") ? stopped as string[] : null;
  const readable = typeof target === "string" && isText(since) && isText(deadline) && keys !== null;
  const refused = !readable || (forcedAt !== undefined && !isText(forcedAt));
  if (refused) return null;
  return { target, since, deadline, stopped: keys, ...(forcedAt === undefined ? {} : { forcedAt }) };
}

export const writeDrain = (path: string, record: DrainRecord): void => writeAtomic(path, `${JSON.stringify(record, null, 2)}\n`, 0o644);

/**
 * Deleted once the queue holds no live run, after the swap and the restart.
 * @param path the drain file to delete
 */
export const clearDrain = (path: string): void => rmSync(path, { force: true });
