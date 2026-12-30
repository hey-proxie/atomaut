/**
 * Applies the release's `compose.yaml` to the running store (HEY-511), as one of the upkeep steps `atomaut update` runs: the installer copies the file, so without this a changed limit or flag reaches no
 * store until somebody runs it again. Compose replaces only the containers whose settings changed, and the named volumes stay. A file the store does not stay up on gives way to the one before it and is
 * not tried again; the installer's `.env`, project name and folder are used as they are.
 * @module
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { defaultPlace } from "../install-program.ts";
import { composeArguments } from "../install-program/store-files.ts";
import { MONITORING_DIR } from "../journal.ts";
import { isStore } from "../project-dashboards/refresh-dashboards.ts";
import type { ProcessFailure } from "../refresh.types.ts";
import type { ContainerState, RefreshStoreSettingsOptions, StoreFiles, StoreSettingsSeams, TargetStore } from "./store-settings.types.ts";

/** How long a recreated container is given to stop again before it is believed: `up` succeeds as soon as the process is started. */
const SETTLE_MS = 10_000;
const COMPOSE = "compose.yaml";
/** Left in the store's folder while its `compose.yaml` has not been seen to run. */
const OWED = "store.owed";
/** The SHA-256 of a release's file the store did not stay up on, and on the next line what an update says of it. */
const REFUSED = "compose.refused";
const REFUSAL = "the store did not stay up on this release's compose.yaml, so it is not applied again until a release ships another file or the installer runs";

const liveSeams: StoreSettingsSeams = {
  release: join(MONITORING_DIR, COMPOSE),
  docker: (commandArguments) => execFileSync("docker", [...commandArguments], { encoding: "utf8", stdio: "pipe" }),
  say: (line) => console.log(line),
  settle: () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLE_MS),
};

/**
 * Applies the release's `compose.yaml` to the store installed in `place` when it is not the installed one; any other host does nothing and says nothing. THROWS when the file is not applied.
 * @param options where the store is installed, and what the refresh runs through
 * @param options.place where the store is installed
 * @param options.seams what the refresh runs through, where it is not the live one
 */
export function refreshStoreSettings({ place = defaultPlace(), seams = {} }: RefreshStoreSettingsOptions = {}): void {
  if (!isStore(place)) return;
  const all: StoreSettingsSeams = { ...liveSeams, ...seams };
  applyChanged({ place, files: storeFiles(place.dir), seams: all });
}

/** Applies the release's file to `store` when it differs from the installed one or an apply is owed. */
function applyChanged(store: TargetStore): void {
  const { place, files, seams } = store;
  const release = readFileSync(seams.release, "utf8");
  const owed = existsSync(files.owed);
  if (!owed && readFileSync(files.installed, "utf8") === release) return void rmSync(files.refused, { force: true });
  if (!owed && !hasContainers(store)) return;
  refuseAgain(release, store);
  stage(release, store);
  apply(release, store);
  seams.say(`the store's compose.yaml in ${place.dir} is this release's, and the containers whose settings changed were recreated`);
}

/**
 * Forgets what a refresh left in `directory`, for the installer, which has just started the store on the release's own file.
 * @param directory the store's folder
 */
export function clearStoreSettingsRecord(directory: string): void {
  const { owed, refused } = storeFiles(directory);
  for (const file of [owed, refused]) rmSync(file, { force: true });
}

function storeFiles(directory: string): StoreFiles {
  const installed = join(directory, COMPOSE);
  return { installed, beside: join(directory, "compose.new.yaml"), previous: `${installed}.bak`, owed: join(directory, OWED), refused: join(directory, REFUSED) };
}

/** Whether Compose knows a container of `store`, stopped or not. An uninstall removes them and leaves the file, on a host that may ship to another store by now. */
function hasContainers(store: TargetStore): boolean {
  return linesOf(store.seams.docker([...composeArguments(store.place), "ps", "--all", "--quiet"])).length > 0;
}

/** Throws what was said of `release` when `store` did not stay up on it before. A way back that did not finish is finished first. */
function refuseAgain(release: string, store: TargetStore): void {
  const { files } = store;
  if (!existsSync(files.refused)) return;
  const [hash, sentence] = readFileSync(files.refused, "utf8").split("\n", 2);
  if (hash !== hashOf(release)) return;
  if (existsSync(files.owed)) startOwed(store);
  throw new Error(sentence);
}

/** Puts `release` beside the installed file of `store`, has Compose check it and fetches its missing images, all while the old containers run. */
function stage(release: string, store: TargetStore): void {
  const { beside } = store.files;
  writeFileSync(beside, release);
  checkAndFetch(composeArguments(store.place, beside), store);
}

/** Has Compose, told the staged file by `compose`, check it and fetch its images through `seams`. A failure removes the staged file of `files`. */
function checkAndFetch(compose: readonly string[], { files, seams }: TargetStore): void {
  try {
    seams.docker([...compose, "config", "--quiet"]);
    seams.docker([...compose, "pull", "--quiet", "--policy", "missing"]);
  } catch (error) {
    rmSync(files.beside, { force: true });
    throw withOutput(error);
  }
}

/** Puts the staged `release` in the place of the installed file of `store` and starts the store on it, or puts the file before it back. */
function apply(release: string, store: TargetStore): void {
  moveIntoPlace(store.files);
  startOrPutBack(release, store);
  for (const file of [store.files.owed, store.files.refused]) rmSync(file, { force: true });
}

/** Moves the staged file of `files` into place. A file that was never proven to run does not become the backup. */
function moveIntoPlace(files: StoreFiles): void {
  if (!existsSync(files.owed)) copyFileSync(files.installed, files.previous);
  writeFileSync(files.owed, "");
  renameSync(files.beside, files.installed);
}

/** Starts `store` on the new file; when it does not stay up, puts the old one back and throws what happened to `release`. */
function startOrPutBack(release: string, store: TargetStore): void {
  try {
    startAndCheck(store);
  } catch (error) {
    const back = putBack(release, store);
    throw new Error(`${REFUSAL}; ${back}. ${withOutput(error).message}`, { cause: error });
  }
}

/** Records `release` as refused, then starts `store` on the file before it, and says how that went. */
function putBack(release: string, store: TargetStore): string {
  const { files } = store;
  copyFileSync(files.previous, files.installed);
  writeFileSync(files.refused, `${hashOf(release)}\n${REFUSAL}`);
  return startedBack(store);
}

/** Starts `store` on the file put back, and says whether that worked rather than throwing over the reason the new one was refused. */
function startedBack(store: TargetStore): string {
  try {
    startOwed(store);
    return "the settings before it are back";
  } catch (error) {
    return `the file before it is back but the store did not start on it, which the next update tries again (${withOutput(error).message})`;
  }
}

/** Starts `store` on the installed file, and notes that nothing is owed. */
function startOwed(store: TargetStore): void {
  store.seams.docker([...composeArguments(store.place), "up", "--detach"]);
  rmSync(store.files.owed, { force: true });
}

/** Starts `store` on the installed file and throws unless, after a wait, every service of it runs and none has restarted since. */
function startAndCheck(store: TargetStore): void {
  const { seams } = store;
  const compose = composeArguments(store.place);
  seams.docker([...compose, "up", "--detach"]);
  const before = containersOf(compose, seams);
  seams.settle();
  const after = containersOf(compose, seams);
  refuseDown(linesOf(seams.docker([...compose, "config", "--services"])), after);
  refuseRestarted(before, after);
}

/**
 * Throws the names of `services` that have no running container among `containers`.
 * @param services the services that must run
 * @param containers the containers as they are now
 */
export function refuseDown(services: readonly string[], containers: readonly ContainerState[]): void {
  const running = new Set(containers.filter(({ status }) => status === "running").map((container) => container.service));
  const down = services.filter((service) => !running.has(service));
  if (down.length > 0) throw new Error(`not running: ${down.join(", ")}`);
}

/**
 * Throws the services of the containers of `after` that restarted more often than in `before`.
 * @param before the containers as they were
 * @param after the containers after the wait
 */
export function refuseRestarted(before: readonly ContainerState[], after: readonly ContainerState[]): void {
  const restarted = after.filter(({ id, restarts }) => restarts > (before.find((container) => container.id === id)?.restarts ?? 0));
  if (restarted.length > 0) throw new Error(`restarting: ${restarted.map(({ service }) => service).join(", ")}`);
}

/**
 * The containers of the project `compose` names, the stopped ones too.
 * @param compose what every `docker compose` call on the store starts with
 * @param seams what runs `docker`
 */
export function containersOf(compose: readonly string[], seams: Pick<StoreSettingsSeams, "docker">): ContainerState[] {
  const ids = linesOf(seams.docker([...compose, "ps", "--all", "--quiet"]));
  if (ids.length === 0) return [];
  const format = "{{.Id}} {{index .Config.Labels \"com.docker.compose.service\"}} {{.State.Status}} {{.RestartCount}}";
  return linesOf(seams.docker(["inspect", "--format", format, ...ids])).map((line) => {
    const [id = "", service = "", status = "", restarts = ""] = line.split(" ", 4);
    return { id, service, status, restarts: Number(restarts) };
  });
}

function linesOf(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** `error` with what the command printed, since Docker says why on its error stream. */
function withOutput(error: unknown): Error {
  const { message, stderr } = error as ProcessFailure;
  return new Error([message, stderr].filter(Boolean).join("\n").trim(), { cause: error });
}
