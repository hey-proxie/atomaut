/**
 * What keeps a run of the tests from acting on this host (HEY-439). A fault can break the very code that keeps a test inside its own folder, so a run does not rely on that code.
 * Where bubblewrap can make one, a run is in a sandbox: everything is read-only but its copy and a temporary folder of its own, it has no network, and `/run`, where the sockets of the user's manager
 * and of other programs are, is empty. Everywhere it gets a stand-in that refuses to start a unit, and no variable that leads out: not the manager's, not the ssh agent's, none that signs `gh` in, and none of the tool's that
 * names a path. It is also told where the person's corepack cache and pnpm home are, which its own `HOME` would hide, and to fetch no package manager and not to check the install (HEY-505), so that `pnpm` runs with no network.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";

import { attemptAsync } from "../../lib/attempt.ts";
import { borrowedObjectsOf } from "../copies/copy-repository.ts";
import type { Fault } from "../index.types.ts";
import type { Isolated } from "../index/copies.types.ts";

const WAYS_OUT = ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "SSH_AUTH_SOCK"];
/** HEY-661: what signs `gh` in. A copy names its checkout's `origin`, so with no sandbox, and so with the network, a run that kept one could write to that repository. */
const SIGN_INS = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_CONFIG_DIR", "HERDR_WORKSPACE_ID", "ATOMAUT_GH_ROLE"];
const TOOL_PREFIX = /^(ATOMAUT|AGENT_ORG)_/;
const NAMES_A_PATH = /(^|[:=])[/~]/;
const STAND_IN = '#!/bin/sh\necho "atomaut break-check: a run of the tests starts no unit" >&2\nexit 1\n';
const RUNNABLE = 0o755;
/** HEY-661: a `/proc` of the sandbox's own pid namespace lists no lock whose taker has ended, as `flock`'s has, so the host's list is bound over it. `-try`: a system may have none. */
const HOST_LOCKS = ["--ro-bind-try", "/proc/locks", "/proc/locks"];
const CLOSED = ["--die-with-parent", "--unshare-pid", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...HOST_LOCKS, "--tmpfs", "/tmp", "--tmpfs", "/run"];
const SANDBOX_HOME = "/tmp/home";
/** Newer pnpm checks the install before `exec`, finds another store under the run's `HOME` and installs again, which needs the network and writes into the copy. pnpm 12 reads the first name (HEY-111) and pnpm 10 the second. */
const NO_INSTALL_CHECK = ["pnpm_config_verify_deps_before_run=false", "npm_config_verify_deps_before_run=false"];
/** With no sandbox a copy has the network, and corepack would fetch a version it lacks into the person's own cache. */
const NO_FETCH = "COREPACK_ENABLE_NETWORK=0";
/** The changed files whose tests are not to be run with a fault where there is no sandbox: they install, update and manage this host, or start programs. */
const ACTS_ON_HOST = /^src\/(install\/|update|host-units)/;
const STARTS_PROGRAMS = /\bchild_process\b/;
const PYTHON_STARTS_PROGRAMS = /\bsubprocess\b|\bos\.(?:system|popen|exec\w*|spawn\w*)\b|\bmultiprocessing\b|\bpty\b/;

/** Whether bubblewrap can make the sandbox here. */
export async function canSandbox(): Promise<boolean> {
  const made = await attemptAsync(() => promisify(execFile)("bwrap", [...CLOSED, "true"]));
  return made.ok;
}

/** Make the folders of the job `job` under `directory`, and answer what its test command is started through: a sandbox of the checkout at `root` where `isSandboxed`, which starts in `folder` and reads what is `linked`, and the closed environment. */
export async function isolationOf({ directory, root, job, isSandboxed, folder, linked }: Isolated): Promise<string[]> {
  const standIns = await standInsIn(directory);
  const own = join(directory, `job-${job}`);
  const home = isSandboxed ? SANDBOX_HOME : join(own, "home");
  const temporary = isSandboxed ? "/tmp" : join(own, "tmp");
  await mkdir(join(own, "home"), { recursive: true });
  await mkdir(join(own, "tmp"), { recursive: true });
  const environment = ["env", ...closedEnvironment(process.env, home, temporary), `PATH=${standIns}${delimiter}${process.env.PATH}`];
  return isSandboxed ? [...sandboxOf({ directory, root, job, folder, linked }, await borrowedObjectsOf(join(directory, `copy-${job}`))), ...environment] : environment;
}

/** The environment changes, as `env` takes them, that close the ways out of `environment` and give a run `home` and `temporary`. PURE. */
export function closedEnvironment(environment: NodeJS.ProcessEnv, home: string, temporary: string): string[] {
  const named = Object.entries(environment).filter(([name, value]) => value !== undefined && TOOL_PREFIX.test(name) && NAMES_A_PATH.test(value)).map(([name]) => name);
  const signedIn = SIGN_INS.filter((name) => environment[name] !== undefined);
  const unset = [...new Set([...WAYS_OUT, ...signedIn, ...named])].flatMap((name) => ["-u", name]);
  return [...unset, `HOME=${home}`, `TMPDIR=${temporary}`, `COREPACK_HOME=${corepackFolderOf(environment)}`, ...pnpmHomesOf(environment).map((folder) => `PNPM_HOME=${folder}`), NO_FETCH, ...NO_INSTALL_CHECK];
}

/** The folder corepack keeps what it fetched in, for a process with `environment`, by corepack's own order: its `COREPACK_HOME`, else under `XDG_CACHE_HOME`, else under `HOME`. */
function corepackFolderOf(environment: NodeJS.ProcessEnv): string {
  const { COREPACK_HOME, XDG_CACHE_HOME, HOME = homedir() } = environment;
  const cache = XDG_CACHE_HOME ?? join(HOME, ".cache");
  return resolve(COREPACK_HOME ?? join(cache, "node", "corepack"));
}

/**
 * The folder a `pnpm` that corepack does not run keeps the versions it switched to in, for a process with `environment`, by pnpm's own order: its `PNPM_HOME`, else under `XDG_DATA_HOME`, else under `HOME`.
 * None where that folder is not there: a run could not make it.
 */
function pnpmHomesOf(environment: NodeJS.ProcessEnv): string[] {
  const { PNPM_HOME, XDG_DATA_HOME, HOME = homedir() } = environment;
  const data = process.platform === "darwin" ? join(HOME, "Library") : join(HOME, ".local", "share");
  const folder = resolve(PNPM_HOME ?? join(XDG_DATA_HOME ?? data, "pnpm"));
  return existsSync(folder) ? [folder] : [];
}

async function standInsIn(directory: string): Promise<string> {
  const standIns = join(directory, "stand-ins");
  const standIn = join(standIns, "systemd-run");
  await mkdir(standIns, { recursive: true });
  await writeOnce(standIn, STAND_IN);
  await chmod(standIn, RUNNABLE);
  return standIns;
}

/** Write `text` to `path` unless it is there: a further job's folders are made while runs that may read the stand-in are under way. */
async function writeOnce(path: string, text: string): Promise<void> {
  await attemptAsync(() => writeFile(path, text, { flag: "wx" }));
}

/** The sandbox of job `job`: its copy and its folder under `directory` can be written; what the copy links to, as `linked` names it in the checkout at `root`, the corepack cache, the pnpm home and `objects`, the checkout's git objects its repository borrows, can be read, even under `/tmp`. It starts in `folder`. */
function sandboxOf({ directory, root, job, folder, linked }: Readonly<Omit<Isolated, "isSandboxed">>, objects: string): string[] {
  const copy = join(directory, `copy-${job}`);
  const links = [...linked.packages, ...linked.paths].map((path) => join(root, path));
  const readable = [...links, objects, join(directory, "stand-ins"), corepackFolderOf(process.env), ...pnpmHomesOf(process.env)].flatMap((path) => ["--ro-bind-try", path, path]);
  const writable = [copy, join(directory, `job-${job}`)].flatMap((path) => ["--bind", path, path]);
  return ["bwrap", ...CLOSED, "--dir", SANDBOX_HOME, ...readable, ...writable, "--chdir", join(copy, folder), "--"];
}

/** Whether the `source` of `file` starts programs, in the words of its language. */
const isStartingPrograms = (file: string, source: string): boolean => (/\.pyw?$/.test(file) ? PYTHON_STARTS_PROGRAMS : STARTS_PROGRAMS).test(source);

/** The files of `faults` in the checkout at `root` that are left out where there is no sandbox. */
export async function unsafeWithoutSandbox(root: string, faults: readonly Fault[]): Promise<string[]> {
  const files = [...new Set(faults.map((fault) => fault.file))];
  const isUnsafe = await Promise.all(files.map(async (file) => ACTS_ON_HOST.test(file) || isStartingPrograms(file, await readFile(join(root, file), "utf8"))));
  return files.filter((_, at) => isUnsafe[at]);
}
