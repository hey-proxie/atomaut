/**
 * Brings the installed collector's rules up to date, as one of the upkeep steps `atomaut update` runs (HEY-372): the installer copies what it runs, so without this a release's rules reach no host
 * until somebody runs it again. Only Vector's configuration files and the tunnel's release script are written. The containers, the dashboards, the rest of the tunnel, the units and Vector itself stay the installer's.
 * @module
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertServiceManagerAllowed } from "../plugins/service-manager-under-tests.ts";
import { defaultPlace } from "./install.ts";
import type { Place, Spawner } from "./install.types.ts";
import type { ConfigFile, ProcessFailure, RecoverInput, RefreshSeams, Validation, ValidationTarget } from "./refresh.types.ts";
import { secretPatterns } from "./journal.ts";
import { receiveConfig, vectorConfig } from "./render.ts";
import { hasOldReleaseScript, installReleaseScript, RELEASE_SCRIPT } from "./tunnel.ts";

const UNIT = "monitoring-vector.service";
/** Left in the collector's folder from the moment its files are replaced until it has restarted on them, so that an update cut off in between restarts it the next time. */
const RESTART_OWED = "restart.owed";
/** How long a restarted collector is given to stop again before it is believed: a restart succeeds as soon as the process is forked. */
const SETTLE_MS = 10_000;

const liveSeams: RefreshSeams = {
  run: runQuietly,
  say: (line) => console.log(line),
  settle: () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLE_MS),
};

/**
 * Replaces the rules of the collector installed in `place`, when they are not this release's, and restarts it if it runs, running and saying through `seams`. It does nothing on a host with no collector: an uninstall leaves the folder behind, so the unit counts too.
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- callers outside this chunk pass the place and the seams by position
export function refreshRules(place: Place = defaultPlace(), seams: RefreshSeams = liveSeams): void {
  const unit = join(place.unitDir, UNIT);
  if (!existsSync(unit) || !existsSync(join(place.dir, "vector.yaml"))) return;
  const configs = configsOf(place.dir, readFileSync(unit, "utf8"));
  const owed = join(place.dir, RESTART_OWED);
  const replaced = configs.filter(({ installed, rendered }) => installed !== rendered);
  if (replaced.length === 0 && !existsSync(owed)) return;
  if (replaced.length > 0) putValidated(configs, { binary: join(place.dir, "vector"), owed }, seams);
  restartOrPutBack(replaced, owed, seams);
  rmSync(owed, { force: true });
  seams.say(`the monitoring rules in ${place.dir} were replaced with this release's, and ${UNIT} was restarted if it was running`);
}

/** Replaces the tunnel's release script in the collector's folder `dir`, when it is there and is not this release's, and tells `say`. A session that runs the old one keeps it, and nothing restarts. */
export function refreshReleaseScript({ dir }: Place = defaultPlace(), { say }: Pick<RefreshSeams, "say"> = liveSeams): void {
  if (!hasOldReleaseScript(dir)) return;
  installReleaseScript(dir);
  say(`${RELEASE_SCRIPT} in ${dir} was replaced with this release's`);
}

/** The configurations of the collector in `directory`, whose unit's text is `unit`: the door for a shipping host only where the unit names it. */
function configsOf(directory: string, unit: string): ConfigFile[] {
  const rendered = { vector: vectorConfig(join(directory, "vector-data"), secretPatterns()), ...(unit.includes("/receive.yaml") ? { receive: receiveConfig() } : {}) };
  return Object.entries(rendered).map(([name, text]) => {
    const path = join(directory, `${name}.yaml`);
    return { path, installed: existsSync(path) ? readFileSync(path, "utf8") : null, rendered: text };
  });
}

/** Writes each of `configs` beside the running one, has the installed Vector at `binary` validate them all through `seams`, and only then moves them into place and notes at `owed` that a restart is due: a refused file never waits for the next restart. The names are not the installer's, which may run at the same time. */
function putValidated(configs: readonly ConfigFile[], { binary, owed }: ValidationTarget, seams: RefreshSeams): void {
  const beside = configs.map(({ path }) => path.replace(/\.yaml$/, ".refresh.yaml"));
  const validate: Validation = () => seams.run(binary, ["validate", "--no-environment", ...beside]);
  try {
    writeAndValidate(configs, beside, validate);
    moveIntoPlace(configs, beside, owed);
  } finally {
    for (const path of beside) rmSync(path, { force: true });
  }
}

/** Writes what each of `configs` renders at its path in `beside`, then asks `validate`, which throws for a refused file. */
function writeAndValidate(configs: readonly ConfigFile[], beside: readonly string[], validate: Validation): void {
  for (const [index, { rendered }] of configs.entries()) writeFileSync(beside[index] as string, rendered);
  validate();
}

/** Moves each file of `beside` over that of `configs`, keeping what was there as `<name>.yaml.bak`, once `owed` says that a restart is due. */
function moveIntoPlace(configs: readonly ConfigFile[], beside: readonly string[], owed: string): void {
  writeFileSync(owed, "");
  for (const [index, { path, installed, rendered }] of configs.entries()) {
    if (installed !== null && installed !== rendered) copyFileSync(path, `${path}.bak`);
    renameSync(beside[index] as string, path);
  }
}

/** Restarts the collector, through `seams`. A restart that fails puts what `replaced` held back and takes `owed` away, so that the next update finds the rules old and tries again. */
function restartOrPutBack(replaced: readonly ConfigFile[], owed: string, seams: RefreshSeams): void {
  const wasRunning = isActive(seams);
  const restart = wasRunning ? restartRunning : restartStopped;
  try {
    restart(seams);
  } catch (error) {
    recover({ replaced, owed, wasRunning }, seams);
    throw error;
  }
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

/** After a failed restart: the old files of `replaced` go back and `owed` goes, and a collector that `wasRunning` is started on them through `seams`. With nothing replaced, the restart stays owed. */
function recover({ replaced, owed, wasRunning }: RecoverInput, seams: RefreshSeams): void {
  if (replaced.length > 0) putBackAll(replaced, owed);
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
