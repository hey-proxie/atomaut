/**
 * Brings the installed collector's rules up to date, as one of the upkeep steps `atomaut update` runs (HEY-372): the installer copies what it runs, so without this a release's rules reach no host
 * until somebody runs it again. Only Vector's configuration files, its unit and the tunnel's release script are written. The read door and the tunnel's script are `read-door/`'s; the containers, the rest of the tunnel and Vector itself stay the installer's; the dashboards are `project-dashboards/`'s.
 * @module
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { assertServiceManagerAllowed } from "../plugins/programs/service-manager-under-tests.ts";
import type { Place, Spawner } from "./install.types.ts";
import { defaultPlace } from "./install-program.ts";
import { secretPatterns } from "./journal.ts";
import type { ConfigFile, HandSetLimit, ProcessFailure, RecoverInput, RefreshRulesOptions, RefreshSeams, ReleaseFiles, Restart, Validated, Validation, ValidationTarget } from "./refresh.types.ts";
import { collectorUnit, receiveConfig, vectorConfig } from "./render.ts";
import type { Collector } from "./render.types.ts";
import { hasOldReleaseScript, installReleaseScript, RELEASE_SCRIPT } from "./tunnel.ts";

const UNIT = "monitoring-vector.service";
/** Left in the collector's folder from the moment its files are replaced until it has restarted on them, so that an update cut off in between restarts it the next time. */
const RESTART_OWED = "restart.owed";
/** How long a restarted collector is given to stop again before it is believed: a restart succeeds as soon as the process is forked. */
const SETTLE_MS = 10_000;
/** Where `systemctl set-property --runtime … MemoryMax=` writes, under the user's runtime folder. It outranks the unit's own file until the host restarts. */
const HAND_SET_LIMIT = `systemd/user.control/${UNIT}.d/50-MemoryMax.conf`;
/** What the note of an owed restart holds when the unit was replaced too, so that systemd must read it again first. */
const UNIT_REPLACED = "unit";

export const liveSeams: RefreshSeams = {
  run: runQuietly,
  say: (line) => console.log(line),
  settle: () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLE_MS),
  handSetLimit: handSetLimitPath(),
};

/**
 * Replaces the rules and the unit of the collector installed in `place`, when they are not this release's, and restarts it if it runs, running and saying through `seams`. It does nothing on a host with no collector: an uninstall leaves the folder behind, so the unit counts too.
 */
export function refreshRules({ place = defaultPlace(), seams = liveSeams }: RefreshRulesOptions = {}): void {
  const unit = join(place.unitDir, UNIT);
  if (!existsSync(unit) || !existsSync(join(place.dir, "vector.yaml"))) return;
  const { configs, unitFile } = releaseFiles(place.dir, unit);
  const owed = join(place.dir, RESTART_OWED);
  const replaced = [...configs, unitFile].filter((file) => file.installed !== file.rendered);
  if (replaced.length === 0 && !existsSync(owed)) return;
  if (replaced.length > 0) putValidated(configs, { binary: join(place.dir, "vector"), owed, unit: replaced.includes(unitFile) ? unitFile : null }, seams);
  restartOrPutBack(replaced, owed, seams);
  rmSync(owed, { force: true });
  seams.say(`the monitoring rules in ${place.dir} were replaced with this release's, and ${UNIT} was restarted if it was running`);
}

/**
 * The file a limit set by hand on the collector is in, under the user's runtime folder.
 * @param runtimeDirectory that folder, which a shell outside a session may not name
 */
export function handSetLimitPath(runtimeDirectory: string | undefined = process.env.XDG_RUNTIME_DIR): string {
  return join(runtimeDirectory ?? `/run/user/${process.getuid?.()}`, HAND_SET_LIMIT);
}

/** Replaces the tunnel's release script in the collector's folder `dir`, when it is there and is not this release's, and tells `say`. A session that runs the old one keeps it, and nothing restarts. */
export function refreshReleaseScript({ dir }: Place = defaultPlace(), { say }: Pick<RefreshSeams, "say"> = liveSeams): void {
  if (!hasOldReleaseScript(dir)) return;
  installReleaseScript(dir);
  say(`${RELEASE_SCRIPT} in ${dir} was replaced with this release's`);
}

/** What this release renders for the collector in `directory`, beside what is installed: its configurations and the unit at `path`, which says whether it has the door for a shipping host. */
function releaseFiles(directory: string, path: string): ReleaseFiles {
  const installed = readFileSync(path, "utf8");
  const collector = { directory, isReceiving: installed.includes("/receive.yaml") };
  return { configs: configsOf(collector), unitFile: { path, installed, rendered: collectorUnit(collector) } };
}

/** The configurations of the collector in `directory`: the door for a shipping host only where it `isReceiving`. */
function configsOf({ directory, isReceiving }: Collector): ConfigFile[] {
  const rendered = { vector: vectorConfig(join(directory, "vector-data"), secretPatterns()), ...(isReceiving && { receive: receiveConfig() }) };
  return Object.entries(rendered).map(([name, text]) => {
    const path = join(directory, `${name}.yaml`);
    return { path, installed: existsSync(path) ? readFileSync(path, "utf8") : null, rendered: text };
  });
}

/** Writes each of `configs` beside the running one, has the installed Vector at `binary` validate them all through `seams`, and only then moves them into place, with `unit` when it is to be replaced, and notes at `owed` that a restart is due: a refused file never waits for the next restart. The names are not the installer's, which may run at the same time. */
function putValidated(configs: readonly ConfigFile[], { binary, owed, unit }: ValidationTarget, seams: RefreshSeams): void {
  const beside = configs.map(({ path }) => path.replace(/\.yaml$/, ".refresh.yaml"));
  const validate: Validation = () => seams.run(binary, ["validate", "--no-environment", ...beside]);
  try {
    writeAndValidate(configs, beside, validate);
    takePlace({ configs, beside, owed, unit });
  } finally {
    for (const path of beside) rmSync(path, { force: true });
  }
}

/** Writes what each of `configs` renders at its path in `beside`, then asks `validate`, which throws for a refused file. */
function writeAndValidate(configs: readonly ConfigFile[], beside: readonly string[], validate: Validation): void {
  for (const [index, { rendered }] of configs.entries()) writeFileSync(beside[index] as string, rendered);
  validate();
}

/** Puts the validated files of `beside` where those of `configs` are, and replaces the `unit` if there is one, once `owed` says that a restart is due. */
function takePlace({ configs, beside, owed, unit }: Validated): void {
  noteRestartOwed(owed, unit);
  moveIntoPlace(configs, beside);
  if (unit !== null) replaceUnit(unit);
}

/** Notes at `owed` that a restart is due, and that systemd must read the unit again when `unit` is to be replaced now or an earlier update left that owed. */
function noteRestartOwed(owed: string, unit: ConfigFile | null): void {
  writeFileSync(owed, unit !== null || isUnitOwed(owed) ? UNIT_REPLACED : "");
}

function isUnitOwed(owed: string): boolean {
  return existsSync(owed) && readFileSync(owed, "utf8") === UNIT_REPLACED;
}

/** Moves `rendered`, this release's text, over the unit's file at `path` in one step, keeping what was there as `<name>.bak`. Neither name beside it is one systemd reads as a unit. */
function replaceUnit({ path, rendered }: ConfigFile): void {
  copyFileSync(path, `${path}.bak`);
  writeFileSync(`${path}.refresh`, rendered);
  renameSync(`${path}.refresh`, path);
}

/** Moves each file of `beside` over that of `configs`, keeping what was there as `<name>.yaml.bak`. */
function moveIntoPlace(configs: readonly ConfigFile[], beside: readonly string[]): void {
  for (const [index, { path, installed, rendered }] of configs.entries()) {
    if (installed !== null && installed !== rendered) copyFileSync(path, `${path}.bak`);
    renameSync(beside[index] as string, path);
  }
}

/** Restarts the collector, through `seams`, after systemd has read a replaced unit. A restart that fails puts what `replaced` held back and takes `owed` away, so that the next update finds the files old and tries again. */
function restartOrPutBack(replaced: readonly ConfigFile[], owed: string, seams: RefreshSeams): void {
  const isUnitDue = isUnitOwed(owed);
  const removedLimit = isUnitDue ? removeHandSetLimit(seams) : null;
  const wasRunning = isActive(seams);
  try {
    restartOn({ isUnitDue, wasRunning }, seams);
  } catch (error) {
    recover({ replaced, owed, wasRunning, isUnitDue, removedLimit }, seams);
    throw error;
  }
}

/** Restarts the collector through `seams`, as it `wasRunning` or not, after systemd has read the units again when `isUnitDue`. */
function restartOn({ isUnitDue, wasRunning }: Restart, seams: RefreshSeams): void {
  if (isUnitDue) reloadUnits(seams);
  const restart = wasRunning ? restartRunning : restartStopped;
  restart(seams);
}

/** Removes the limit somebody set by hand in the file at `handSetLimit`, which would stay above the replaced unit's own, tells `say`, and returns it for a failed restart. */
function removeHandSetLimit({ handSetLimit, say }: RefreshSeams): HandSetLimit | null {
  if (handSetLimit === undefined || !existsSync(handSetLimit)) return null;
  const text = readFileSync(handSetLimit, "utf8");
  rmSync(handSetLimit);
  say(`the limit set by hand in ${handSetLimit} was removed, so that the one of ${UNIT} holds`);
  return { path: handSetLimit, text };
}

function reloadUnits(seams: RefreshSeams): void {
  seams.run("systemctl", ["--user", "daemon-reload"]);
}

/** A collector that was not running stays so: `try-restart`, run through `seams`, starts only one that systemd is already restarting. */
function restartStopped(seams: RefreshSeams): void {
  seams.run("systemctl", ["--user", "try-restart", UNIT]);
}

/** Restarts a running collector through `seams` and asks again after a wait: `seams.run` throws for one that is not active, which took the files and then stopped. */
function restartRunning(seams: RefreshSeams): void {
  restartStopped(seams);
  seams.settle();
  seams.run("systemctl", ["--user", "is-active", UNIT]);
}

/** After a failed restart: the old files of `replaced` and the `removedLimit` go back, `owed` goes, systemd reads the units again when `isUnitDue`, and a collector that `wasRunning` is started on them through `seams`. With nothing replaced, the restart stays owed. */
function recover({ replaced, owed, wasRunning, isUnitDue, removedLimit }: RecoverInput, seams: RefreshSeams): void {
  if (replaced.length > 0) putBackAll(replaced, owed);
  if (removedLimit !== null) writeFileSync(removedLimit.path, removedLimit.text);
  if (isUnitDue) reloadUnits(seams);
  if (wasRunning) seams.run("systemctl", ["--user", "restart", UNIT]);
}

function isActive(seams: RefreshSeams): boolean {
  try {
    seams.run("systemctl", ["--user", "is-active", UNIT]);
    return true;
  } catch {
    return false;
  }
}

function putBackAll(replaced: readonly ConfigFile[], owed: string): void {
  for (const config of replaced) putBack(config);
  rmSync(owed, { force: true });
}

function putBack({ path, installed }: ConfigFile): void {
  if (installed === null) rmSync(path, { force: true });
  else writeFileSync(path, installed);
}

/**
 * Runs `command` with `arguments_` and shows nothing: what it printed is part of the error when it fails, since Vector says why it refuses a file on its output.
 * In a test run, a call on a real service is refused before `spawn` starts anything (HEY-373).
 * @param command the program that is run
 * @param arguments_ the arguments the command is run with
 * @param spawn the function that runs it, as `execFileSync` is
 */
export function runQuietly(command: string, arguments_: readonly string[], spawn: Spawner = execFileSync): void {
  assertServiceManagerAllowed(command, arguments_);
  spawnQuietly(command, arguments_, spawn);
}

/**
 * Starts `command` with `arguments_` through `spawn`, and puts what it printed into the error of a failure.
 * @param command the program that is run
 * @param arguments_ the arguments the command is run with
 * @param spawn the function that runs it
 */
function spawnQuietly(command: string, arguments_: readonly string[], spawn: Spawner): void {
  try {
    spawn(command, [...arguments_], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const { message, stdout, stderr } = error as ProcessFailure;
    throw new Error([message, stdout, stderr].filter(Boolean).join("\n").trim(), { cause: error });
  }
}
