/**
 * Brings all of the installed store's `grafana/provisioning/` up to date (alert rules, HEY-542; data sources, dashboard providers and any folder a release adds, HEY-648), as one of the upkeep steps
 * `atomaut update` runs: the installer copies the files, so without this a release's new or changed one reaches no store until somebody runs it again. Grafana reads them as it starts, so it is
 * restarted, and only when a file differs. A file Grafana does not stay up on gives way to the files before it. A replaced file is kept in `<its folder's name>.bak/`, outside what Grafana reads.
 * @module
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { composeArguments, missedRulesText } from "../install-program/store-files.ts";
import { MONITORING_DIR } from "../journal.ts";
import { defaultPlace } from "../place.ts";
import { isStore } from "../project-dashboards/refresh-dashboards.ts";
import type { ProcessFailure } from "../refresh.types.ts";
import { containersOf, refuseDown, refuseRestarted } from "../store-settings/store-settings.ts";
import type { ContainerState } from "../store-settings/store-settings.types.ts";
import type { AlertRulesSeams, AlertStore, PreviousFile, RefreshAlertRulesOptions, RuleFile } from "./refresh-alert-rules.types.ts";

/** How long a restarted Grafana is given to stop again before it is believed: it reads its provisioning late in its start, which a loaded host draws out. */
const SETTLE_MS = 30_000;
/** Left in the store's folder while Grafana has not been seen to run on the files in place, with what each held before: an update cut off in between restarts it the next time, and can still put them back. */
const OWED = "alerts.owed";
const PROVISIONING = "grafana/provisioning";
/** The one file the installer renders rather than copies. */
const MISSED_RULES = "alerting/should-have-run.yaml";

const liveSeams: AlertRulesSeams = {
  release: join(MONITORING_DIR, PROVISIONING),
  docker: (commandArguments) => execFileSync("docker", [...commandArguments], { encoding: "utf8", stdio: "pipe" }),
  say: (line) => console.log(line),
  settle: () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLE_MS),
};

/**
 * Writes the provisioning files of the store installed in `place` that are not this release's and restarts its Grafana; any other host does nothing and says nothing. THROWS when Grafana does not stay up.
 * @param options where the store is installed, and what the refresh runs through
 * @param options.place where the store is installed
 * @param options.seams what the refresh runs through, where it is not the live one
 */
export function refreshAlertRules({ place = defaultPlace(), seams = {} }: RefreshAlertRulesOptions = {}): void {
  if (!isStore(place)) return;
  const all: AlertRulesSeams = { ...liveSeams, ...seams };
  const store = { compose: composeArguments(place), owed: join(place.dir, OWED), directory: place.dir, seams: all };
  const folder = join(place.dir, PROVISIONING);
  const changed = changedFiles(folder, all.release);
  if (changed.length === 0 && !existsSync(store.owed)) return;
  if (!hasGrafana(store)) return;
  apply(changed, store);
  all.say(`the provisioning files in ${folder} are this release's, and Grafana was restarted`);
}

/**
 * Forgets an owed restart in `directory`, for the installer, which has just started the store on the release's own files.
 * @param directory the store's folder
 */
export function clearAlertRulesRecord(directory: string): void {
  rmSync(join(directory, OWED), { force: true });
}

/** The files of `folder` that are not what `release` has. */
function changedFiles(folder: string, release: string): RuleFile[] {
  const copied = filesUnder(release).map((name) => ({ name, rendered: readFileSync(join(release, name), "utf8") }));
  const files = [...copied, { name: MISSED_RULES, rendered: missedRulesText(join(folder, MISSED_RULES)) }];
  return files
    .map(({ name, rendered }) => ({ path: join(folder, name), installed: textOf(join(folder, name)), rendered }))
    .filter(({ installed, rendered }) => installed !== rendered);
}

/** The files of `folder` at any depth, each as its path from there. */
function filesUnder(folder: string): string[] {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)));
}

function textOf(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/**
 * Whether Compose knows a Grafana of the store, stopped or not. An uninstall removes it and leaves the files.
 * @param store the store that is asked
 * @param store.compose what every `docker compose` call on it starts with
 * @param store.seams what runs `docker`
 */
function hasGrafana({ compose, seams }: AlertStore): boolean {
  return seams.docker([...compose, "ps", "--all", "--quiet", "grafana"]).trim() !== "";
}

/** Puts the `changed` files in place and restarts the Grafana of `store` on them, or puts the files before them back. */
function apply(changed: readonly RuleFile[], store: AlertStore): void {
  const before = noteOwed(changed, store.owed);
  keepBackups(changed, before, store.directory);
  for (const { path, rendered } of changed) replaceFile(path, rendered);
  startOrPutBack(before, store);
}

/**
 * Notes at `owed` what each file held before the first of the updates that have not seen Grafana run, and returns that.
 * @param changed the files about to be written
 * @param owed the note's own file
 */
function noteOwed(changed: readonly RuleFile[], owed: string): PreviousFile[] {
  const noted = existsSync(owed) ? (JSON.parse(readFileSync(owed, "utf8")) as PreviousFile[]) : [];
  const known = new Set(noted.map(({ path }) => path));
  const added = changed.filter(({ path }) => !known.has(path)).map(({ path, installed }) => ({ path, installed }));
  const before = [...noted, ...added];
  replaceFile(owed, JSON.stringify(before));
  return before;
}

/**
 * Keeps under the store's folder `directory` what a release's file replaces, for a person whose own change it was. The backup is what each file of `before` held, which Grafana last ran on; where one of
 * the `changed` files holds something else by now (a cut-off update wrote it, or a person did since), that is kept beside it as `.replaced`.
 */
function keepBackups(changed: readonly RuleFile[], before: readonly PreviousFile[], directory: string): void {
  for (const file of before) keepBackup(file, directory);
  const proven = new Map(before.map(({ path, installed }) => [path, installed]));
  const unproven = changed.filter(({ path, installed }) => installed !== proven.get(path));
  for (const file of unproven) keepBackup(file, directory, ".replaced");
}

/** Keeps the `installed` text of the file at `path` under its name and `suffix`, in the backups under the store's folder `directory` of the folder it is in; a new file has none. */
function keepBackup({ path, installed }: PreviousFile, directory: string, suffix = ""): void {
  if (installed === null) return;
  const backups = join(directory, `${basename(dirname(path))}.bak`);
  mkdirSync(backups, { recursive: true });
  writeFileSync(join(backups, `${basename(path)}${suffix}`), installed);
}

/** Starts the Grafana of `store` on the files in place; when it does not stay up, puts back what `before` holds and throws. */
function startOrPutBack(before: readonly PreviousFile[], store: AlertStore): void {
  try {
    startOwed(store);
  } catch (error) {
    const back = putBack(before, store);
    throw new Error(`Grafana did not stay up on this release's provisioning files; ${back}. ${said(error)}`, { cause: error });
  }
}

/**
 * Writes a file of the store in one step, so that a Grafana that starts meanwhile reads no half file. The name beside it is one Grafana does not read.
 * @param path the file that is replaced
 * @param text what it holds after
 */
function replaceFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.new`, text);
  renameSync(`${path}.new`, path);
}

/** Restarts the Grafana of `store`, throws unless after a wait it runs and has not restarted since, and notes that nothing is owed. */
function startOwed(store: AlertStore): void {
  const { compose, seams, owed } = store;
  seams.docker([...compose, "restart", "grafana"]);
  const before = grafanaOf(store);
  seams.settle();
  const after = grafanaOf(store);
  refuseDown(["grafana"], after);
  refuseRestarted(before, after);
  rmSync(owed, { force: true });
}

/**
 * The Grafana container of the store, as Docker reports it.
 * @param store the store that is asked
 * @param store.compose what every `docker compose` call on it starts with
 * @param store.seams what runs `docker`
 */
function grafanaOf({ compose, seams }: AlertStore): ContainerState[] {
  return containersOf(compose, seams).filter(({ service }) => service === "grafana");
}

/** Puts back what the files of `before` held, restarts `store` on that, and says how it went. */
function putBack(before: readonly PreviousFile[], store: AlertStore): string {
  for (const file of before) restore(file);
  return startedBack(store);
}

/** Puts what was at `path` back: the `installed` text, or no file. */
function restore({ path, installed }: PreviousFile): void {
  if (installed === null) rmSync(path, { force: true });
  else replaceFile(path, installed);
}

/** Starts `store` on the files put back, and says whether that worked rather than throwing over the reason the new ones were refused. */
function startedBack(store: AlertStore): string {
  try {
    startOwed(store);
    return "the files before them are back";
  } catch (error) {
    return `the files before them are back but Grafana did not start on them, which the next update tries again (${said(error)})`;
  }
}

/** What `error` says, with what the command printed: Docker says why on its error stream. */
function said(error: unknown): string {
  const { message, stderr } = error as ProcessFailure;
  return [message, stderr].filter(Boolean).join("\n").trim();
}
