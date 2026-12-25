/**
 * `node src/monitoring/install.ts --role=store|shipper [--tunnel-to=<ssh target>] [--host-key=<key>] [--tunnel-key=<key>] [--dry-run] [--uninstall]`
 *
 * Installs the monitoring files of `host/monitoring/` on this host: Vector as a user service on both roles, and on the store the Compose stack and, with `--tunnel-to`, the SSH tunnel that
 * carries a shipping host's lines in. See `docs/guide/monitoring.md`. Atomaut's own unit install has no part in the install, and atomaut works the same without it. An update brings the collector's rules up to date (`refresh.ts`), and only those.
 * @module
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { assertServiceManagerAllowed } from "../plugins/service-manager-under-tests.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { INGEST_PORTS, receiveConfig, removedRules, serviceText, shouldHaveRun, shouldHaveRunRules, vectorConfig } from "./render.ts";
import { scanJournal } from "./scan.ts";
import { installReleaseScript, KEY_NAME, prepareStoreTunnel, publicKey, shipperLines, writeStoreTunnel, type ReadyTunnel } from "./tunnel.ts";
import { makeViewerToken, viewerTokenFile } from "./viewer-token.ts";

export const PROJECT = "atomaut-monitoring";
export const VECTOR_VERSION = "0.64.0";

/** The release archives of Vector, with the SHA-256 its release lists for each. */
const VECTOR_ARCHIVES: Partial<Record<NodeJS.Architecture, { target: string; sha256: string }>> = {
  x64: { target: "x86_64-unknown-linux-musl", sha256: "1f686cb0a3765cf1603e6520805b8101760307a21d0fe5acc503777e8fda57a3" },
  arm64: { target: "aarch64-unknown-linux-musl", sha256: "3be6f8185d735d74013403620b11c8abc1af2fa7c7ebf0da4081dc2438922982" },
};

const SETTLE_MS = 10_000;
const GRAFANA_URL = "http://127.0.0.1:3300";
const USAGE = "usage: node src/monitoring/install.ts --role=store|shipper [--tunnel-to=<ssh target>] [--host-key=<shipper's host key>] [--tunnel-key=<store's public key>] [--dry-run] [--uninstall]";
/** An ssh target as `ssh` takes one, with nothing that could be read as an option or split the unit's command line. */
const SSH_TARGET = /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/;

const EVERY_UNIT = ["monitoring-vector.service", "monitoring-tunnel.service"] as const;
type Unit = (typeof EVERY_UNIT)[number];

export interface Options {
  role: "store" | "shipper";
  tunnelTo: string | null;
  /** The shipper's host key, to pin on the store. */
  hostKey: string | null;
  /** The store's tunnel key, to print the shipper's `authorized_keys` line for. */
  tunnelKey: string | null;
  dryRun: boolean;
  uninstall: boolean;
}

export interface Place {
  /** Where the installed files and Vector's checkpoints live. */
  dir: string;
  unitDir: string;
  /** This user's `.ssh` folder. */
  sshDir: string;
  /** This host's own ed25519 host key. */
  hostKeyFile: string;
}

export interface Seams {
  run(command: string, args: readonly string[]): void;
  /** What `command` printed when run with `args`. It throws when the command fails. */
  output(command: string, args: readonly string[]): string;
  /** Puts the pinned Vector binary at `path`. */
  fetchVector(path: string): Promise<void>;
  /** Whether this user reads every unit's lines, not only its own. */
  readsWholeJournal(): boolean;
  /** Waits long enough for a service that cannot run to have stopped. */
  settle(): Promise<void>;
  /** Leaves in `dir` the Viewer token the board reads the alerts with. */
  viewerToken(dir: string): Promise<void>;
  /** What a scan of this host's journal found, as `scan.ts` words it. */
  scan(): Promise<string>;
  say(line: string): void;
  uid: number;
}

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

interface GivenKeys {
  role: Options["role"];
  tunnelTo: string | null;
  hostKey: string | undefined;
  tunnelKey: string | undefined;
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

export function defaultPlace(home: string = homedir()): Place {
  return { dir: join(home, ".local/share", PROJECT), unitDir: join(home, ".config/systemd/user"), sshDir: join(home, ".ssh"), hostKeyFile: "/etc/ssh/ssh_host_ed25519_key.pub" };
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
  if (options.role === "store") await offerAlertsToBoard(place, seams);
}

/** Vector, then the store's stack and, when there is a `tunnel`, its files; on a shipper the script the tunnel's key runs. `options` says which role, `place` where, and `seams` what runs. */
async function putFiles(tunnel: ReadyTunnel | null, { options, place, seams }: { options: Options; place: Place; seams: Seams }): Promise<void> {
  await installVector(options, place, seams);
  if (options.role === "store") startStore(place, seams);
  else installReleaseScript(place.dir);
  if (tunnel !== null) writeStoreTunnel(tunnel, place.dir);
}

/** The token of the store in `place` is made last and its failure ends nothing: the stack runs without it, and only the board's items need it. `seams` makes it and says what came of it. */
async function offerAlertsToBoard(place: Place, seams: Seams): Promise<void> {
  try {
    await seams.viewerToken(place.dir).then(() => sayBoardSetting(place, seams));
  } catch (error) {
    seams.say(`No Viewer token for the board was made (${(error as Error).message}): docs/guide/monitoring.md says how to make one.`);
  }
}

/** Say, through `seams`, the `tickets.monitoring` that reads the store of `place`. */
function sayBoardSetting(place: Place, seams: Seams): void {
  const setting = JSON.stringify({ grafana: GRAFANA_URL, tokenFile: viewerTokenFile(place.dir), logs: `http://127.0.0.1:${INGEST_PORTS.logs}`, metrics: `http://127.0.0.1:${INGEST_PORTS.metrics}` });
  seams.say(`For alerts as items of the board and for \`atomaut errors\`, set this host's tickets.monitoring to ${setting} and restart the board.`);
}

interface Prepared {
  tunnel: ReadyTunnel | null;
  /** What the shipper's install says at its end. */
  lines: string[];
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
  if (hasStore) seams.run("docker", [...composeArgs(place), "down"]);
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
  const lines = [`put Vector ${VECTOR_VERSION} and ${configs} in ${place.dir}`, ...tunnel, ...release, ...store, ...unitsOf(options).map((unit) => `install and start ${join(place.unitDir, unit)}`)];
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
  const texts = { vector: vectorConfig(join(place.dir, "vector-data"), secretPatterns()), ...(options.tunnelTo === null ? {} : { receive: receiveConfig() }) };
  for (const [name, text] of Object.entries(texts)) writeFileSync(join(place.dir, `${name}.new.yaml`), text);
  return Object.keys(texts);
}

/** Copies the store's files into `place` and starts it through `seams`. COPIED, because the running containers mount them and a tool version's folder is removed after later updates. */
function startStore(place: Place, seams: Seams): void {
  writeStoreFiles(place.dir, seams.uid);
  seams.run("docker", [...composeArgs(place), "up", "--detach", "--force-recreate"]);
}

/** Puts everything the Compose stack mounts in `dir`, for a Grafana that runs as `uid`. The replay test starts its throwaway store from the same files. */
export function writeStoreFiles(dir: string, uid: number): void {
  cpSync(join(MONITORING_DIR, "compose.yaml"), join(dir, "compose.yaml"));
  const missedRules = join(dir, "grafana/provisioning/alerting/should-have-run.yaml");
  const removed = existsSync(missedRules) ? removedRules(readFileSync(missedRules, "utf8")) : [];
  rmSync(join(dir, "grafana"), { recursive: true, force: true });
  cpSync(join(MONITORING_DIR, "grafana"), join(dir, "grafana"), { recursive: true });
  writeFileSync(missedRules, shouldHaveRunRules(shouldHaveRun(), removed));
  writeFileSync(join(dir, ".env"), `MONITORING_UID=${uid}\n`);
  writeAdminPassword(join(dir, "admin_password"));
}

/** Makes the password file at `path` once, and never prints it. Grafana reads it only when it first creates its database. */
function writeAdminPassword(path: string): void {
  if (!existsSync(path)) writeFileSync(path, randomBytes(24).toString("base64url"), { mode: 0o600 });
  chmodSync(path, 0o600);
}

function composeArgs(place: Place): string[] {
  return ["compose", "--project-name", PROJECT, "--project-directory", place.dir, "--file", join(place.dir, "compose.yaml")];
}

function replaceServices(options: Options, place: Place, seams: Seams): void {
  mkdirSync(place.unitDir, { recursive: true });
  const units = unitsOf(options);
  const dropped = installedUnits(place).filter((unit) => !units.includes(unit));
  if (dropped.length > 0) removeServices(dropped, place, seams);
  const receive = options.tunnelTo === null ? "" : ` --config "${place.dir}/receive.yaml"`;
  for (const unit of units) writeFileSync(join(place.unitDir, unit), serviceText(unit, { DIR: place.dir, RECEIVE: receive, TARGET: options.tunnelTo ?? "" }));
  seams.run("systemctl", ["--user", "daemon-reload"]);
  for (const unit of units) enableAndRestart(unit, seams);
}

function unitsOf(options: Options): Unit[] {
  return options.tunnelTo === null ? ["monitoring-vector.service"] : ["monitoring-vector.service", "monitoring-tunnel.service"];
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

function liveSeams(): Seams {
  return {
    ...COMMANDS,
    fetchVector: (path) => fetchVector(path),
    readsWholeJournal,
    settle: () => sleep(SETTLE_MS),
    viewerToken: (dir) => makeViewerToken(dir, GRAFANA_URL),
    scan: async () => (await scanJournal("-24h")).report(),
    say: (line) => console.log(line),
    uid: process.getuid?.() ?? 0,
  };
}

function readsWholeJournal(): boolean {
  return process.getuid?.() === 0 || /(^|\s)(adm|systemd-journal)(\s|$)/.test(execFileSync("id", ["-nG"], { encoding: "utf8" }).trim());
}

/** Runs `command` with `args`, showing what it prints. In a test run, a call on a real service is refused before `spawn` starts anything (HEY-373). */
export function runShown(command: string, args: readonly string[], spawn: (file: string, args: string[], options: object) => unknown = execFileSync): void {
  assertServiceManagerAllowed(command, args);
  spawn(command, [...args], { stdio: "inherit" });
}

/** What `command` printed when run with `args`; what it says on its error stream is shown. */
function printedBy(command: string, args: readonly string[]): string {
  return execFileSync(command, [...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

/**
 * Downloads the release archive with `download`, refuses it unless its SHA-256 is the one pinned for `architecture`, and puts its binary at `path`.
 */
export async function fetchVector(path: string, download: (url: string) => Promise<Buffer> = downloadOf, architecture: NodeJS.Architecture = process.arch): Promise<void> {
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

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await install(optionsOf(process.argv.slice(2)), defaultPlace(), liveSeams());
