/**
 * THE AFTER-CRASH UNIT (a11ign#5127): the agents host recovers from a hard crash by itself.
 *
 * On 2026-10-11 18:05:24Z the host went down with no shutdown lines. Afterwards the primary checkout's `project.json` was 0 bytes (every tick crashed
 * `ProjectDeclarationRefusal`), the tool checkout's `.git` had 16 empty files, and every agent pane was dead. The chairman repaired it by hand in about
 * 20 minutes; this module is that repair, run by `a11ign-crash-recover.service` before the work-tick timer.
 *
 * THE ORDER IS THE DESIGN: files first, because everything below reads `project.json`; git second; panes third, because a resumed seat reads the files;
 * `reset-failed` fourth, so the tick units failed by the broken files start again; the announcement last, so it lists what was actually repaired.
 *
 * THIS FILE DOES NOT IMPORT `host-config.ts` OR `project-config.ts` AT THE TOP, and reads `host.json` as plain JSON: a recovery that needs the
 * declarations it exists to restore would crash on exactly the boot it was written for. `wake.ts` and `worker-profile.ts` (launch flags) are imported
 * by `resumeFlags`' default, which runs only after the files are back.
 */

import { execFileSync } from "node:child_process";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { recordFailures } from "./failure-ledger.ts";
import { herdrRun } from "./herdr-agents.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { attempt, attemptAsync } from "./lib/attempt.ts";
import { planPaneActions, resumeCommand, type HerdrAgent, type LaunchProfile, type PaneAction } from "./crash-recover/pane-plan.ts";
import { emptyGitFiles, moveAside, repairGit, restoreTruncated, truncatedTracked, type Git, type GitRepair } from "./crash-recover/git-repair.ts";

export { emptyGitFiles, moveAside, planPaneActions, repairGit, resumeCommand, restoreTruncated, truncatedTracked };
export type { Git, GitRepair, HerdrAgent, LaunchProfile, PaneAction };

export const HARD_CRASH_CLASS = "host-hard-crash";
const WEEK_MS = 7 * 24 * 3_600_000;
const UNCLEAN_MARK = "uncleanly shut down";
const DIAGNOSTIC_TAIL_LINES = 20;

export type Detection = { unclean: boolean; newPstore: string[]; reasons: string[] };

export type Ports = {
  now: () => number;
  pstoreIds: () => string[];
  readPstore: (id: string) => string;
  journalText: () => string;
  git: Git;
  checkouts: () => string[];
  asideDir: string;
  seenPath: string;
  readSeen: () => { id: string; at: number }[];
  writeSeen: (seen: { id: string; at: number }[]) => void;
  herdrAgents: () => HerdrAgent[];
  herdr: (args: string[]) => void;
  seatProfiles: () => Map<string, LaunchProfile>;
  traced: () => Map<string, LaunchProfile>;
  /** Loads what the launch flags need (`wake.ts` reads the declarations), so it runs AFTER the files are restored and never on a clean boot. */
  prepare: () => Promise<void>;
  flagsFor: (action: Extract<PaneAction, { kind: "resume" }>) => string[];
  /** The host declaration's path, which the resumed command names as `ATOMAUT_HOST` (#1484). Loaded with the launch flags, for the same reason. */
  hostPath: () => string | undefined;
  resetFailed: () => void;
  announce: (text: string) => void;
  fileIncident: (title: string, body: string) => void;
  wakeCeo: (text: string) => void;
  log: (line: string) => void;
};

export type Report = {
  detection: Detection; restored: string[]; git: GitRepair[]; resumed: string[]; closed: string[]; skipped: string[]; repeat: boolean; resetFailed: boolean;
};

const EMPTY_REPORT = (detection: Detection): Report => ({ detection, restored: [], git: [], resumed: [], closed: [], skipped: [], repeat: false, resetFailed: false });

const PSTORE_DIR = "/var/lib/systemd/pstore";

export type HostFile = { tool?: string; stateDir?: string; projects?: { checkout: string; settings?: string }[]; crashRecover?: boolean };

/**
 * The default host path is the home checkout's, resolved here and only as a path (never parsed as a declaration), so the import stays out of the
 * top of the file: the boot this runs on may not have the declarations yet.
 */
export async function main(): Promise<number> {
  const home = homedir();
  const { HOST_DECLARATION, resolveHomeCheckout } = await import("./project-config.ts");
  const host = readJson<HostFile>(process.env.ATOMAUT_HOST ?? join(resolveHomeCheckout(), HOST_DECLARATION), {});
  if (!crashRecoverEnabled(host)) { process.stderr.write("crash-recover: host.crashRecover is false; nothing done\n"); return 0; }
  const ports = await realPorts(host, home);
  const report = await recover(withLaunchFlags(ports, host.tool ?? ""));
  process.stderr.write(`crash-recover: ${JSON.stringify({ ...report, detection: report.detection.reasons })}\n`);
  return 0;
}

/**
 * Launch flags need `wake.ts`, which reads the declarations: imported only here, after the files are restored. The host path comes from `host-config.ts`, the resolver `spawnEnvironment` calls, for the same reason.
 * @param ports the ports the recovery runs on, with the launch flags and the host path added
 * @param tool the tool checkout whose modules are imported
 */
export function withLaunchFlags(ports: Ports, tool: string): Ports {
  let release: any;
  let profile: any;
  let hostConfig: any;
  return {
    ...ports,
    prepare: async () => {
      await import(pathToFileURL(join(tool, "src/wake.ts")).href);
      release = await import(pathToFileURL(join(tool, "src/wake/release-line-and-seats.ts")).href);
      profile = await import(pathToFileURL(join(tool, "src/worker-profile.ts")).href);
      hostConfig = await import(pathToFileURL(join(tool, "src/host-config.ts")).href);
    },
    hostPath: () => hostConfig.hostConfigPath(),
    flagsFor: (action) => {
      const launch = action.profile;
      if (action.role === "seat") return release.seatStartFlags({ model: launch.model, effort: launch.effort, autocompact: launch.autocompact });
      const model = launch.model ?? "sonnet";
      const window = /haiku/.test(model) ? profile.HAIKU_AUTOCOMPACT_WINDOW_TOKENS : profile.AUTOCOMPACT_WINDOW_TOKENS;
      return profile.agentArgs({ kind: "claude", model, effort: launch.effort ?? "high", autocompactWindow: window }, {});
    },
  };
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function realPorts(host: HostFile, home: string): Promise<Ports> {
  const stateDir = await recoveryStateDir(host, home);
  return {
    ...sensorPorts(host),
    ...statePorts({ home, stateDir }),
    ...herdrPorts({ host, stateDir }),
    ...actionPorts({ host, stateDir }),
  };
}

function sensorPorts(host: HostFile): Pick<Ports, "now" | "pstoreIds" | "readPstore" | "journalText" | "git" | "checkouts"> {
  return {
    now: () => Date.now(),
    pstoreIds: listPstoreIds,
    readPstore: readPstoreText,
    journalText: () => runOrEmpty("journalctl", ["--user", "-b", "-1", "--no-pager", "-n", "200"]) + runOrEmpty("journalctl", ["-b", "0", "--no-pager", "-g", UNCLEAN_MARK]),
    git: realGit,
    checkouts: () => recoveredFolders(host),
  };
}

function statePorts({ home, stateDir }: { home: string; stateDir: string }): Pick<Ports, "asideDir" | "seenPath" | "readSeen" | "writeSeen"> {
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

function herdrPorts({ host, stateDir }: { host: HostFile; stateDir: string }): Pick<Ports, "herdrAgents" | "herdr" | "seatProfiles" | "traced"> {
  const settings = host.projects?.[0]?.settings ?? primaryCheckout(host);
  return {
    herdrAgents: () => JSON.parse(herdrOrg(["agent", "list"])).result.agents,
    herdr: (args) => {
      herdrOrg(args);
    },
    seatProfiles: () => seatProfilesIn(settings),
    traced: () => tracedProfiles(stateDir),
  };
}

function actionPorts({ host, stateDir }: { host: HostFile; stateDir: string }): Pick<Ports, "prepare" | "flagsFor" | "hostPath" | "resetFailed" | "announce" | "fileIncident" | "wakeCeo" | "log"> {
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

function herdrOrg(args: string[]) {
  return herdrRun(["--session", "org", ...args], 320_000);
}

function runOrEmpty(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 60_000 });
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
  const roster = readJson<{ live?: ({ name: string } & LaunchProfile)[] }>(join(settings, ".agent-org/roles/sessions.json"), {});
  return new Map((roster.live ?? []).map((s) => [s.name, { model: s.model, effort: s.effort, autocompact: s.autocompact }]));
}

function tracedProfiles(stateDir: string): Map<string, LaunchProfile> {
  try {
    return lastTurnProfiles(readFileSync(join(stateDir, "trace/events.ndjson"), "utf8"));
  } catch {
    return new Map();
  }
}

function resetFailedUnits(): void {
  execFileSync("systemctl", ["--user", "reset-failed"], { timeout: 30_000 });
}

function fileCrashIncident(stateDir: string, title: string, body: string): void {
  mkdirSync(stateDir, { recursive: true });
  writeFileAtomic(join(stateDir, `crash-incident-${Date.now()}.txt`), `${title}\n\n${body}\n`);
  recordFailures({ logPath: join(stateDir, "failure-ledger"), events: [{ classKey: HARD_CRASH_CLASS, ref: title }], now: Date.now() });
}

/**
 * The org's state directory, resolved from the `host` this run already read, so the strict reader does not parse the declaration a second time.
 * Imported when called, for the reason `main` gives. `home` is where a host with no `stateDir` keeps it.
 */
export async function recoveryStateDir(host: HostFile, home: string): Promise<string> {
  const { stateEntryPath } = await import("./host-config.ts");
  return stateEntryPath("", { host, home });
}

/** `prompt:session`'s exit code for an order it queued, as `prompt-session.ts`'s `EXIT` names it: not imported, because importing it reads the host's declaration. */
const PROMPT_QUEUED = 2;

/**
 * Orders `ceo` to act on `text` through the `tool`'s own `prompt:session`, run in `cwd`. An order it queued is sent (HEY-79: a busy `ceo`, or one out of
 * usage allowance), since the tick delivers it, so that exit code is no failure.
 */
export function wakeCeoThrough(tool: string, cwd: string, text: string): void {
  try {
    runToolVerb(tool, cwd, ["prompt:session", "ceo", text, "--needs-decision"]);
  } catch (error) {
    if ((error as { status?: number }).status !== PROMPT_QUEUED) throw error;
  }
}

/** One command of the tool at `tool`, its name and arguments in `args`, run in `cwd`. Throws when it exits other than 0. */
function runToolVerb(tool: string, cwd: string, args: string[]): void {
  execFileSync("node", [join(tool, "src/bin.ts"), ...args], { cwd, timeout: 120_000 });
}

/**
 * The git folders a crash recovery repairs, from `host`: the primary checkout, its settings folder when the host keeps it apart (HEY-2: it holds
 * `project.json`, the file the 2026-10-11 crash left at 0 bytes), and the tool, each once.
 */
export function recoveredFolders(host: HostFile): string[] {
  const project = host.projects?.[0];
  return [...new Set([project?.checkout, project?.settings, host.tool])].filter((folder): folder is string => Boolean(folder));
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
  const dir = openSync(path, "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

/**
 * The last model/effort per transcript id, from the trace's `turn` events. A line that is not JSON is a torn write from the crash and is skipped.
 * @param ndjson the trace file's text, one JSON event per line
 */
export function lastTurnProfiles(ndjson: string): Map<string, LaunchProfile> {
  const last = new Map<string, LaunchProfile>();
  for (const line of ndjson.split("\n")) {
    if (!line.includes('"kind":"turn"')) continue;
    noteTurnProfile(line, last);
  }
  return last;
}

function noteTurnProfile(line: string, last: Map<string, LaunchProfile>): void {
  const turn = parseTurnLine(line);
  if (turn !== null && turn.transcript) last.set(turn.transcript, { model: turn.model, effort: turn.effort });
}

function parseTurnLine(line: string) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function realGit(cwd: string, args: string[]): { ok: boolean; out: string } {
  try {
    return { ok: true, out: execFileSync("git", args, { cwd, encoding: "utf8", timeout: 300_000, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }) };
  } catch (cause) {
    return { ok: false, out: String((cause as Error).message) };
  }
}

/**
 * `host.crashRecover` is ON when absent: the flag is the off switch, so a host that never wrote it is protected.
 * @param host the host declaration as read, with the `crashRecover` flag
 */
export function crashRecoverEnabled(host: HostFile): boolean {
  return host.crashRecover !== false;
}

/**
 * The boot-time procedure. An error in one step is logged and does not stop the next: a half repair that resumes the seats beats a clean abort.
 * @param ports the reads, writes and actions the procedure runs on
 */
export async function recover(ports: Ports): Promise<Report> {
  const report = EMPTY_REPORT(detectBoot(ports));
  if (!report.detection.unclean) { ports.log("clean boot: nothing to repair"); return report; }
  runStep(ports, "restore", () => restoreEveryCheckout(ports, report));
  runStep(ports, "git-repair", () => repairEveryCheckout(ports, report));
  await prepareLaunch(ports);
  runStep(ports, "panes", () => resumePanes(ports, report));
  runStep(ports, "reset-failed", () => (report.resetFailed = resetFailedUnitsDone(ports)));
  runStep(ports, "crashes", () => (report.repeat = flagCrashes(ports, report.detection)) && wakeRepeatCrash(ports));
  runStep(ports, "announce", () => ports.announce(announcement(report)));
  return report;
}

function detectBoot(ports: Ports): Detection {
  const seen = new Set(ports.readSeen().map(({ id }) => id));
  return detectUncleanBoot({ pstoreIds: ports.pstoreIds(), seen, journalText: ports.journalText() });
}

function runStep(ports: Ports, name: string, run: () => void): void {
  const done = attempt(run);
  if (!done.ok) ports.log(`${name} failed: ${String((done.error as Error).message).split("\n")[0]}`);
}

function restoreEveryCheckout(ports: Ports, report: Report): void {
  for (const c of ports.checkouts()) report.restored.push(...restoreTruncated(c, ports.git).map((p) => `${basename(c)}:${p}`));
}

function repairEveryCheckout(ports: Ports, report: Report): void {
  for (const c of ports.checkouts()) report.git.push(repairGit({ checkout: c, git: ports.git, aside: ports.asideDir }));
}

async function prepareLaunch(ports: Ports): Promise<void> {
  const prepared = await attemptAsync(() => ports.prepare());
  if (!prepared.ok) ports.log(`prepare failed: ${String((prepared.error as Error).message).split("\n")[0]}`);
}

function resetFailedUnitsDone(ports: Ports): boolean {
  ports.resetFailed();
  return true;
}

function wakeRepeatCrash(ports: Ports): void {
  ports.wakeCeo(REPEAT_CRASH_WAKE);
}

export function announcement(report: Report): string {
  const gitMoved = report.git.reduce((n, g) => n + g.moved, 0);
  return [
    `The agents host restarted after an unclean shutdown (${report.detection.reasons.join("; ")}).`,
    `Restored ${report.restored.length} truncated file(s); moved ${gitMoved} empty git file(s) aside${report.git.some((g) => g.fsck === "failed") ? " (fsck FAILED on some)" : ""}.`,
    `Resumed ${report.resumed.length} pane(s), closed ${report.closed.length} reviewer pane(s), could not resume ${report.skipped.length}.`,
    report.repeat ? "This is the second hard crash in seven days." : "",
  ].filter(Boolean).join("\n");
}

/**
 * A boot is unclean when journald says so OR a pstore record exists that no earlier boot recorded. Both, because the kernel can die before journald
 * writes anything (the 2026-10-11 journal ended mid-tick) and a clean-looking journal after a power cut is exactly the case pstore catches.
 * @param pstoreIds what the boot detection judges: the pstore records, the ones already handled, and the journal's word about the previous boot
 * @param pstoreIds.pstoreIds the entries of `/var/lib/systemd/pstore`
 * @param pstoreIds.seen `seen` -- the pstore records a previous run already handled
 * @param pstoreIds.journalText `journalText` -- the journal's text, searched for the unclean-shutdown mark
 */
export function detectUncleanBoot({ pstoreIds, seen, journalText }: { pstoreIds: string[]; seen: ReadonlySet<string>; journalText: string }): Detection {
  const newPstore = pstoreIds.filter((id) => !seen.has(id)).sort();
  const reasons = [
    ...(journalText.includes(UNCLEAN_MARK) ? ["journald: previous boot was uncleanly shut down"] : []),
    ...newPstore.map((id) => `pstore record ${id}`),
  ];
  return { unclean: reasons.length > 0, newPstore, reasons };
}

function resumePanes(ports: Ports, report: Report): void {
  const actions = planPaneActions({ agents: ports.herdrAgents(), seatProfiles: ports.seatProfiles(), traced: ports.traced() });
  for (const action of actions) {
    try {
      notePaneAction({ action, ports, report });
    } catch (cause) {
      report.skipped.push(`${action.name}: ${String((cause as Error).message).split("\n")[0]}`);
    }
  }
}

function notePaneAction({ action, ports, report }: { action: PaneAction; ports: Ports; report: Report }): void {
  if (action.kind === "skip") report.skipped.push(`${action.name}: ${action.why}`);
  else if (action.kind === "close") { ports.herdr(["pane", "close", action.paneId]); report.closed.push(action.name); }
  else { ports.herdr(["pane", "run", action.paneId, resumeCommand(action, ports.flagsFor(action), ports.hostPath())]); report.resumed.push(action.name); }
}

const REPEAT_CRASH_WAKE = "Two hard crashes of the agents host inside seven days. Treat it as a hardware-health question (memory, disk, PSU) and brief the chairman; the pstore records are listed in the incident rows.";

/** Records the new pstore crashes `detection` found as seen through `ports`, files an incident row for each, and says whether this is a repeat: a second hard crash inside seven days. */
function flagCrashes(ports: Ports, detection: Detection): boolean {
  const now = ports.now();
  const seen = ports.readSeen();
  const added = detection.newPstore.map((id) => ({ id, at: now }));
  ports.writeSeen([...seen, ...added]);
  for (const { id } of added) {
    ports.fileIncident(`Hard crash of the agents host (pstore ${id})`, incidentBody({ id, recordText: ports.readPstore(id) }));
  }
  return repeatCrash([...seen, ...added].map(({ at }) => at), now);
}

/**
 * The incident text: the record's last lines, which are the kernel's own last words.
 * @param id the pstore record, with its `recordText`
 * @param id.id the pstore record's id
 * @param id.recordText the record's text
 */
export function incidentBody({ id, recordText }: { id: string; recordText: string }): string {
  const tail = recordText.split("\n").filter(Boolean).slice(-DIAGNOSTIC_TAIL_LINES).join("\n");
  return `Hard crash recorded by pstore (${id}). Last lines of the record:\n${tail}`;
}

/**
 * Two hard crashes inside seven days is a hardware-health question, not two incidents.
 * @param atMs the instants of the recorded crashes
 * @param now the instant the check runs at
 */
export function repeatCrash(atMs: number[], now: number): boolean {
  return atMs.filter((at) => at >= now - WEEK_MS && at <= now).length >= 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then((code) => process.exit(code), (cause) => { process.stderr.write(`crash-recover: ${String(cause?.stack ?? cause)}\n`); process.exit(70); });
}
