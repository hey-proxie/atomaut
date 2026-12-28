/**
 * Brings the installed store's alert rules up to date (HEY-542), as one of the upkeep steps `atomaut update` runs: the installer copies them, so without this a release's new or changed rule reaches no
 * store until somebody runs it again. Grafana reads the files as it starts, so it is restarted, and only when a file differs. A rule Grafana does not stay up on gives way to the files before it.
 * @module
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { composeArguments, defaultPlace, missedRulesText } from "../install-program.ts";
import { MONITORING_DIR } from "../journal.ts";
import { isStore } from "../project-dashboards/refresh-dashboards.ts";
import { containersOf, refuseDown, refuseRestarted } from "../store-settings/store-settings.ts";
import type { ProcessFailure } from "../refresh.types.ts";
import type { ContainerState } from "../store-settings/store-settings.types.ts";
import type { AlertRulesSeams, AlertStore, RefreshAlertRulesOptions, RuleFile } from "./refresh-alert-rules.types.ts";

/** How long a restarted Grafana is given to stop again before it is believed. */
const SETTLE_MS = 10_000;
/** Left in the store's folder while Grafana has not been seen to run on the files in place, so that an update cut off in between restarts it the next time. */
const OWED = "alerts.owed";
const ALERTING = "grafana/provisioning/alerting";
/** The one file the installer renders rather than copies. */
const MISSED_RULES = "should-have-run.yaml";

const liveSeams: AlertRulesSeams = {
  release: join(MONITORING_DIR, ALERTING),
  docker: (commandArguments) => execFileSync("docker", [...commandArguments], { encoding: "utf8", stdio: "pipe" }),
  say: (line) => console.log(line),
  settle: () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTLE_MS),
};

/**
 * Writes the alerting files of the store installed in `place` that are not this release's and restarts its Grafana; any other host does nothing and says nothing. THROWS when Grafana does not stay up.
 * @param options where the store is installed, and what the refresh runs through
 * @param options.place where the store is installed
 * @param options.seams what the refresh runs through, where it is not the live one
 */
export function refreshAlertRules({ place = defaultPlace(), seams = {} }: RefreshAlertRulesOptions = {}): void {
  if (!isStore(place)) return;
  const all: AlertRulesSeams = { ...liveSeams, ...seams };
  const store = { compose: composeArguments(place), owed: join(place.dir, OWED), seams: all };
  const folder = join(place.dir, ALERTING);
  const changed = changedFiles(folder, all.release);
  if (changed.length === 0 && !existsSync(store.owed)) return;
  if (!hasGrafana(store)) return;
  apply(changed, store);
  all.say(`the alert rules in ${folder} are this release's, and Grafana was restarted`);
}

/** The files of `folder` that are not what `release` has. */
function changedFiles(folder: string, release: string): RuleFile[] {
  const copied = readdirSync(release).map((name) => ({ name, rendered: readFileSync(join(release, name), "utf8") }));
  const files = [...copied, { name: MISSED_RULES, rendered: missedRulesText(join(folder, MISSED_RULES)) }];
  return files
    .map(({ name, rendered }) => ({ path: join(folder, name), installed: textOf(join(folder, name)), rendered }))
    .filter(({ installed, rendered }) => installed !== rendered);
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
  writeFileSync(store.owed, "");
  for (const { path, rendered } of changed) replaceFile(path, rendered);
  startOrPutBack(changed, store);
}

/** Starts the Grafana of `store` on the files in place; when it does not stay up, puts what the `changed` ones held back and throws. */
function startOrPutBack(changed: readonly RuleFile[], store: AlertStore): void {
  try {
    startOwed(store);
  } catch (error) {
    const back = putBack(changed, store);
    throw new Error(`Grafana did not stay up on this release's alert rules; ${back}. ${said(error)}`, { cause: error });
  }
}

/**
 * Writes a file of the store in one step, so that a Grafana that starts meanwhile reads no half file. The name beside it is one Grafana does not read.
 * @param path the file that is replaced
 * @param text what it holds after
 */
function replaceFile(path: string, text: string): void {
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

/** Puts back what the `changed` files held, restarts `store` on that, and says how it went. With nothing to put back the restart stays owed. */
function putBack(changed: readonly RuleFile[], store: AlertStore): string {
  if (changed.length === 0) return "the next update tries again";
  for (const file of changed) restore(file);
  return startedBack(store);
}

/** Puts what was at `path` back: the `installed` text, or no file. */
function restore({ path, installed }: RuleFile): void {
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
