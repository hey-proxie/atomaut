// @ts-check
/**
 * The Node versions this host runs or has installed, which is what keeps a cache folder from going whole (HEY-320).
 * @module
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import type { Found, InstalledPlace, NodeSearch, NodesInUse, PathLister } from "./nodes-in-use.types.ts";

/** How long one Node may take to say its version. */
export const VERSION_TIMEOUT_MS = 5_000;

const NODE_NAME = "node";

/** Where an installed `node` is looked for, besides every directory on `PATH`: THE ONE LIST. Each answers the candidate paths it names for a home. */
const INSTALLED_PLACES: readonly InstalledPlace[] = [
  (home) => [join(home, ".local", "bin", NODE_NAME)],
  (home) => entriesOf(join(home, ".nvm", "versions", "node")).map((version) => join(home, ".nvm", "versions", "node", version, "bin", NODE_NAME)),
  (home) => unitNodes(join(home, ".config", "systemd", "user"), home),
];

const askVersion = (path: string): string => execFileSync(path, ["--version"], { encoding: "utf8", timeout: VERSION_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });

/** Every version the `search` finds, running under its `/proc` or installed for its home. */
export function nodesInUse(search: NodeSearch): NodesInUse {
  const { home, pathEnv, procRoot = "/proc", versionOf = askVersion } = search;
  const found: Found = { versions: new Set(), unsure: [], asked: new Set(), versionOf };
  askEach(found, procRoot, () => runningNodes(procRoot));
  askEach(found, "the installed Nodes", () => installedNodes(home, pathEnv));
  return { versions: found.versions, unsure: found.unsure };
}

/** Asks each path `paths` answers for its version, into `found`; `what` names the place when it cannot be read. */
function askEach(found: Found, what: string, paths: PathLister): void {
  try {
    for (const path of paths()) ask(found, path);
  } catch (error) {
    found.unsure.push(`${what} could not be read: ${firstLine(error)}`);
  }
}

/** Puts the version of the Node at `path` into `found`, once for each file however many names it has. */
function ask(found: Found, path: string): void {
  try {
    addVersion(found, path);
  } catch (error) {
    noteSilence(found, path, error);
  }
}

/** Asks the file at `path` its version, unless `found` has asked it before. */
function addVersion(found: Found, path: string): void {
  const { dev, ino } = statSync(path);
  const file = `${dev}:${ino}`;
  if (!found.asked.has(file)) found.versions.add(found.versionOf(path).trim().replace(/^v/, ""));
  found.asked.add(file);
}

/** Nothing at `path` is a Node not installed, or a process that ended since it was listed; any other `error` leaves `found` unsure. */
function noteSilence(found: Found, path: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") found.unsure.push(`${path} did not say its version: ${firstLine(error)}`);
}

/** The `exe` links under `procRoot` of the processes that run a `node`. The link itself is asked, which works when an upgrade has deleted the file. */
function runningNodes(procRoot: string): string[] {
  return readdirSync(procRoot).filter((name) => /^\d+$/.test(name)).map((pid) => join(procRoot, pid, "exe")).filter(isNodeLink);
}

/** Whether the link `exe` points at a `node`. Another user's process, a kernel thread or one that has ended cannot be read, and none writes this user's cache. */
function isNodeLink(exe: string): boolean {
  try {
    return basename(readlinkSync(exe).replace(/ \(deleted\)$/, "")) === NODE_NAME;
  } catch {
    return false;
  }
}

/**
 * A `node` in each directory of `pathEnv`, and in each of the {@link INSTALLED_PLACES} of `home`.
 * @param home the home directory
 * @param pathEnvironment the PATH to search, as one string
 */
function installedNodes(home: string, pathEnvironment: string): string[] {
  const onPath = pathEnvironment.split(delimiter).filter(Boolean).map((directory) => join(directory, NODE_NAME));
  return [...onPath, ...INSTALLED_PLACES.flatMap((place) => place(home))];
}

/** Every `node` an `ExecStart=` of a user service in `unitDirectory` names, for `home`. */
function unitNodes(unitDirectory: string, home: string): string[] {
  return entriesOf(unitDirectory).filter((name) => name.endsWith(".service")).flatMap((name) => execStartNodes(textOf(join(unitDirectory, name)), home));
}

/** The text of the unit at `path`; nothing for a link that leads nowhere, which starts no program. */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** The names in `directory`, none when it is not there. */
function entriesOf(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** The absolute paths named `node` on the `ExecStart=` lines of `unitText`, `%h` read as `home`. PURE. */
export function execStartNodes(unitText: string, home: string): string[] {
  return unitText.split("\n").filter((line) => /^\s*ExecStart=/.test(line))
    .flatMap((line) => line.slice(line.indexOf("=") + 1).split(/\s+/))
    .map((word) => word.replace(/^[-@+!:|]+/, "").replaceAll(/^["']|["']$/g, "").split("%h").join(home))
    .filter((word) => word.startsWith("/") && basename(word) === NODE_NAME);
}

const firstLine = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0]!;
