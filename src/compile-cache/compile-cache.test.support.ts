// @ts-check
/**
 * The temporary cache folder and atomaut home the compile-cache janitor's cases run over (HEY-320): none touches the real cache or the real home.
 * @module
 */
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";
import { runCommand, type CommandDeps } from "./command.ts";
import { type NodesInUse } from "./nodes-in-use.ts";
import { statusPath } from "./status.ts";

export const UID = 1000;
export const DAY = 24 * 60 * 60 * 1000;
/** A run's "now" is well ahead of the machine's clock, so every folder made here was created before it, and ages are set from it. */
export const NOW = Date.now() + 100 * DAY;
export const USED = "v24.21.0-x64-964aae3f-1000";
export const UNUSED = "v22.22.1-x64-9ac5647c-1000";
export const NODES: NodesInUse = { versions: new Set(["24.21.0"]), unsure: [] };

export type Host = { home: string; root: string; deps: CommandDeps; pauses: number[] };

export function host(extra: Partial<CommandDeps> = {}): Host {
  const home = temporaryDirectoryForFile("compile-cache-");
  const root = join(home, ".cache", "node-compile-cache");
  mkdirSync(root, { recursive: true });
  const pauses: number[] = [];
  const clock = { at: NOW };
  const deps: CommandDeps = {
    env: {}, home, uid: UID, nodes: () => NODES, now: () => clock.at, pause: (ms) => { pauses.push(ms); clock.at += ms; }, pressure: () => null, mountInfo: () => null,
    ...extra,
  };
  return { home, root, deps, pauses };
}

export function folder(root: string, name: string, { entries, written = 30 }: { entries: Record<string, number>; written?: number }): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [entry, days] of Object.entries(entries)) aged(join(dir, entry), days);
  utimesSync(dir, new Date(NOW - written * DAY), new Date(NOW - written * DAY));
  return dir;
}

/** Writes `path`, last written `written` and last read `read` days before the run. */
export function aged(path: string, written: number, read: number = written): string {
  writeFileSync(path, "code");
  utimesSync(path, new Date(NOW - read * DAY), new Date(NOW - written * DAY));
  return path;
}

export const status = (at: Host) => JSON.parse(readFileSync(statusPath({}, at.home), "utf8"));
/** The host's first run was long after every entry and folder here were written and made, unless a case says otherwise: nothing is the pile, for the host `at`. */
export const noPile = (at: Host) => { mkdirSync(join(at.home, ".atomaut"), { recursive: true }); writeFileSync(statusPath({}, at.home), JSON.stringify({ firstRunAt: new Date(NOW - 1000 * DAY).toISOString() })); };
export const timer = (at: Host) => runCommand(["--timer"], at.deps);
