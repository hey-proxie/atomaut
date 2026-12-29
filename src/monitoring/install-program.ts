/**
 * `node src/monitoring/install.ts --role=store|shipper [--tunnel-to=<ssh target>] [--host-key=<key>] [--tunnel-key=<key>] [--dry-run] [--uninstall]`
 *
 * Installs the monitoring files of `host/monitoring/` on this host: Vector as a user service on both roles, and on the store the Compose stack and, with `--tunnel-to`, the SSH tunnel that
 * carries a shipping host's lines in. See `docs/guide/monitoring.md`. Atomaut's own unit install has no part in the install, and atomaut works the same without it. An update brings the collector's rules and its unit (`refresh.ts`), the store's `compose.yaml` (`store-settings/`), the alert rules (`alert-rules/`) and the dashboards (`project-dashboards/`) up to date, and only those.
 * @module
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { assertServiceManagerAllowed } from "../plugins/service-manager-under-tests.ts";
import { clearAlertRulesRecord } from "./alert-rules/refresh-alert-rules.ts";
import type { Downloader, GivenKeys, Options, Place, Prepared, PutFilesInput, Seams, Spawner, VectorArchive } from "./install.types.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { PROJECT } from "./place.ts";
import { PROJECTS, refreshDashboards } from "./project-dashboards/refresh-dashboards.ts";
import { FLOOR_FILE, writeFloor } from "./read-door/floor.ts";
import { doorUnit, proveDoor, stopDoor } from "./read-door/install-door.ts";
import { DOOR_UNIT } from "./read-door/unit-name.ts";
import { collectorUnit, expectedRuns, INGEST_PORTS, missedRunRules, receiveConfig, removedRules, serviceText, vectorConfig } from "./render.ts";
import { scanJournal } from "./scan-program.ts";
import { clearStoreSettingsRecord } from "./store-settings/store-settings.ts";
import { installReleaseScript, KEY_NAME, prepareStoreTunnel, publicKey, shipperLines, writeStoreTunnel } from "./tunnel.ts";
import type { ReadyTunnel } from "./tunnel.types.ts";
import { makeViewerToken, viewerTokenFile } from "./viewer-token.ts";

export { defaultPlace, PROJECT } from "./place.ts";

export const VECTOR_VERSION = "0.64.0";

/** The release archives of Vector, with the SHA-256 its release lists for each. */
export const VECTOR_ARCHIVES: Partial<Record<NodeJS.Architecture, VectorArchive>> = {
  x64: { target: "x86_64-unknown-linux-musl", sha256: "1f686cb0a3765cf1603e6520805b8101760307a21d0fe5acc503777e8fda57a3" },
  arm64: { target: "aarch64-unknown-linux-musl", sha256: "3be6f8185d735d74013403620b11c8abc1af2fa7c7ebf0da4081dc2438922982" },
};

const SETTLE_MS = 10_000;
const GRAFANA_URL = "http://127.0.0.1:3300";
const USAGE = "usage: node src/monitoring/install.ts --role=store|shipper [--tunnel-to=<ssh target>] [--host-key=<shipper's host key>] [--tunnel-key=<store's public key>] [--dry-run] [--uninstall]";
/** An ssh target as `ssh` takes one, with nothing that could be read as an option or split the unit's command line. */
const SSH_TARGET = /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/;

const EVERY_UNIT = ["monitoring-vector.service", DOOR_UNIT, "monitoring-tunnel.service"] as const;
type Unit = (typeof EVERY_UNIT)[number];

export function optionsOf(argv: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...argv],
    options: { role: { type: "string" }, "tunnel-to": { type: "string" }, "host-key": { type: "string" }, "tunnel-key": { type: "string" }, "dry-run": { type: "boolean", default: false }, uninstall: { type: "boolean", default: false } },
  });
  const { role, "tunnel-to": tunnelTo = null } = values;
  if (role !== "store" && role !== "shipper") throw new Error(USAGE);
  const isUsableTarget = role === "store" && SSH_TARGET.test(tunnelTo ?? "");
  if (tunnelTo !== null && !isUsableTarget) throw new Error(`--tunnel-to is an ssh target, on the store only\n${USAGE}`);
  const keys = keysOf({ role, tunnelTo, hostKey: values["host-key"], tunnelKey: values["tunnel-key"] });
  return { role, tunnelTo, ...keys, dryRun: values["dry-run"], uninstall: values.uninstall };
}

/** `hostKey` and `tunnelKey`, each refused unless it is exactly one public key: the first also without a `tunnelTo`, the second also unless `role` is the shipper. */
function keysOf({ role, tunnelTo, hostKey, tunnelKey }: GivenKeys): Pick<Options, "hostKey" | "tunnelKey"> {
  if (hostKey !== undefined && tunnelTo === null) throw new Error(`--host-key goes with --tunnel-to, on the store only\n${USAGE}`);
  if (tunnelKey !== undefined && role !== "shipper") throw new Error(`--tunnel-key is for the shipper only\n${USAGE}`);
  return {
    hostKey: hostKey === undefined ? null : publicKey(hostKey, "--host-key"),
    tunnelKey: tunnelKey === undefined ? null : publicKey(tunnelKey, "--tunnel-key"),
  };
}

export async function install(options: Options, place: Place, seams: Seams): Promise<void> {
  if (options.uninstall) return uninstall(options, place, seams);
  seams.say(await seams.scan());
  if (options.dryRun) return describe(options, place, seams);
  const prepared = checkBeforeInstalling(options, place, seams);
  await putFiles(prepared.tunnel, { options, place, seams });
  replaceServices(options, place, seams);
  await checkStillRunning(options, seams);
  sayInstalled(options, place, seams);
  sayEach(prepared.lines, seams);
  if (options.role === "store") await finishStore(place, seams);
}

/** What an install of the store in `place` does through `seams` once the stack runs: the dashboards and the token, neither of which fails it. */
async function finishStore(place: Place, seams: Seams): Promise<void> {
  takeDashboards(place, seams);
  await offerAlertsToBoard(place, seams);
}

/** Takes the projects' dashboards into the store in `place` through `seams`, as an update does. A failure is said and ends nothing: the store runs without them, and the next update tries again. */
function takeDashboards(place: Place, seams: Seams): void {
  try {
    seams.takeDashboards(place);
  } catch (error) {
    seams.say(`COULD NOT INSTALL the dashboards: ${(error as Error).message}`);
  }
}

/** Vector, then the store's stack and, when there is a `tunnel`, its files; on a shipper the script the tunnel's key runs. `options` says which role, `place` where, and `seams` what runs. */
async function putFiles(tunnel: ReadyTunnel | null, { options, place, seams }: PutFilesInput): Promise<void> {
  await installVector(options, place, seams);
  if (options.role === "store") startStore(place, seams);
  else installReleaseScript(place.dir);
  if (tunnel !== null) writeStoreTunnel(tunnel, place.dir);
}

/** The token of the store in `place` is made last and its failure ends nothing: the stack runs without it, and only the board's items need it. `seams` makes it and says what came of it. */
async function offerAlertsToBoard(place: Place, seams: Seams): Promise<void> {
  try {
    await seams.viewerToken(place.dir);
    sayBoardSetting(place, seams);
  } catch (error) {
    seams.say(`No Viewer token for the board was made (${(error as Error).message}): docs/guide/monitoring.md says how to make one.`);
  }
}

/** Say, through `seams`, the `tickets.monitoring` that reads the store of `place`. */
function sayBoardSetting(place: Place, seams: Seams): void {
  const setting = JSON.stringify({ grafana: GRAFANA_URL, tokenFile: viewerTokenFile(place.dir), logs: `http://127.0.0.1:${INGEST_PORTS.logs}`, metrics: `http://127.0.0.1:${INGEST_PORTS.metrics}` });
  seams.say(`For alerts as items of the board and for \`atomaut errors\`, set this host's tickets.monitoring to ${setting} and restart the board.`);
}

/** Refuses, before anything of the install is written in `place`, what would install and then ship nothing or half: a journal `seams` cannot read whole, a tunnel that `options` asks for and has no way in, or lines for the shipper that cannot be made. */
function checkBeforeInstalling(options: Options, place: Place, seams: Seams): Prepared {
  if (!seams.readsWholeJournal()) throw new Error("this user does not read the whole journal: add it to the `adm` or `systemd-journal` group, log in again, and rerun");
  const tunnel = options.tunnelTo === null ? null : prepareStoreTunnel({ target: options.tunnelTo, hostKey: options.hostKey }, place, seams);
  const lines = options.tunnelKey === null ? [] : shipperLines({ dir: place.dir, tunnelKey: options.tunnelKey, sshDir: place.sshDir, hostKeyFile: place.hostKeyFile }, seams);
  return { tunnel, lines };
}

/** A restart succeeds as soon as the process is forked, and both services restart for ever: so each unit `options` installs is asked again after a wait, and `seams.run` (of `seams`) throws for one that is not active. */
async function checkStillRunning(options: Options, seams: Seams): Promise<void> {
  await seams.settle();
  for (const unit of unitsOf(options)) seams.run("systemctl", ["--user", "is-active", unit]);
}

/** Removes the services and the containers of `place`. The data (the volumes, the password and Vector's checkpoints) stays. `options` says whether to only say it; the store is removed wherever one was installed, whatever role is given. `seams` runs the commands. */
function uninstall(options: Options, place: Place, seams: Seams): void {
  const units = installedUnits(place);
  const hasStore = existsSync(join(place.dir, "compose.yaml"));
  if (options.dryRun) return describeRemoval(hasStore ? [...units, "the containers"] : units, seams);
  removeServices(units, place, seams);
  if (hasStore) seams.run("docker", [...composeArguments(place), "down"]);
  rmSync(join(place.dir, FLOOR_FILE), { force: true });
  const key = join(place.sshDir, KEY_NAME);
  seams.say(`Removed. The data is left: ${place.dir}${hasStore ? ` and the Docker volumes of ${PROJECT}` : ""}.`);
  if (existsSync(key)) seams.say(`The tunnel's key is left: ${key}.`);
}

function installedUnits(place: Place): Unit[] {
  return EVERY_UNIT.filter((unit) => existsSync(join(place.unitDir, unit)));
}

function describeRemoval(removed: readonly string[], seams: Seams): void {
  seams.say(`--dry-run: nothing was changed. It would remove ${removed.join(", ") || "nothing"}.`);
}

/** Stops and deletes the `units` of `place`, running through `seams`. */
function removeServices(units: readonly Unit[], place: Place, seams: Seams): void {
  for (const unit of units) {
    seams.run("systemctl", ["--user", "disable", "--now", unit]);
    rmSync(join(place.unitDir, unit));
  }
  seams.run("systemctl", ["--user", "daemon-reload"]);
}

function describe(options: Options, place: Place, seams: Seams): void {
  const store = options.role === "store" ? [`copy the store to ${place.dir} and start it: docker compose --project-name ${PROJECT} up -d`] : [];
  const configs = options.tunnelTo === null ? "vector.yaml" : "vector.yaml, receive.yaml (the write-only door for the shipper)";
  const tunnel = options.tunnelTo === null ? [] : [`make ${join(place.sshDir, KEY_NAME)} if it is missing, and put the tunnel's script, SSH settings and pinned host key in ${place.dir}`];
  const release = options.role === "shipper" ? [`put the tunnel's release script in ${place.dir}`] : [];
  const dashboards = options.role === "store" ? ["take the dashboards tickets.monitoring.dashboards and dashboardFiles name"] : [];
  const lines = [`put Vector ${VECTOR_VERSION} and ${configs} in ${place.dir}`, ...tunnel, ...release, ...store, ...dashboards, ...unitsOf(options).map((unit) => `install and start ${join(place.unitDir, unit)}`)];
  seams.say(["--dry-run: nothing was changed. It would:", ...lines.map((line) => `  ${line}`)].join("\n"));
}

/** Everything is written beside what runs and validated there, and takes its place in `place` only then: a refused file never waits for the next restart. `options` says which configurations there are, and `seams` fetches and validates. */
async function installVector(options: Options, place: Place, seams: Seams): Promise<void> {
  mkdirSync(join(place.dir, "vector-data"), { recursive: true, mode: 0o700 });
  const binary = join(place.dir, "vector.new");
  await seams.fetchVector(binary);
  const configs = writeConfigs(options, place);
  seams.run(binary, ["validate", "--no-environment", ...configs.map((name) => join(place.dir, `${name}.new.yaml`))]);
  for (const name of configs) renameSync(join(place.dir, `${name}.new.yaml`), join(place.dir, `${name}.yaml`));
  renameSync(binary, join(place.dir, "vector"));
}

/** Writes each configuration `options` calls for as `<name>.new.yaml` in `place`, and returns the names. */
function writeConfigs(options: Options, place: Place): string[] {
  const texts = { vector: vectorConfig(join(place.dir, "vector-data"), secretPatterns()), ...(options.tunnelTo !== null && { receive: receiveConfig() }) };
  for (const [name, text] of Object.entries(texts)) writeFileSync(join(place.dir, `${name}.new.yaml`), text);
  return Object.keys(texts);
}

/** Copies the store's files into `place` and starts it through `seams`. COPIED, because the running containers mount them and a tool version's folder is removed after later updates. */
function startStore(place: Place, seams: Seams): void {
  writeStoreFiles(place.dir, seams.uid);
  seams.run("docker", [...composeArguments(place), "up", "--detach", "--force-recreate"]);
  clearStoreSettingsRecord(place.dir);
  clearAlertRulesRecord(place.dir);
}

/**
 * Puts everything the Compose stack mounts in `directory`, for a Grafana that runs as `uid`. The replay test starts its throwaway store from the same files.
 * @param directory the folder the files are put in
 * @param uid the user the Grafana runs as
 */
export function writeStoreFiles(directory: string, uid: number): void {
  cpSync(join(MONITORING_DIR, "compose.yaml"), join(directory, "compose.yaml"));
  const missedRules = join(directory, "grafana/provisioning/alerting/should-have-run.yaml");
  const rules = missedRulesText(missedRules);
  removeStoreGrafana(join(directory, "grafana"));
  cpSync(join(MONITORING_DIR, "grafana"), join(directory, "grafana"), { recursive: true });
  writeFileSync(missedRules, rules);
  writeFileSync(join(directory, ".env"), `MONITORING_UID=${uid}\n`);
  writeAdminPassword(join(directory, "admin_password"));
}

/**
 * This release's `should-have-run.yaml`, which also deletes each rule the one at `installed` held or deleted and this release no longer makes.
 * @param installed the file of the store, which need not be there
 */
export function missedRulesText(installed: string): string {
  const removed = existsSync(installed) ? removedRules(readFileSync(installed, "utf8")) : [];
  return missedRunRules(expectedRuns(), removed);
}

/** Removes what the install puts in `folder`, all but the projects' dashboards: they stay while the code host cannot be read. */
function removeStoreGrafana(folder: string): void {
  const dashboards = join(folder, "dashboards");
  const kept = existsSync(dashboards) ? readdirSync(dashboards).filter((name) => name !== PROJECTS) : [];
  for (const name of kept) rmSync(join(dashboards, name), { recursive: true, force: true });
  rmSync(join(folder, "provisioning"), { recursive: true, force: true });
}

/** Makes the password file at `path` once, and never prints it. Grafana reads it only when it first creates its database. */
function writeAdminPassword(path: string): void {
  if (!existsSync(path)) writeFileSync(path, randomBytes(24).toString("base64url"), { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** What every `docker compose` call on the store in `place` starts with, reading `file`: the installed one, or one staged beside it. */
export function composeArguments(place: Place, file: string = join(place.dir, "compose.yaml")): string[] {
  return ["compose", "--project-name", PROJECT, "--project-directory", place.dir, "--file", file];
}

function replaceServices(options: Options, place: Place, seams: Seams): void {
  mkdirSync(place.unitDir, { recursive: true });
  const units = unitsOf(options);
  const dropped = installedUnits(place).filter((unit) => !units.includes(unit));
  if (dropped.length > 0) removeServices(dropped, place, seams);
  for (const unit of units) writeFileSync(join(place.unitDir, unit), unitText(unit, options, place));
  seams.run("systemctl", ["--user", "daemon-reload"]);
  startUnits(units, place, seams);
}

/** Starts each of `units` in `place` through `seams`. A door that does not answer is stopped and fails the install only after the rest is started: the tunnel carries the lines without it. */
function startUnits(units: readonly Unit[], place: Place, seams: Seams): void {
  let doorFailure: Error | null = null;
  for (const unit of units) {
    if (unit === DOOR_UNIT) doorFailure = startDoorUnit(place, seams);
    else enableAndRestart(unit, seams);
  }
  if (doorFailure !== null) throw doorFailure;
}

/** Starts the door of `place` through `seams`, its floor written first, and returns why it does not answer. It is asked before the tunnel, which ends at it, is started. */
function startDoorUnit(place: Place, seams: Seams): Error | null {
  writeFloor(place.dir);
  enableAndRestart(DOOR_UNIT, seams);
  return doorProblem(place, seams);
}

/** Why the door of `place`, asked through `seams`, does not answer, after it is stopped; null when it does. */
function doorProblem(place: Place, seams: Seams): Error | null {
  try {
    proveDoor(place.dir, seams);
    return null;
  } catch (error) {
    stopDoor(place.dir, seams);
    return error as Error;
  }
}

/** What the file of `unit` holds for an install with `options` in `place`. */
function unitText(unit: Unit, options: Options, place: Place): string {
  if (unit === "monitoring-vector.service") return collectorUnit({ directory: place.dir, isReceiving: options.tunnelTo !== null });
  if (unit === DOOR_UNIT) return doorUnit(place.dir);
  return serviceText(unit, { DIR: place.dir, TARGET: options.tunnelTo ?? "" });
}

function unitsOf(options: Options): Unit[] {
  return options.tunnelTo === null ? ["monitoring-vector.service"] : ["monitoring-vector.service", DOOR_UNIT, "monitoring-tunnel.service"];
}

/** Restarted and not only started, so that a second install runs the files it has just written for `unit`, through `seams`. */
function enableAndRestart(unit: Unit, seams: Seams): void {
  seams.run("systemctl", ["--user", "enable", unit]);
  seams.run("systemctl", ["--user", "restart", unit]);
}

/** Says `lines` through `seams` as one block, and nothing for none. */
function sayEach(lines: readonly string[], seams: Seams): void {
  if (lines.length > 0) seams.say(lines.join("\n"));
}

function sayInstalled(options: Options, place: Place, seams: Seams): void {
  seams.say(`Installed. Running: ${unitsOf(options).join(", ")} (systemctl --user status <name>)`);
  if (options.role === "store") seams.say(`Grafana: ${GRAFANA_URL}, user admin, password in ${place.dir}/admin_password`);
}

const COMMANDS: Pick<Seams, "run" | "output"> = {
  run: runShown,
  output: printedBy,
};

const STORE_SEAMS: Pick<Seams, "viewerToken" | "takeDashboards"> = {
  viewerToken: (directory) => makeViewerToken(directory, GRAFANA_URL),
  takeDashboards: (place) => refreshDashboards({ place }),
};

export function liveSeams(): Seams {
  return {
    ...COMMANDS,
    fetchVector: (path) => fetchVector(path),
    readsWholeJournal: isReadingWholeJournal,
    settle: () => sleep(SETTLE_MS),
    ...STORE_SEAMS,
    scan: scanSummary,
    say: (line) => console.log(line),
    uid: process.getuid?.() ?? 0,
  };
}

function isReadingWholeJournal(): boolean {
  return process.getuid?.() === 0 || /(^|\s)(adm|systemd-journal)(\s|$)/.test(execFileSync("id", ["-nG"], { encoding: "utf8" }).trim());
}

/**
 * Runs `command` with `arguments_`, showing what it prints. In a test run, a call on a real service is refused before `spawn` starts anything (HEY-373).
 * @param command the program that is run
 * @param arguments_ the arguments the command is run with
 * @param spawn the function that runs it, as `execFileSync` is
 */
export function runShown(command: string, arguments_: readonly string[], spawn: Spawner = execFileSync): void {
  assertServiceManagerAllowed(command, arguments_);
  spawn(command, [...arguments_], { stdio: "inherit" });
}

/**
 * What `command` printed when run with `arguments_`; what it says on its error stream is shown.
 * @param command the program that is run
 * @param arguments_ the arguments the command is run with
 */
function printedBy(command: string, arguments_: readonly string[]): string {
  return execFileSync(command, [...arguments_], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

/**
 * Downloads the release archive with `download`, refuses it unless its SHA-256 is the one pinned for `architecture`, and puts its binary at `path`.
 */
export async function fetchVector(path: string, download: Downloader = downloadOf, architecture: NodeJS.Architecture = process.arch): Promise<void> {
  const archive = VECTOR_ARCHIVES[architecture];
  if (archive === undefined) throw new Error(`no Vector archive is pinned for ${architecture}`);
  const name = `vector-${VECTOR_VERSION}-${archive.target}.tar.gz`;
  const bytes = await download(`https://github.com/vectordotdev/vector/releases/download/v${VECTOR_VERSION}/${name}`);
  refuseUnpinned(name, bytes, archive.sha256);
  unpackBinary(bytes, `./vector-${archive.target}/bin/vector`, path);
}

async function downloadOf(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Throws unless `bytes`, downloaded as `name`, hash to the `pinned` SHA-256. */
function refuseUnpinned(name: string, bytes: Buffer, pinned: string): void {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== pinned) throw new Error(`${name} has SHA-256 ${sha256}, not the pinned ${pinned}: nothing was installed`);
}

/** Puts the file `member` of the `archive` at `path`. It is moved into place, so a running Vector keeps its own file and a half-unpacked one is never there. */
function unpackBinary(archive: Buffer, member: string, path: string): void {
  const unpacked = mkdtempSync(`${path}-unpack-`);
  try {
    renameSync(extracted(archive, member, unpacked), path);
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
  }
}

/** The path of `member`, unpacked from `archive` inside `folder`. */
function extracted(archive: Buffer, member: string, folder: string): string {
  writeFileSync(join(folder, "archive.tar.gz"), archive);
  execFileSync("tar", ["-xzf", join(folder, "archive.tar.gz"), "-C", folder, member]);
  return join(folder, member);
}

async function scanSummary(): Promise<string> {
  const journal = await scanJournal("-24h");
  return journal.report();
}
