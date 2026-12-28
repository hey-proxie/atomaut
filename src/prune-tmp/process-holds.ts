/**
 * What the running processes name: their open files, working directories, command lines, environments and bound sockets, read so that a path a process holds is never removed.
 */
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { UUID } from "./family-names.ts";

/** The NUL byte that separates the arguments and variables a `/proc` file holds. */
const NUL = String.fromCodePoint(0);

/**
 * Every string a running process could be naming a path in: its open fds, its cwd, its argv and its
 * environment. Returns `"unknown"` when `/proc` itself cannot be listed, because "no process holds
 * anything" and "I could not look" must not be the same answer.
 *
 * A process that disappears mid-read, or belongs to another user, contributes nothing and is not an
 * error -- that is the ordinary case on a shared host, not a failure to look.
 *
 * `cwd` and `exe` are read too: a daemon started as `./server` from `/tmp/x` that then moved away is still running that file.
 * A table that cannot be read is "I could not look", not "no socket is bound": the same answer as an unlistable /proc.
 *
 * @param procRoot the process table to read, `/proc` by default
 * @returns string[] | "unknown"
 */
export function processStrings(procRoot: string = "/proc"): string[] | "unknown" {
  const pids = listedPids(procRoot);
  if (pids === "unknown") return "unknown";
  const strings: string[] = [];
  for (const pid of pids) strings.push(...stringsOfProcess(join(procRoot, pid)));
  return withBoundSockets(strings, procRoot);
}

function listedPids(procRoot: string): string[] | "unknown" {
  try {
    return readdirSync(procRoot).filter((entry) => /^\d+$/.test(entry));
  } catch {
    return "unknown";
  }
}

function stringsOfProcess(directory: string): string[] {
  return [
    ...procFileText(join(directory, "cmdline")),
    ...procFileText(join(directory, "environ")),
    ...linkTarget(join(directory, "cwd")),
    ...linkTarget(join(directory, "exe")),
    ...openFdTargets(join(directory, "fd")),
  ];
}

/**
 * A process file's text with its NUL separators read as spaces, as a list of one, or `[]` when it is gone or not ours.
 * @param file the process file to read
 * @returns string[]
 */
function procFileText(file: string): string[] {
  try {
    return [readFileSync(file, "utf8").replaceAll(NUL, " ")];
  } catch {
    return [];
  }
}

/**
 * The target of a link, as a list of one, or `[]` when it is gone or not ours.
 * @param link the link to read
 * @returns string[]
 */
function linkTarget(link: string): string[] {
  try {
    return [readlinkSync(link)];
  } catch {
    return [];
  }
}

function withBoundSockets(strings: string[], procRoot: string): string[] | "unknown" {
  const sockets = boundSocketPaths(join(procRoot, "net", "unix"));
  if (sockets === "unknown") return "unknown";
  strings.push(...sockets);
  return strings;
}

/**
 * The filesystem paths a unix socket is bound to, from `/proc/net/unix` (its last column, after the seven the kernel always prints). A LISTENING SOCKET IS NOT
 * A PATH IN ANY PROCESS'S FD LIST (`readlink` of its fd reads `socket:[inode]`), so a server whose socket sits in `/tmp/qs-AbC123/s` or `/tmp/codex-daemon-1000/<hash>`
 * names that directory nowhere the other four reads look, and an age check alone would remove the directory from under it and leave a live server nobody can reach.
 * `"unknown"` when the table cannot be read: with no table, a directory holding a live socket reads as unheld, and the age check alone would remove it.
 * @param table the socket table, `/proc/net/unix`
 * @returns string[] | "unknown"
 */
function boundSocketPaths(table: string): string[] | "unknown" {
  try {
    return readFileSync(table, "utf8").split("\n").slice(1).map((line) => line.trim().split(/\s+/, 8)[7]).filter((path): path is string => path !== undefined && path.startsWith("/"));
  } catch {
    return "unknown";
  }
}

/**
 * Where every open fd of one process points. `[]` when the directory is gone or not ours.
 * @param fdDirectory the process's fd directory
 * @returns string[]
 */
function openFdTargets(fdDirectory: string): string[] {
  const targets: string[] = [];
  for (const entry of fdNames(fdDirectory)) targets.push(...linkTarget(join(fdDirectory, entry)));
  return targets;
}

/**
 * The names of a process's fd directory, or `[]` when it is gone or not ours.
 * @param fdDirectory the process's fd directory
 * @returns string[]
 */
function fdNames(fdDirectory: string): string[] {
  try {
    return readdirSync(fdDirectory);
  } catch {
    return [];
  }
}

/**
 * The classified entries any running process names, as ABSOLUTE paths of the entries themselves.
 *
 * SUBSTRING, NOT PREFIX, and deliberately the conservative direction. An fd or a cwd is a resolved path
 * and a prefix test would do; an argv or an environment is arbitrary text that may carry the path as
 * `--out=/tmp/rv-2087-x/a` or inside a whole shell script. A substring match therefore refuses MORE than
 * it must -- a process merely mentioning a path holds it, by this reading -- and every extra refusal is a
 * path left on disk, which is the side this file errs towards.
 *
 * The sweep's own process is included on purpose: its environment carries `CLAUDE_CODE_SESSION_ID`, and
 * refusing the scratchpad it is standing in is the point rather than an accident.
 *
 * The match must end at a path boundary, since `/tmp/rv-21` must not be held by a process naming `/tmp/rv-210`.
 * @param entryPaths absolute paths to test
 * @param strings what `processStrings` read
 */
export function heldEntries(entryPaths: string[], strings: string[] | "unknown"): Set<string> | "unknown" {
  if (strings === "unknown") return "unknown";
  const held: Set<string> = new Set();
  for (const path of entryPaths) {
    if (strings.some((text) => text.includes(path) && isBoundedAt(text, path))) held.add(path);
  }
  return held;
}

/**
 * Whether every occurrence of `path` in `text` ends at a path boundary rather than mid-name.
 * @param text the text a process names
 * @param path the path to find in it
 * @returns boolean
 */
function isBoundedAt(text: string, path: string): boolean {
  for (let at = text.indexOf(path); at !== -1; at = text.indexOf(path, at + 1)) {
    const next = text[at + path.length];
    if (next === undefined || next === "/" || !/[A-Za-z0-9._-]/.test(next)) return true;
  }
  return false;
}

/**
 * The sessions this very process must never sweep. `CLAUDE_CODE_SESSION_ID` is set in the environment of
 * every process a session spawns and carries the CURRENT uuid -- the one the session is writing -- where
 * the live `claude` process's own argv carries only the stale uuid it was resumed with.
 *
 * @param environment the process environment
 * @returns Set<string>
 */
export function selfSessions(environment: NodeJS.ProcessEnv): Set<string> {
  const own = environment.CLAUDE_CODE_SESSION_ID;
  return new Set(own !== undefined && UUID.test(own) ? [own] : []);
}
