/**
 * The sandbox of a builder's commands, made with `bwrap` (ADR 0031): an empty home, no credential, no network and one folder to write. Nothing of the disk is in it that is not named here, so
 * the repository's history, the other arm's folder, the held-out tests and the host's logins are not there to be read.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { singleQuoted } from "../../lib/text/single-quoted.ts";
import type { Launch, Programs, Toolchain, Wall } from "./run.types.ts";

const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/alternatives", "/etc/ld.so.cache", "/etc/passwd", "/etc/group", "/etc/nsswitch.conf", "/etc/localtime"];
/** What a program needs to reach a registry, given to the dependency install alone. */
const NETWORK = ["/etc/resolv.conf", "/etc/hosts", "/etc/ssl", "/etc/ca-certificates", "/etc/pki", "/run/systemd/resolve"];
/** A sandbox with no network still has its own loopback, which a test finds by the name `localhost`. The host's own names are not given to it. */
const LOOPBACK_NAMES = fileURLToPath(new URL("loopback-hosts", import.meta.url));
const PACKAGE_MANAGERS = ["pnpm", "npm", "yarn"];
/** `bwrap` by its whole path: a live builder's shell commands start outside the sandbox, where no name is looked up on a `PATH`. */
export const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"].find((path) => existsSync(path)) ?? "bwrap";

const readOnly = (flag: string, paths: readonly string[]): string[] => paths.flatMap((path) => [flag, path, path]);

/** The `bwrap` arguments that run `command` in `wall`. PURE. */
export const walled = (wall: Wall, command: readonly string[]): string[] => [...wallArguments(wall), "--chdir", wall.cwd, "--", ...command];

/** The `bwrap` arguments that make `wall`, short of the folder it starts in and the command. PURE. */
function wallArguments(wall: Wall): string[] {
  const { writable, readable, environment, network = false } = wall;
  return [
    "--die-with-parent", "--unshare-all", ...(network ? ["--share-net"] : []), "--clearenv",
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
    ...readOnly("--ro-bind-try", network ? [...SYSTEM, ...NETWORK] : SYSTEM),
    ...(network ? [] : ["--ro-bind", LOOPBACK_NAMES, "/etc/hosts"]),
    ...readOnly("--ro-bind", readable),
    "--bind", writable, writable,
    ...Object.entries(environment).flatMap(([name, value]) => ["--setenv", name, value]),
  ];
}

/**
 * What starts `command` in `wall`, for at most `timeoutMs`.
 * @param wall the sandbox
 * @param command the program and its arguments, as the sandbox finds them
 * @param timeoutMs the most it may run
 */
export const inWall = (wall: Wall, command: readonly string[], timeoutMs: number): Launch => ({ program: BWRAP, args: walled(wall, command), cwd: wall.writable, env: {}, timeoutMs });

/**
 * A script that runs its one argument in `wall`: what `CLAUDE_CODE_SHELL_PREFIX` names for a live builder. PURE.
 * @param wall the sandbox
 * @param scratch a folder of the host's, which the sandbox sees as an empty one of its own, so nothing written there reaches the host
 */
export function wallScript(wall: Wall, scratch: string): string {
  const words = [...wallArguments(wall), "--chdir", wall.cwd, "--tmpfs", scratch].map(singleQuoted).join(" ");
  return `#!/bin/bash\nexec ${BWRAP} ${words} -- /bin/bash -c "$1" < /dev/null\n`;
}

/** Why this host can make no sandbox, or null when it can. */
export function wallRefusal(): string | null {
  const probe = spawnSync(BWRAP, ["--unshare-all", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"], { encoding: "utf8" });
  if (probe.status === 0) return null;
  const [said] = (probe.stderr ?? "").trim().split("\n", 1);
  return `bwrap cannot make a sandbox on this host (${said || probe.error?.message || "it did not run"})`;
}

/**
 * Node and the package managers of the host, read-only, with corepack's downloads: a sandbox with no network runs the repository's own scripts with them.
 * @param environment the host's environment
 * @param hidden the folders no sandbox may read: the host's home and the board's state directory. A folder that holds one of them is never bound.
 * @param node the Node that runs this command
 */
export function toolchainOf(environment: Readonly<Record<string, string | undefined>>, hidden: readonly string[], node = process.execPath): Toolchain {
  const realNode = realpathSync(node);
  const programs: Programs = { readable: new Set([nodeFolder(realNode, hidden)]), path: new Set([dirname(realNode)]), hidden };
  const managers = packageManagersOn((environment.PATH ?? "").split(delimiter).filter(Boolean));
  for (const found of managers) addProgram(found, programs);
  return withCorepack(programs, environment.COREPACK_HOME ?? join(homedir(), ".cache", "node", "corepack"));
}

/** The folder of Node's installation, or its `bin` alone where the installation of `node` holds one of the `hidden` folders. */
function nodeFolder(node: string, hidden: readonly string[]): string {
  const prefix = dirname(dirname(node));
  return isHoldingHidden(prefix, hidden) ? dirname(node) : prefix;
}

const isHoldingHidden = (folder: string, hidden: readonly string[]): boolean => hidden.some((each) => isInside(each, folder));

const isInside = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}${sep}`);

/** Each package manager found on the folders of `path`. */
function packageManagersOn(path: readonly string[]): string[] {
  return PACKAGE_MANAGERS.flatMap((name) => path.map((folder) => join(folder, name)).find((candidate) => existsSync(candidate)) ?? []);
}

/** Adds to `programs` the program `found` on the host's `PATH`: its folder, and the folder its link leads to unless one already read holds it. */
function addProgram(found: string, programs: Programs): void {
  const folders = [dirname(found), dirname(realpathSync(found))];
  for (const folder of folders) {
    const isRead = [...programs.readable, "/usr"].some((known) => isInside(folder, known));
    if (!isRead && !isHoldingHidden(folder, programs.hidden)) programs.readable.add(folder);
  }
  programs.path.add(folders[0]);
}

/** The toolchain of the `readable` folders and the `path`, with the package managers that `corepack` downloaded where there are any. */
function withCorepack({ readable, path }: Programs, corepack: string): Toolchain {
  const hasCorepack = existsSync(corepack);
  return {
    readable: hasCorepack ? [...readable, corepack] : [...readable],
    path: [...path, "/usr/local/bin", "/usr/bin", "/bin"],
    environment: hasCorepack ? { COREPACK_HOME: corepack } : {},
  };
}
