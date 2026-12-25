/**
 * module: the `node` the shipped units start, put where they look for it when the host has none there (HEY-35)
 *
 * EVERY UNIT THAT RUNS THE TOOL'S OWN CODE STARTS `%h/.local/bin/node` (#4388), and the shipped scripts call a bare `node` on a `PATH` that leads with `binDir`. Nothing ever put one there: the first
 * agents host had it by hand. On a host whose node came from a version manager, the install wrote every unit, `host:check` read them current, and each one failed `203/EXEC`, the `/tmp` janitor
 * included.
 *
 * SO THE INSTALL LINKS THE NODE IT RUNS UNDER, which is one that strips types, or it could not be running. A node that is already there is the host's and is left alone; a link whose target is gone
 * (the version manager removed that node) is made again.
 */
import { accessSync, constants, lstatSync, mkdirSync, renameSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { homeHostConfig } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";

export type UnitNodeDeps = { host?: HostConfig, node?: string, out?: (line: string) => void };

/** Where the units look: what `ExecStart` names under `home` (systemd's `%h`), and `binDir`, which their `PATH` leads with. */
export const unitNodePaths = ({ home, binDir }: Pick<HostConfig, "home" | "binDir">): string[] => [...new Set([join(home, ".local", "bin", "node"), join(binDir, "node")])];

/**
 * A link to `node` at every path the units of `host` look at, each said through `out`. THROWS when something is there that cannot be run: it is not ours to replace, and units that cannot start
 * must not read as installed.
 * @returns the links it made
 */
export function installUnitNode({ host = homeHostConfig(), node = process.execPath, out = (line) => process.stdout.write(line) }: UnitNodeDeps = {}): string[] {
  const unmet = unitNodePaths(host).filter((path) => !runnable(path));
  for (const path of unmet) linkNode(node, path, out);
  return unmet;
}

/** `node` linked at `path`, which holds nothing that can be run, and said through `out`; THROWS when what it holds is not a link to nothing. */
function linkNode(node: string, path: string, out: (line: string) => void): void {
  if (occupied(path)) throw new Error(`${path} is there and cannot be run, so the units that start it cannot either; move it aside and install again`);
  replaceWithLink(node, path);
  out(`installed ${path} -> ${node}, which the units start\n`);
}

/** Whether systemd can start what is at `path`: a file, or a link to one, that may be executed. */
export function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Something other than a link to nothing is at `path`. */
function occupied(path: string): boolean {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  return entry !== undefined && (!entry.isSymbolicLink() || statSync(path, { throwIfNoEntry: false }) !== undefined);
}

/** `path` made a link to `target` by a rename, so a unit that starts meanwhile finds the old entry or the new one. */
function replaceWithLink(target: string, path: string): void {
  const next = `${path}.next-${process.pid}`;
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(target, next);
  renameSync(next, path);
}
