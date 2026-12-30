/**
 * THE AFTER-CRASH UNIT (a11ign#5127): the agents host recovers from a hard crash by itself.
 *
 * On 2026-10-11 18:05:24Z the host went down with no shutdown lines. Afterwards the primary checkout's `project.json` was 0 bytes (every tick crashed
 * `ProjectDeclarationRefusal`), the tool checkout's `.git` had 16 empty files, and every agent pane was dead. The chairman repaired it by hand in about
 * 20 minutes; this module is that repair, run by `a11ign-crash-recover.service` when the host starts.
 *
 * THIS FILE DOES NOT IMPORT `host-config.ts` OR `project-config.ts` AT THE TOP, and reads `host.json` as plain JSON: a recovery that needs the
 * declarations it exists to restore would crash on exactly the boot it was written for. `seat-launch.ts` and `worker-profile.ts` (launch flags) are imported
 * by `resumeFlags`' default, which runs only after the files are back.
 */

import { execFileSync } from "node:child_process";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { herdrRun } from "./agents/herdr-agents.ts";
import type { GitReading, HostFile, HostStateOptions, Ports, SessionRoster, StatePortsOptions, UnitSpawner } from "./crash-recover.types.ts";
import { UNCLEAN_MARK } from "./crash-recover/boot-detection.ts";
import { withLaunchFlags } from "./crash-recover/launch-flags.ts";
import type { LaunchProfile } from "./crash-recover/pane-plan.types.ts";
import { recover } from "./crash-recover/recovery.ts";
import { lastTurnProfiles } from "./crash-recover/turn-profiles.ts";
import { recordFailures } from "./failures/failure-ledger.ts";
import { sandboxGitEnvironment } from "./lib/git-environment.ts";
import { assertServiceManagerAllowed } from "./plugins/programs/service-manager-under-tests.ts";

export { emptyGitFiles, moveAside, repairGit, restoreTruncated, truncatedTracked } from "./crash-recover/git-repair.ts";
export type { Git, GitRepair } from "./crash-recover/git-repair.types.ts";
export { planPaneActions, resumeCommand } from "./crash-recover/pane-plan.ts";
export type { HerdrAgent, LaunchProfile, PaneAction } from "./crash-recover/pane-plan.types.ts";

export const HARD_CRASH_CLASS = "host-hard-crash";

const PSTORE_DIR = "/var/lib/systemd/pstore";

/**
 * The default host path is the home checkout's, resolved here and only as a path (never parsed as a declaration), so the import stays out of the
 * top of the file: the boot this runs on may not have the declarations yet.
 */
export async function main(): Promise<number> {
  const home = homedir();
  const { HOST_DECLARATION, resolveHomeCheckout } = await import("./project/project-config.ts");
  const host = readJson<HostFile>(process.env.ATOMAUT_HOST ?? join(resolveHomeCheckout(), HOST_DECLARATION), {});
  if (!isCrashRecoverEnabled(host)) { process.stderr.write("crash-recover: host.crashRecover is false; nothing done\n"); return 0; }
  const ports = await realPorts(host, home);
  const report = await recover(withLaunchFlags(ports, host.tool ?? ""));
  process.stderr.write(`crash-recover: ${JSON.stringify({ ...report, detection: report.detection.reasons })}\n`);
  return 0;
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function realPorts(host: HostFile, home: string): Promise<Ports> {
  const stateDirectory = await recoveryStateDirectory(host, home);
  return {
    ...sensorPorts(host),
    ...statePorts({ home, stateDir: stateDirectory }),
    ...herdrPorts({ host, stateDir: stateDirectory }),
    ...actionPorts({ host, stateDir: stateDirectory }),
  };
}

function sensorPorts(host: HostFile): Pick<Ports, "now" | "pstoreIds" | "readPstore" | "journalText" | "git" | "checkouts"> {
  return {
    now: () => Date.now(),
    pstoreIds: listPstoreIds,
    readPstore: readPstoreText,
    journalText: () => journalOrEmpty(["--user", "-b", "-1", "--no-pager", "-n", "200"]) + journalOrEmpty(["-b", "0", "--no-pager", "-g", UNCLEAN_MARK]),
    git: realGit,
    checkouts: () => recoveredFolders(host),
  };
}

function statePorts({ home, stateDir }: StatePortsOptions): Pick<Ports, "asideDir" | "seenPath" | "readSeen" | "writeSeen"> {
  const seenPath = join(stateDir, "crash-recover-seen.json");
  return {
    asideDir: join(home, `crash-${new Date().toISOString().slice(0, 10)}`),
    seenPath,
    readSeen: () => readJson(seenPath, []),
    writeSeen: (seen) => {
      mkdirSync(stateDir, { recursive: true });
      writeFileAtomic(seenPath, `${JSON.stringify(seen)}\n`);
    },
  };
}

function herdrPorts({ host, stateDir }: HostStateOptions): Pick<Ports, "herdrAgents" | "herdr" | "seatProfiles" | "traced"> {
  const settings = host.projects?.[0]?.settings ?? primaryCheckout(host);
  return {
    herdrAgents: () => JSON.parse(herdrOrg(["agent", "list"])).result.agents,
    herdr: (arguments_) => {
      herdrOrg(arguments_);
    },
    seatProfiles: () => seatProfilesIn(settings),
    traced: () => tracedProfiles(stateDir),
  };
}

function actionPorts({ host, stateDir }: HostStateOptions): Pick<Ports, "prepare" | "flagsFor" | "hostPath" | "resetFailed" | "announce" | "fileIncident" | "wakeCeo" | "log"> {
  const tool = host.tool ?? "";
  const primary = primaryCheckout(host);
  return {
    ...launchPlaceholders(),
    resetFailed: resetFailedUnits,
    announce: (text) => runToolVerb(tool, primary, ["chairman:reply", text]),
    fileIncident: (title, body) => fileCrashIncident(stateDir, title, body),
    wakeCeo: (text) => wakeCeoThrough(tool, primary, text),
    log: (line) => process.stderr.write(`crash-recover: ${line}\n`),
  };
}

function launchPlaceholders(): Pick<Ports, "prepare" | "flagsFor" | "hostPath"> {
  return { prepare: async () => undefined, flagsFor: () => [], hostPath: () => undefined };
}

function primaryCheckout(host: HostFile): string {
  return host.projects?.[0]?.checkout ?? "";
}

function herdrOrg(arguments_: string[]) {
  return herdrRun(["--session", "org", ...arguments_], 320_000);
}

function journalOrEmpty(arguments_: string[]): string {
  try {
    return execFileSync("journalctl", arguments_, { encoding: "utf8", timeout: 60_000 });
  } catch {
    return "";
  }
}

function listPstoreIds(): string[] {
  try {
    return readdirSync(PSTORE_DIR).filter((n) => /^\d+$/.test(n));
  } catch {
    return [];
  }
}

function readPstoreText(id: string): string {
  try {
    return readFileSync(join(PSTORE_DIR, id, "dmesg.txt"), "utf8");
  } catch {
    return "";
  }
}

function seatProfilesIn(settings: string): Map<string, LaunchProfile> {
  const roster = readJson<SessionRoster>(join(settings, ".agent-org/roles/sessions.json"), {});
  return new Map((roster.live ?? []).map((s) => [s.name, { model: s.model, effort: s.effort, autocompact: s.autocompact }]));
}

function tracedProfiles(stateDirectory: string): Map<string, LaunchProfile> {
  try {
    return lastTurnProfiles(readFileSync(join(stateDirectory, "trace/events.ndjson"), "utf8"));
  } catch {
    return new Map();
  }
}

/**
 * Clears the units systemd keeps as failed; a test run is refused before anything starts (HEY-373).
 * @param spawn what starts the program
 */
export function resetFailedUnits(spawn: UnitSpawner = execFileSync): void {
  assertServiceManagerAllowed("systemctl", ["--user", "reset-failed"]);
  spawn("systemctl", ["--user", "reset-failed"], { timeout: 30_000 });
}

function fileCrashIncident(stateDirectory: string, title: string, body: string): void {
  mkdirSync(stateDirectory, { recursive: true });
  writeFileAtomic(join(stateDirectory, `crash-incident-${Date.now()}.txt`), `${title}\n\n${body}\n`);
  recordFailures({ logPath: join(stateDirectory, "failure-ledger"), events: [{ classKey: HARD_CRASH_CLASS, ref: title }], now: Date.now() });
}

/**
 * The org's state directory, resolved from the `host` this run already read, so the strict reader does not parse the declaration a second time.
 * Imported when called, for the reason `main` gives. `home` is where a host with no `stateDir` keeps it.
 */
export async function recoveryStateDirectory(host: HostFile, home: string): Promise<string> {
  const { stateEntryPath } = await import("./host/host-config.ts");
  return stateEntryPath("", { host, home });
}

/**
 * Orders `ceo` to act on `text` through the `tool`'s own `prompt:session`, run in `cwd`. Throws when it was not sent (a busy `ceo`, or one out of usage
 * allowance): nothing holds such an order, so the recovery logs the failure.
 */
export function wakeCeoThrough(tool: string, cwd: string, text: string): void {
  runToolVerb(tool, cwd, ["prompt:session", "ceo", text, "--needs-decision"]);
}

/**
 * One command of the tool at `tool`, its name and arguments in `arguments_`, run in `cwd`. Throws when it exits other than 0.
 * @param tool the folder of the tool
 * @param cwd the folder the command runs in
 * @param arguments_ the command's arguments
 */
function runToolVerb(tool: string, cwd: string, arguments_: string[]): void {
  execFileSync("node", [join(tool, "src/bin.ts"), ...arguments_], { cwd, timeout: 120_000 });
}

/**
 * The git folders a crash recovery repairs, from `host`: the primary checkout, its settings folder when the host keeps it apart (HEY-2: it holds
 * `project.json`, the file the 2026-10-11 crash left at 0 bytes), the tool, and the declared clones (HEY-400: an old tool checkout stays one after `tool` moves to the installed link), each once.
 */
export function recoveredFolders(host: HostFile): string[] {
  const project = host.projects?.[0];
  return [...new Set([project?.checkout, project?.settings, host.tool, ...Object.values(host.clones ?? {})])].filter((folder): folder is string => Boolean(folder));
}

/**
 * Write `text` to `path` so a crash leaves the OLD file or the NEW one and never an empty one: temp file in the same directory (a rename never crosses
 * a filesystem), fsync, rename, then fsync the directory so the rename itself survives. The 0-byte `project.json` of 2026-10-11 was a plain
 * `writeFileSync` that the kernel had truncated and not yet filled.
 * @param path the file to replace
 * @param text the whole new content of `path`
 */
export function writeFileAtomic(path: string, text: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeAndSync(temporary, text);
  renameSync(temporary, path);
  syncDirectory(dirname(path));
}

function writeAndSync(path: string, text: string): void {
  const fd = openSync(path, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(path: string): void {
  const directory = openSync(path, "r");
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

function realGit(cwd: string, arguments_: string[]): GitReading {
  try {
    return { ok: true, out: execFileSync("git", arguments_, { cwd, encoding: "utf8", timeout: 300_000, env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }) };
  } catch (error) {
    return { ok: false, out: String((error as Error).message) };
  }
}

/**
 * `host.crashRecover` is ON when absent: the flag is the off switch, so a host that never wrote it is protected.
 * @param host the host declaration as read, with the `crashRecover` flag
 */
export function isCrashRecoverEnabled(host: HostFile): boolean {
  return host.crashRecover !== false;
}
