// @ts-check
/**
 * What the compile-cache janitor keeps in the atomaut home: its last run's figures, and the person's permission to clear the pile (HEY-320).
 * @module
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { agentOrgHome } from "../install/paths.ts";
import type { Env } from "../install/paths.types.ts";
import { type Figure } from "./figures.ts";

const PERMISSION_TEXT = "The compile-cache pile may be cleared on this host. `atomaut prune-compile-cache --hold-clearing` takes it back.\n";

/** The last run of the timer: what the next one reads to know whether to start. */
export type TimerPass = Readonly<{ endedAt: string; complete: boolean; removed: number }>;

/** The latest used folder that was set aside: its name before the rename, when, and the size its index had. */
export type LastSetAside = Readonly<{ folder: string; at: string; indexBytes: number }>;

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
  lastSetAside?: LastSetAside;
}>;

/** The status file as the board serves it (`GET /api/host`), with whether the pile may be cleared. */
export type CompileCacheRead = Readonly<{ clearingAllowed: boolean }> & (Readonly<{ kind: "absent" }> | Readonly<{ kind: "unreadable"; why: string }> | Readonly<{ kind: "status"; status: CompileCacheStatus }>);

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

/** What the board reads of the janitor in the atomaut home of `env` and `home`, asynchronously: the board's own loop answers with it. */
export async function readCompileCache(env: Env, home: string): Promise<CompileCacheRead> {
  const clearingAllowed = await access(clearingAllowedPath(env, home)).then(() => true, () => false);
  try {
    return { clearingAllowed, kind: "status", status: parseServed(await readFile(statusPath(env, home), "utf8")) };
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
  if (Number.isNaN(Date.parse(parsed?.firstRunAt))) throw new Error("it has no firstRunAt date");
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
