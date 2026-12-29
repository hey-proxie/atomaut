// @ts-check
import { runningToolVersion } from "../../install/tool-copy/tool-versions.ts";
import type { DependencySweepDependencies, SweepContext } from "./context.types.ts";
import type { Entry } from "./filed.types.ts";

/** How long after a writer run made no ticket the same request is made again. */
export const RETRY_MS = 60 * 60 * 1000;
/** How many runs a request gets at that pace. */
export const MAX_ATTEMPTS = 3;
/** How long it waits between runs after that. */
export const SLOW_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Says a line once however many sweeps reach it: a skip or a refusal that stands is one line, not one per sweep.
 * @param sweep what the sweep shares: its dependencies and what it remembers
 * @param sweep.deps the sweep's dependencies
 * @param sweep.memory what the sweep remembers between sweeps
 * @param line the line to say
 */
export function sayOnce({ deps, memory }: Pick<SweepContext, "deps" | "memory">, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  deps.log(line);
}

/**
 * The release a sweep runs on: what `release` answers, else the running tool's version. Null when it cannot be read.
 * @param given what the sweep was given
 * @param given.release the release it answers, when one is given
 */
export const releaseOf = ({ release = runningToolVersion }: Pick<DependencySweepDependencies, "release">): string | null => release();

/**
 * Whether a key is to be asked for now: it has no entry; or the board could not queue the ticket its run made and has not yet asked again with the refusal, at once; or its last run made no ticket, an hour ago while it has
 * runs left at that pace, and after that a day ago, or at once when `release` is not the one that recorded the failure, so each release gets one more run. The retries run on the board's own clock, since no person is left to look.
 * @param entry the key's entry, or undefined when it has none
 * @param now the time, in milliseconds
 * @param release the running release, or null when it cannot be read
 */
export function isDue(entry: Entry | undefined, now: number, release: string | null): boolean {
  if (entry === undefined) return true;
  if (entry.state === "filed") return !entry.queue && entry.refusal !== undefined && entry.reasked !== true;
  if (entry.state !== "failed") return false;
  if (entry.declined === true) return now - entry.at >= SLOW_RETRY_MS;
  if (entry.attempts < MAX_ATTEMPTS) return now - entry.at >= RETRY_MS;
  return (release !== null && release !== entry.release) || now - entry.at >= SLOW_RETRY_MS;
}

/**
 * The first line of an error's message, for a log line.
 * @param error the error, or what was thrown
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];
