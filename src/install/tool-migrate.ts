// @ts-check
// module: the one-time move of an install from a git checkout to version folders (A11-169) -- the units, the launcher and the host file's `tool` are rewritten to run through `<tool>/current`
//
// WHAT RUNS THE TOOL NAMES THE CHECKOUT: each service's unit, the `atomaut` launcher, and the host file's `tool`. The first `update` that runs from a checkout (its root is not under `versions/`)
// builds the first version folder, points `current` at it, and then calls this, so none of the three needs writing again for a move: they name `current`, and an update moves the link. A unit whose text a release changes is rewritten by `rewriteUnits` on every update (HEY-179: by the new release's own code, see `update-units.ts`).
// IT IS IDEMPOTENT, judged by the files and not by what is loaded: a unit already equal to the one it would write is left alone, so a second run, such as the old checkout's own timer firing
// again before the timer was re-armed, rewrites and restarts nothing. The checkout is left untouched: runs that started on it keep calling it.
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { migrateRenamedUnits, prepareUnit, reloadRewrittenLaunchd, SERVICE_NAMES, ServiceRefusal, unitFor, type ServiceDeps, type ServiceName, type Unit } from "./service.ts";
import { migrateStateDirs } from "./state-dir-migration.ts";
import { envAfterHomeMove, migrateToolHome, pathAfterHomeMove } from "./tool-home-migration.ts";
import { agentOrgHome, type Env } from "./paths.ts";
import { unitEnvironment } from "./unit-environment.ts";
import { repointUnitHomes } from "./unit-home-references.ts";
import { currentLink, versionNameOf } from "./tool-versions.ts";
import { writeAtomic } from "./write-atomic.ts";
import { attempt } from "../lib/attempt.ts";
import { hasTicketOnlyShape } from "../ticket-mode/ticket-only-shape.ts";

/** A unit that was rewritten, with the name of the service it runs. */
type Rewritten = Readonly<{ name: ServiceName; unit: Unit }>;

/**
 * Point the units, the launcher and the host file's `tool` at `<tool>/current`, after tearing each service's old-named unit down and writing its new-named one (`migrateRenamedUnits`). @returns one line per thing rewritten; none when everything already names `current`. A systemd manager is told to reload,
 * and the auto-update timer is restarted to take its new cadence; a launchd job's plist is rewritten and the job, when it is loaded, is loaded again from it (A11-266). The tool-home move runs beside the
 * state-dir moves, and everything after it names where the tool stands after the move, so an install whose environment still names the old home is not pointed at the home that is gone.
 */
export function migrateInstall({ oldRoot, tool, home, env, services, hostPath, binDir, warn = console.error }: {
  oldRoot: string; tool: string; home: string; env: NodeJS.ProcessEnv; services: ServiceDeps; hostPath: string; binDir: string; warn?: (line: string) => void;
}): string[] {
  const entry = currentLink(tool);
  const lines: string[] = [];
  lines.push(...migrateRenamedUnits({ ...services, toolRoot: entry }, { warn }));
  lines.push(...migrateStateDirs({ home, hostPath, warn }));
  lines.push(...migrateToolHome({ home, binDir, warn }));
  const envAfter = envAfterHomeMove(services.env, home);
  const entryAfter = currentLink(pathAfterHomeMove(tool, home));
  const hostPathAfter = pathAfterHomeMove(hostPath, home);
  const changed = rewriteUnits({ ...services, toolRoot: entryAfter, env: envAfter }, warn);
  const repointed = repointUnitHomes(services, warn);
  if (changed.length > 0) lines.push(...reloadRewrittenUnits(changed, { entry: entryAfter, env, services, warn }));
  else if (repointed.length > 0) reloadSystemdManager(services, warn);
  lines.push(...repointed);
  // The launcher and the host file name the checkout this process runs from, so they are rewritten only when it is one; from a version folder, install.sh wrote the launcher already. A host that declares
  // a project is an org host (any host file that is not ticket-only): its `tool` is the git checkout `update-tool` moves, and stays one.
  if (versionNameOf(oldRoot) !== null || isOrgHost(hostPathAfter)) return lines;
  const launcher = join(binDir, "atomaut");
  if (rewriteFile(launcher, oldRoot, entryAfter, (path) => (existsSync(path) ? statSync(path).mode & 0o777 : 0o755))) lines.push(`pointed ${launcher} at ${entryAfter}`);
  if (rewriteHostTool(hostPathAfter, oldRoot, entryAfter)) lines.push(`set the host file's tool to ${entryAfter} (${hostPathAfter})`);
  rmSync(join(agentOrgHome(envAfter, home), "plugins-deferred.json"), { force: true });
  return lines;
}

/** Tell the service manager of the units in `changed`; `how` gives the platform, the entry they now run through and where warnings go. @returns the lines to say */
function reloadRewrittenUnits(changed: readonly Rewritten[], how: { entry: string; env: NodeJS.ProcessEnv; services: ServiceDeps; warn: (line: string) => void }): string[] {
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
  if (changed.some(({ unit }) => unit.interval)) services.run("systemctl", ["--user", "try-restart", "atomaut-auto-update.timer"]);
  for (const { unit } of changed.filter(({ name }) => name === "terminal")) services.run("systemctl", ["--user", "try-restart", unit.id]);
}

/**
 * A launchd job holds the plist it was loaded with, so each rewritten job that is loaded is loaded again from the new one (A11-266): left alone, it would keep running the checkout or the folder it was
 * loaded for, and an auto-update job on old code does the updates. The auto-update job that is running THIS update is not booted out, because that kills the update in flight: it is said on `warn`
 * instead, and `atomaut start auto-update` loads it. A job launchd refuses to load again is said on `warn` too, and the others go on. @returns the lines to say
 */
function reloadLaunchdJobs(changed: readonly Rewritten[], { env, services, warn }: { env: NodeJS.ProcessEnv; services: ServiceDeps; warn: (line: string) => void }): string[] {
  const lines: string[] = [];
  for (const { name, unit } of changed) {
    if (unit.id === env.XPC_SERVICE_NAME) {
      // The plist on disk is now current, so a later update finds nothing to rewrite and loads nothing: only `atomaut start` loads this job again.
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

/** Whether the host file is an org host's: one that reads and is not ticket-only (`hasTicketOnlyShape`), whose tool is a checkout that `update-tool` moves. A file that cannot be read or parsed is not. */
function isOrgHost(hostPath: string): boolean {
  try {
    return !hasTicketOnlyShape(JSON.parse(readFileSync(hostPath, "utf8")));
  } catch {
    return false;
  }
}

/** Rewrite each unit registered with `services` whose text differs from what it would be now, saying on `warn` what could not be put in place. @returns the units rewritten */
function rewriteUnits(services: ServiceDeps, warn: (line: string) => void): Rewritten[] {
  const changed: Rewritten[] = [];
  for (const name of SERVICE_NAMES) {
    const unit = wanted(name, services);
    // herdr's unit is registered here too (written, not enabled or started): the instance's unit `Want=`s it and `ensureSession` starts it, so a herdr that dies or a machine that reboots never has the
    // instance spawn a server inside its own cgroup. Starting it is `atomaut start herdr`'s, which refuses to start beside a server that runs outside it.
    if (unit !== null && unitStands(name, unit, services) && rewriteUnit(unit, services, warn)) changed.push({ name, unit });
  }
  return changed;
}

/**
 * Whether the unit wanted for `name` is one to rewrite: it stands on disk, or is herdr's, whose unit stands
 * whether or not it does, because the instance's unit `Want=`s it and `ensureSession` starts it.
 * @param name the service's name
 * @param unit the unit wanted for the service
 * @param services the service seams that say what stands
 * @returns whether the unit is one to rewrite
 */
function unitStands(name: (typeof SERVICE_NAMES)[number], unit: Unit, services: ServiceDeps): boolean {
  return services.exists(unit.path) || name === "herdr";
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

/** Replace `oldRoot` with `entry` in the file at `path`, keeping its mode. False when there is no such file or it does not name `oldRoot`. */
function rewriteFile(path: string, oldRoot: string, entry: string, modeOf: (path: string) => number): boolean {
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

function spellingsOf(root: string): Set<string> {
  try {
    return new Set([root, realpathSync(root)]);
  } catch {
    // an old checkout that is gone is named by the spelling the file has
    return new Set([root]);
  }
}

/** The host file's top-level `"tool": "<oldRoot>"`, set to `entry` in the text as it is written (the file's formatting is kept). False when the file names another tool or none. */
function rewriteHostTool(hostPath: string, oldRoot: string, entry: string): boolean {
  if (!existsSync(hostPath)) return false;
  const text = readFileSync(hostPath, "utf8");
  const quoted = (value: string) => JSON.stringify(value);
  const next = text.replace(new RegExp(`("tool"\\s*:\\s*)${quoted(oldRoot).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), `$1${quoted(entry)}`);
  if (next === text) return false;
  writeAtomic(hostPath, next, statSync(hostPath).mode & 0o777);
  return true;
}
