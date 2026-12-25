// @ts-check
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { migrateRenamedUnits, hasOldUnit, oldUnitNames, prepareUnit, reloadRewrittenLaunchd, resetFailed, SERVICE_NAMES, ServiceRefusal, unitFor, UPDATER, type ServiceDeps, type ServiceName, type Unit } from "../service.ts";
import { finishMove, isWaitingToMove, linkBackToOld, standsMoved, type MovableFolder, type Warn } from "../migration/folder-move.ts";
import { hostFileRefusal, rewriteHostFilePaths } from "../host/host-file-paths.ts";
import { readQueue } from "../instance-queue.ts";
import { removeOldLauncher } from "../shell-command/old-launcher.ts";
import { migrateStateDirs, stateFolders } from "../migration/state-dir-migration.ts";
import { envAfterHomeMove, hostFileBeforeHomeMove, migrateToolHome, pathAfterHomeMove, toolHomeFolder, toolHomePaths } from "./tool-home-migration.ts";
import { agentOrgHome, type Env } from "../paths.ts";
import { unitEnvironment } from "../service/unit-environment.ts";
import { repointUnitHomes } from "../service/unit-home-references.ts";
import { currentLink, installedToolLink, versionNameOf } from "./tool-versions.ts";
import { writeAtomic } from "../write-atomic.ts";
import { attempt } from "../../lib/attempt.ts";
import { replaceOldTerminal } from "../terminal-holder/after-update.ts";
import { hasTicketOnlyShape } from "../../ticket-mode/settings/ticket-only-shape.ts";
import { toolRootsInUse } from "../../ticket-mode/queue/queue-pins.ts";

/** A unit that was rewritten, with the name of the service it runs. */
type Rewritten = Readonly<{ name: ServiceName; unit: Unit }>;

/** The install `migrateInstall` works on: the code the update came from, the tool's folder, the person's home, the update's environment, the service manager, the host file and the bin directory. */
type Install = Readonly<{ oldRoot: string; tool: string; home: string; env: NodeJS.ProcessEnv; services: ServiceDeps; hostPath: string; binDir: string }>;

/** How units are rewritten: the entry they run through, the update's environment, the service manager and where warnings go. */
type Rewriting = Readonly<{ entry: string; env: NodeJS.ProcessEnv; services: ServiceDeps; warn: Warn }>;

/** The services an update renames before its own, which is last: an update that fails or is killed on the way then leaves the one that finishes it. */
const ALL_BUT_THE_UPDATER = SERVICE_NAMES.filter((name) => name !== UPDATER);

/**
 * Move the install's folders, rename its units, and point the units, the launcher and the host file's `tool` at `<tool>/current`. @returns one line per thing changed; none when everything already names
 * `current`. A systemd manager is told to reload, and the auto-update timer is restarted to take its new cadence; a launchd job's plist is rewritten and the job, when it is loaded, is loaded again from
 * it (A11-266).
 *
 * THE ORDER IS THE POINT (HEY-280). A tool home whose move was cut short gets its link before anything is read, because the host file, which says whether the state directories may move, is in it. The folders move first, so the instance the rename starts finds its state, and the live runs that hold herdr are read from the queue where it now is. Everything after
 * them works with the environment, tool and host file as they stand after the move. The auto-update's own unit is renamed last, and the rename is told the launchd job this process runs in
 * (`XPC_SERVICE_NAME`), which it must not boot out.
 * The units, the launcher and the host file's `tool` need no writing for the move: they name `current`, and an update moves that link.
 * It is idempotent, judged by the files: a second run, such as the old checkout's own timer firing before it is re-armed, rewrites and restarts nothing.
 * The checkout is left untouched: runs that started on it keep calling it.
 * @param given the install: the code the update came from, the tool's folder, the person's home, the update's environment, the service manager, the host file and the bin directory
 * @param given.warn where the move's `warn` sends its warnings; `console.error` by default
 */
export function migrateInstall({ warn = console.error, ...given }: Install & { warn?: Warn }): string[] {
  finishMove(toolHomeFolder(given.home), warn);
  const install = { ...given, hostPath: hostFileBeforeHomeMove(given.hostPath, given.home) };
  const { oldRoot, home, binDir } = install;
  const lines = moveFolders(install, warn);
  const after = afterHomeMove(install);
  lines.push(...renameUnits({ install, after, warn }));
  if (versionNameOf(oldRoot) !== null || isOrgHost(after.hostPath)) return lines;
  lines.push(...leaveCheckout({ oldRoot, entry: after.entry, binDir, hostPath: after.hostPath }));
  rmSync(join(agentOrgHome(after.env, home), "plugins-deferred.json"), { force: true });
  return lines;
}

function afterHomeMove({ tool, home, hostPath, services, env }: Install) {
  const envAfter = envAfterHomeMove(services.env, home);
  const entry = currentLink(pathAfterHomeMove(tool, home));
  const moved = { ...services, toolRoot: entry, env: envAfter };
  return { env: envAfter, entry, hostPath: pathAfterHomeMove(hostPath, home), services: moved, renaming: { ...moved, env: { ...envAfter, XPC_SERVICE_NAME: env.XPC_SERVICE_NAME } } };
}

function renameUnits({ install, after, warn }: { install: Install; after: ReturnType<typeof afterHomeMove>; warn: Warn }): string[] {
  const { tool, home, binDir, env } = install;
  const lines: string[] = [];
  lines.push(...migrateRenamedUnits(after.renaming, { names: ALL_BUT_THE_UPDATER, warn }));
  lines.push(...rewriteStaleUnits({ entry: after.entry, env, services: after.services, warn }));
  replaceOldTerminal(after.services, warn);
  lines.push(...migrateRenamedUnits(after.renaming, { names: [UPDATER], warn }));
  lines.push(...removeOldLauncher({ binDir, toolHomes: [dirname(tool), ...Object.values(toolHomePaths(home))], toolRootsInUse: () => versionsHeld(after.env) }, warn));
  return lines;
}

/**
 * Point the launcher in `binDir` and the `tool` of the host file at `hostPath`, which name the checkout `oldRoot` this process runs from, at `entry`. From a version folder there is nothing to do: install.sh
 * wrote the launcher already. Nor on an org host, one that declares a project: its `tool` is left as it is here, and the host file's migration 3 points it at the link (HEY-400). @returns one line per file rewritten
 */
function leaveCheckout({ oldRoot, entry, binDir, hostPath }: Readonly<{ oldRoot: string; entry: string; binDir: string; hostPath: string }>): string[] {
  const lines: string[] = [];
  const launcher = join(binDir, "atomaut");
  if (rewriteFile({ path: launcher, oldRoot, entry, modeOf: (path) => (existsSync(path) ? statSync(path).mode & 0o777 : 0o755) })) lines.push(`pointed ${launcher} at ${entry}`);
  if (rewriteHostTool(hostPath, oldRoot, entry)) lines.push(`set the host file's tool to ${entry} (${hostPath})`);
  return lines;
}

/**
 * Move the state directories and the tool home, then rewrite what the host file says of them. A host file that could not be rewritten holds every folder where it is, because its paths would lead
 * nowhere: the new paths are linked to the old folders, and the next update tries again.
 * @param install the install whose folders move
 * @param install.home the person's home
 * @param install.hostPath the host file's path
 * @param install.binDir the bin directory
 * @param warn where warnings go
 */
function moveFolders({ home, hostPath, binDir }: Install, warn: Warn): string[] {
  const folders = [...stateFolders({ home, hostPath }), toolHomeFolder(home)];
  const refusal = hostFileRefusal(hostPath);
  if (refusal !== null && folders.some(isWaitingToMove)) return holdFolders(folders, refusal, warn);
  const moved = [...migrateStateDirs({ home, hostPath, warn }), ...migrateToolHome({ home, binDir, warn })];
  return [...moved, ...rewriteHostFilePaths({ hostPath: pathAfterHomeMove(hostPath, home), folders: folders.filter(standsMoved), home }, warn)];
}

/** Leave `folders` where they are, for the `refusal` said on `warn`, and make each reachable at its new path. @returns no line, since nothing moved */
function holdFolders(folders: readonly MovableFolder[], refusal: string, warn: Warn): string[] {
  warn(`atomaut update: no folder was moved to its new name, because ${refusal}`);
  folders.forEach(linkBackToOld);
  return [];
}

/**
 * Where the host file of an install stands once {@link migrateInstall} ran, which may have moved its folder, the installed `current` link, and the version folders the runs hold, each read only when asked.
 * @param install the person's home, the tool's folder, the host file the update named and its environment
 * @param install.tool the tool's folder
 * @param install.home the person's home
 * @param install.hostPath the host file the update named
 * @param install.env the update's environment
 */
export function hostAfterMove({ home, tool, hostPath, env }: Pick<Install, "home" | "tool" | "hostPath" | "env">): Readonly<{ hostPath: string; toolLink: () => string | null; heldRoots: () => string[] | null }> {
  return {
    hostPath: pathAfterHomeMove(hostFileBeforeHomeMove(hostPath, home), home), toolLink: () => installedToolLink(pathAfterHomeMove(tool, home)),
    heldRoots: () => versionsHeld(envAfterHomeMove(env, home)),
  };
}

/** The version folders the runs on the queue hold, or null when the queue that `env` leads to cannot be read. */
function versionsHeld(env: Env): string[] | null {
  const queue = readQueue(env);
  return queue === null ? null : toolRootsInUse(queue);
}

/**
 * Rewrite the units whose text is not what it would be now, re-point the others that name the old home, and tell the service manager. The auto-update's old unit is about to go, so it is left.
 * @param how the services, the entry the units run through, the environment, and where warnings go
 * @returns the lines to say
 */
function rewriteStaleUnits(how: Rewriting): string[] {
  const { services, warn } = how;
  const changed = rewriteUnits(services, warn);
  const repointed = repointUnitHomes(services, warn, [oldUnitNames(UPDATER).systemd]);
  if (changed.length > 0) return [...reloadRewrittenUnits(changed, how), ...repointed];
  if (repointed.length > 0) reloadSystemdManager(services, warn);
  return repointed;
}

/** Tell the service manager of the units in `changed`; `how` gives the platform, the entry they now run through and where warnings go. @returns the lines to say */
function reloadRewrittenUnits(changed: readonly Rewritten[], how: Rewriting): string[] {
  const { entry, services } = how;
  if (services.platform === "linux") reloadSystemd(changed, services, how.warn);
  const rewrote = `rewrote ${changed.map(({ unit }) => unit.id).join(", ")} to run through ${entry}`;
  return services.platform === "darwin" ? [rewrote, ...reloadLaunchdJobs(changed, how)] : [rewrote];
}

/** Tell systemd to read its unit files again, through `services`; a refusal is said on `warn`. */
function reloadSystemdManager(services: ServiceDeps, warn: (line: string) => void): void {
  const { status, stderr } = services.run("systemctl", ["--user", "daemon-reload"]);
  if (status !== 0) warn(`atomaut update: systemd was not told to reload its units: ${stderr.trim()}`);
}

/**
 * Tell systemd of the units in `changed`, through `services`. The auto-update timer is restarted to take its new cadence, and a rewritten terminal that runs is restarted: it is not one of the services
 * `update` restarts, so it would keep the program it was loaded with (HEY-78). A reload systemd refuses is said on `warn`.
 */
function reloadSystemd(changed: readonly Rewritten[], services: ServiceDeps, warn: (line: string) => void): void {
  reloadSystemdManager(services, warn);
  if (changed.some(({ unit }) => unit.interval)) tryRestart("atomaut-auto-update.timer", services);
  for (const { unit } of changed.filter(({ name }) => name === "terminal")) tryRestart(unit.id, services);
}

/** Restart `unit` through `services` when it runs, its failures forgotten first, so that its restart limit does not refuse it (HEY-296). */
function tryRestart(unit: string, services: ServiceDeps): void {
  resetFailed(unit, services);
  services.run("systemctl", ["--user", "try-restart", unit]);
}

/**
 * A launchd job holds the plist it was loaded with, so each rewritten job that is loaded is loaded again from the new one (A11-266): left alone, it would keep running the checkout or the folder it was
 * loaded for, and an auto-update job on old code does the updates. The auto-update job that is running THIS update is not booted out, because that kills the update in flight: it is said on `warn`
 * instead, and `atomaut start auto-update` loads it. A job launchd refuses to load again is said on `warn` too, and the others go on. The plist on disk is already current, so a later update finds nothing to rewrite and loads nothing.
 * @param changed the rewritten units, each with the service it runs
 * @param how the environment, the services and where warnings go
 * @param how.env the updater's environment, which names the job running this update
 * @param how.services the service seams the jobs are loaded through
 * @param how.warn where warnings go
 * @returns the lines to say
 */
function reloadLaunchdJobs(changed: readonly Rewritten[], { env, services, warn }: { env: NodeJS.ProcessEnv; services: ServiceDeps; warn: (line: string) => void }): string[] {
  const lines: string[] = [];
  for (const { name, unit } of changed) {
    if (unit.id === env.XPC_SERVICE_NAME) {
      warn(`atomaut update: ${unit.id} is the job running this update, so it was not loaded again and still runs the code it was loaded with. Run \`atomaut start ${name}\` to load the plist just written.`);
      continue;
    }
    if (reloadJob({ name, unit }, services, warn)) lines.push(`loaded ${unit.id} again from its new plist`);
  }
  return lines;
}

/**
 * Loads the rewritten job (`name`'s `unit`) again through `services`. A job launchd would not load again must not stop the update half-done: its refusal, which names the command that fixes it by hand, is
 * said on `warn`. @returns whether it was loaded again
 */
function reloadJob({ name, unit }: Rewritten, services: ServiceDeps, warn: (line: string) => void): boolean {
  const reloaded = attempt(() => reloadRewrittenLaunchd(name, unit, services));
  if (!reloaded.ok) warn(`atomaut update: ${unit.id} was not loaded again: ${(reloaded.error as Error).message}`);
  return reloaded.ok && reloaded.value;
}

/**
 * Whether the host file is an org host's: one that reads and is not ticket-only (`hasTicketOnlyShape`), whose tool is a checkout that `update-tool` moves. A file that cannot be read or parsed is not.
 * @param hostPath the host file's path
 */
function isOrgHost(hostPath: string): boolean {
  try {
    return !hasTicketOnlyShape(JSON.parse(readFileSync(hostPath, "utf8")));
  } catch {
    return false;
  }
}

/** Rewrite each unit registered with `services` whose text differs from what it would be now, saying on `warn` what could not be put in place. herdr's unit is written here though it is not enabled or started, so a herdr that dies or a reboot never has the instance spawn a server inside its own cgroup; starting it is `atomaut start herdr`'s. @returns the units rewritten */
function rewriteUnits(services: ServiceDeps, warn: (line: string) => void): Rewritten[] {
  const changed: Rewritten[] = [];
  for (const name of SERVICE_NAMES) {
    const unit = wanted(name, services);
    if (unit !== null && unitStands(name, unit, services) && rewriteUnit(unit, services, warn)) changed.push({ name, unit });
  }
  return changed;
}

/**
 * Whether the unit wanted for `name` is one to rewrite: it stands on disk, or is herdr's, whose unit stands
 * whether or not it does, because the instance's unit `Want=`s it and `ensureSession` starts it. Not while herdr
 * still runs in its old-named unit (HEY-280): the instance's next restart would start a second server beside it.
 * @param name the service's name
 * @param unit the unit wanted for the service
 * @param services the service seams that say what stands
 * @returns whether the unit is one to rewrite
 */
function unitStands(name: (typeof SERVICE_NAMES)[number], unit: Unit, services: ServiceDeps): boolean {
  return services.exists(unit.path) || (name === "herdr" && !hasOldUnit(name, services));
}

/** Put what `unit` runs in place and write its stale files, saying on `warn` what could not be put in place with `services`. @returns whether a file changed */
const rewriteUnit = (unit: Unit, services: ServiceDeps, warn: (line: string) => void): boolean => tryPrepare(unit, services, warn) && writeStaleFiles(unit, services);

/**
 * Whether what `unit` runs is in place, put there with `services`. A unit with nothing to run is left as it is, quietly, as one `wanted` refuses is; a copy that could not be made is said on `warn`, and
 * the unit keeps naming what is there.
 */
function tryPrepare(unit: Unit, services: ServiceDeps, warn: (line: string) => void): boolean {
  const ready = attempt(() => prepareUnit(unit, services));
  if (!ready.ok && !(ready.error instanceof ServiceRefusal)) warn(`atomaut update: ${unit.id} was not rewritten: ${(ready.error as Error).message}`);
  return ready.ok;
}

/** Write each of `unit`'s files that differs from what `services` reads, and say whether any did. */
function writeStaleFiles(unit: Unit, services: ServiceDeps): boolean {
  const files = [{ path: unit.path, text: unit.text }, ...(unit.companion === null ? [] : [unit.companion])];
  const stale = files.filter((file) => services.read(file.path) !== file.text);
  for (const file of stale) services.write(file.path, file.text);
  return stale.length > 0;
}

/**
 * The unit `name` would be written as through `services`, or null when this version or machine cannot run it. A unit already on disk keeps its own `PATH` and `GH_CONFIG_DIR` (HEY-179): they are what
 * `atomaut start` was given, and the updater's may be a shell's. The host file's `GH_CONFIG_DIR` still wins over both (`toolEnvironment`), and a unit not on disk takes the updater's environment.
 * @param name the service
 * @param services the machine, whose `env` is the updater's
 */
function wanted(name: (typeof SERVICE_NAMES)[number], services: ServiceDeps): Unit | null {
  const unit = unitOrNull(name, services);
  if (unit === null || !services.exists(unit.path)) return unit;
  const own = unitEnvironment(unit, services.read);
  return own === null ? unit : unitOrNull(name, { ...services, env: keepingOwn(services.env, own) });
}

/**
 * `env` with the `PATH` and `GH_CONFIG_DIR` the unit carries: its `PATH` when it has one, and its `GH_CONFIG_DIR` or none.
 * @param env the updater's environment
 * @param own what the unit on disk sets
 */
function keepingOwn(env: Env, own: Readonly<Record<string, string>>): Env {
  return { ...env, PATH: own.PATH ?? env.PATH, GH_CONFIG_DIR: own.GH_CONFIG_DIR };
}

function unitOrNull(name: (typeof SERVICE_NAMES)[number], services: ServiceDeps): Unit | null {
  try {
    return unitFor(name, services);
  } catch (err) {
    if (err instanceof ServiceRefusal) return null;
    throw err;
  }
}

/**
 * Replace `oldRoot` with `entry` in the file at `path`, keeping its mode. False when there is no such file or it does not name `oldRoot`.
 * @param input the file and the names to rewrite
 * @param input.path the file to rewrite
 * @param input.oldRoot the checkout path the file names
 * @param input.entry the path to name instead
 * @param input.modeOf the mode the file is written with, given its path
 */
function rewriteFile({ path, oldRoot, entry, modeOf }: Readonly<{ path: string; oldRoot: string; entry: string; modeOf: (path: string) => number }>): boolean {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, "utf8");
  const next = pointAt(text, oldRoot, entry);
  if (next === text) return false;
  writeAtomic(path, next, modeOf(path));
  return true;
}

/** Replace each spelling of `oldRoot` (as given, and real-pathed) in `text` with `entry`. */
function pointAt(text: string, oldRoot: string, entry: string): string {
  return [...spellingsOf(oldRoot)].reduce((rewritten, spelling) => rewritten.replaceAll(spelling, entry), text);
}

/**
 * The spellings of a checkout's path that the file may name: as given, and as the real path when the checkout still exists.
 * An old checkout that is gone is named by the spelling the file has, so only that one is tried.
 * @param root the checkout's path, as the file names it
 */
function spellingsOf(root: string): Set<string> {
  try {
    return new Set([root, realpathSync(root)]);
  } catch {
    return new Set([root]);
  }
}

/**
 * The host file's top-level `"tool": "<oldRoot>"`, set to `entry` in the text as it is written (the file's formatting is kept). False when the file names another tool or none.
 * @param hostPath the host file's path
 * @param oldRoot the checkout path the file's tool names
 * @param entry the path to name instead
 */
function rewriteHostTool(hostPath: string, oldRoot: string, entry: string): boolean {
  if (!existsSync(hostPath)) return false;
  const text = readFileSync(hostPath, "utf8");
  const quoted = (value: string) => JSON.stringify(value);
  const next = text.replace(new RegExp(`("tool"\\s*:\\s*)${quoted(oldRoot).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), `$1${quoted(entry)}`);
  if (next === text) return false;
  writeAtomic(hostPath, next, statSync(hostPath).mode & 0o777);
  return true;
}
