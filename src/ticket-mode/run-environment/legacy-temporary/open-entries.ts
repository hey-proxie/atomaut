// @ts-check
/** The entries of a directory that a running process holds open, stands in or listens on, as `/proc` tells it. */

import { readdir, readFile,readlink } from "node:fs/promises";
import { join,resolve, sep } from "node:path";

import type { OpenEntryNote } from "./open-entries.types.ts";

/** The names the processes of `procRoot` hold open, stand in, or listen on under `root`, as the entries' own names, or null when `/proc` cannot be listed ("nobody holds it" and "could not look" are not the same answer). */
export async function openEntriesOf(root: string, procRoot = "/proc"): Promise<Set<string> | null> {
  const pids = await pidsOf(procRoot);
  if (pids === null) return null;
  const prefix = `${resolve(root)}${sep}`;
  const held = new Set<string>();
  const note: OpenEntryNote = (target: string): void => { if (target.startsWith(prefix)) held.add(target.slice(prefix.length).split(sep)[0]); };
  for (const pid of pids) {
    await openNamesOfDirectory(join(procRoot, pid), note);
  }
  await boundSocketEntries(root, procRoot, note);
  return held;
}

async function pidsOf(procRoot: string): Promise<string[] | null> {
  try {
    const names = await readdir(procRoot);
    return names.filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
}

async function openNamesOfDirectory(directory: string, note: OpenEntryNote): Promise<void> {
  for (const link of ["cwd", "exe"]) {
    try { note(await readlink(join(directory, link))); } catch {
      // gone, or not ours to read
    }
  }
  const fds = await fdNamesOf(directory);
  for (const fd of fds) {
    try { note(await readlink(join(directory, "fd", fd))); } catch {
      // closed between the two calls
    }
  }
}

/**
 * The names of a process's open files, or none when the process is gone or not ours to read.
 * @param directory the process's directory in `/proc`
 */
async function fdNamesOf(directory: string): Promise<string[]> {
  try { return await readdir(join(directory, "fd")); } catch { return []; }
}

/**
 * The names under `root` that the unix sockets of `procRoot` are bound to: a listening socket is no path in anyone's fd table, and its directory is how its clients find it.
 * @param root the directory the sweep takes entries of
 * @param procRoot the `/proc` the unix sockets are read from
 * @param note the function each name under `root` is given to
 */
async function boundSocketEntries(root: string, procRoot: string, note: OpenEntryNote): Promise<void> {
  const table = await unixSocketTableOf(procRoot);
  if (table === null) return;
  for (const line of table.split("\n")) {
    const path = line.trim().split(/\s+/).at(-1);
    if (path !== undefined && path.startsWith(`${resolve(root)}${sep}`)) note(path);
  }
}

async function unixSocketTableOf(procRoot: string): Promise<string | null> {
  try {
    return await readFile(join(procRoot, "net", "unix"), "utf8");
  } catch {
    return null;
  }
}
