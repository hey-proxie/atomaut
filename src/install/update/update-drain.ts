// @ts-check
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { agentOrgHome } from "../paths.ts";
import { writeAtomic } from "../write-atomic.ts";
import { attempt } from "../../lib/attempt.ts";
import type { Env as Environment } from "../paths.types.ts";
import type { Drain, DrainRecord } from "./update-drain.types.ts";

/**
 * The file that holds the drain. The board reads it for its banner.
 * @param environment the environment, which may name the agent org's home
 * @param home the user's home folder, used when the environment names no absolute home
 */
export const drainPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "update-drain.json");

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
  const isReadable = typeof target === "string" && isText(since) && isText(deadline) && keys !== null;
  const isRefused = !isReadable || (forcedAt !== undefined && !isText(forcedAt));
  if (isRefused) return null;
  return { target, since, deadline, stopped: keys, ...(forcedAt === undefined ? {} : { forcedAt }) };
}

export const writeDrain = (path: string, record: DrainRecord): void => writeAtomic(path, `${JSON.stringify(record, null, 2)}\n`, 0o644);

/**
 * Deleted once the queue holds no live run, after the swap and the restart.
 * @param path the drain file to delete
 */
export const clearDrain = (path: string): void => rmSync(path, { force: true });
