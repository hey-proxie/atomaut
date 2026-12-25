// @ts-check
/**
 * What the compile-cache janitor keeps in the atomaut home: its last run's figures, and the person's permission to clear the pile (HEY-320).
 * @module
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { agentOrgHome } from "../install/paths.ts";
import type { Env as Environment } from "../install/paths.types.ts";
import type { Figure } from "./figures.types.ts";
import type { CompileCacheRead, CompileCacheStatus, LastSetAside } from "./status.types.ts";

const PERMISSION_TEXT = "The compile-cache pile may be cleared on this host. `atomaut prune-compile-cache --hold-clearing` takes it back.\n";

/**
 * The status file of the atomaut home that `env` and `home` name.
 * @param environment the environment the atomaut home is read from
 * @param home the home directory
 */
export const statusPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "compile-cache-status.json");

/**
 * The file whose being there allows the timer to clear the pile. In the atomaut home of `env` and `home`, outside the install, so an update keeps it.
 * @param environment the environment the atomaut home is read from
 * @param home the home directory
 */
export const clearingAllowedPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "compile-cache-clearing-allowed");

export const isClearingAllowed = (environment: Environment, home: string): boolean => existsSync(clearingAllowedPath(environment, home));

/**
 * Allows the clearing in the atomaut home of `env` and `home`, and lets the timer's next start go at once.
 * @param environment the environment the atomaut home is read from
 * @param home the home directory
 */
export function allowClearing(environment: Environment, home: string): void {
  const path = clearingAllowedPath(environment, home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, PERMISSION_TEXT);
  endRest(statusPath(environment, home));
}

export const holdClearing = (environment: Environment, home: string): void => rmSync(clearingAllowedPath(environment, home), { force: true });

/** Forgets the last timer pass of the status at `path`. */
function endRest(path: string): void {
  const status = readStatus(path);
  if (status !== null) writeStatus(path, { ...status, lastTimerPass: undefined });
}

/**
 * What the board reads of the janitor in the atomaut home of `env` and `home`, asynchronously: the board's own loop answers with it.
 * @param environment the environment the atomaut home is read from
 * @param home the home directory
 */
export async function readCompileCache(environment: Environment, home: string): Promise<CompileCacheRead> {
  const clearingAllowed = await isPresent(clearingAllowedPath(environment, home));
  try {
    return { clearingAllowed, kind: "status", status: parseServed(await readFile(statusPath(environment, home), "utf8")) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { clearingAllowed, kind: "absent" };
    return { clearingAllowed, kind: "unreadable", why: (error as Error).message };
  }
}

/** The status `text` holds, for a reader that says its figures. THROWS for one with a field that is there and is not what a run writes: the board says why, and never breaks on it. PURE. */
function parseServed(text: string): CompileCacheStatus {
  const status = parseStatus(text);
  if (status.endedAt !== undefined && Number.isNaN(Date.parse(status.endedAt))) throw new Error("its endedAt is not a date");
  const broken = (["removed", "left", "waiting"] as const).find((name) => status[name] !== undefined && !isFigure(status[name]));
  if (broken !== undefined) throw new Error(`its ${broken} figure is not a count of entries and bytes`);
  if (status.lastSetAside !== undefined && !isSetAside(status.lastSetAside)) throw new Error("its lastSetAside is not a folder, a date and a size");
  return status;
}

/** Whether `value` holds a count of entries and of bytes. PURE. */
function isFigure(value: unknown): boolean {
  const figure = value as Partial<Figure> | null;
  return Number.isFinite(figure?.entries) && Number.isFinite(figure?.bytes);
}

/** Whether `value` holds a folder's name, a date and a size. PURE. */
function isSetAside(value: unknown): boolean {
  const aside = value as Partial<LastSetAside> | null;
  return typeof aside?.folder === "string" && typeof aside.at === "string" && !Number.isNaN(Date.parse(aside.at)) && Number.isFinite(aside.indexBytes);
}

/** The status `text` holds. THROWS for text that is none. PURE. */
function parseStatus(text: string): CompileCacheStatus {
  const parsed = JSON.parse(text) as CompileCacheStatus;
  if (Number.isNaN(Date.parse(parsed?.firstRunAt))) throw new TypeError("it has no firstRunAt date");
  return parsed;
}

/** The status at `path`, or null when there is none that can be read: the pile is then dated from this run, which keeps more and never less. */
export function readStatus(path: string): CompileCacheStatus | null {
  try {
    return parseStatus(readFileSync(path, "utf8"));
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

async function isPresent(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
