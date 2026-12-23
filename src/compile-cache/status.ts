// @ts-check
/**
 * What the compile-cache janitor keeps in the atomaut home: its last run's figures, and the person's permission to clear the pile (HEY-320).
 * @module
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentOrgHome, type Env } from "../install/paths.ts";
import { type Figure } from "./figures.ts";

const PERMISSION_TEXT = "The compile-cache pile may be cleared on this host. `atomaut prune-compile-cache --hold-clearing` takes it back.\n";

/** The last run of the timer: what the next one reads to know whether to start. */
export type TimerPass = Readonly<{ endedAt: string; complete: boolean; removed: number }>;

/**
 * `removed` is what this run took, `waiting` the part of the pile that only the permission lets go, and `left` every other entry still there. An incomplete run counted only what it reached,
 * so its figures are "at least". `bytesEstimated`: a folder counted whole is sized from 1 entry in 200.
 */
export type CompileCacheStatus = Readonly<{
  firstRunAt: string;
  startedAt?: string;
  endedAt?: string;
  complete?: boolean;
  removed?: Figure;
  left?: Figure;
  waiting?: Figure;
  bytesEstimated?: boolean;
  lastTimerPass?: TimerPass;
}>;

/** The status file of the atomaut home that `env` and `home` name. */
export const statusPath = (env: Env, home: string): string => join(agentOrgHome(env, home), "compile-cache-status.json");

/** The file whose being there allows the timer to clear the pile. In the atomaut home of `env` and `home`, outside the install, so an update keeps it. */
export const clearingAllowedPath = (env: Env, home: string): string => join(agentOrgHome(env, home), "compile-cache-clearing-allowed");

export const isClearingAllowed = (env: Env, home: string): boolean => existsSync(clearingAllowedPath(env, home));

/** Allows the clearing in the atomaut home of `env` and `home`, and lets the timer's next start go at once. */
export function allowClearing(env: Env, home: string): void {
  const path = clearingAllowedPath(env, home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, PERMISSION_TEXT);
  endRest(statusPath(env, home));
}

export const holdClearing = (env: Env, home: string): void => rmSync(clearingAllowedPath(env, home), { force: true });

/** Forgets the last timer pass of the status at `path`. */
function endRest(path: string): void {
  const status = readStatus(path);
  if (status !== null) writeStatus(path, { ...status, lastTimerPass: undefined });
}

/** The status at `path`, or null when there is none that can be read: the pile is then dated from this run, which keeps more and never less. */
export function readStatus(path: string): CompileCacheStatus | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CompileCacheStatus;
    return Number.isNaN(Date.parse(parsed?.firstRunAt)) ? null : parsed;
  } catch {
    return null;
  }
}

/** Replaces the file at `path` with `status` in one rename, so a reader never sees half of it. */
export function writeStatus(path: string, status: CompileCacheStatus): void {
  mkdirSync(dirname(path), { recursive: true });
  const half = `${path}.${process.pid}.tmp`;
  writeFileSync(half, `${JSON.stringify(status)}\n`);
  renameSync(half, path);
}
