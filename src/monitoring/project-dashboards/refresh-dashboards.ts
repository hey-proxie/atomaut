/**
 * Brings the store's dashboards up to date (HEY-497), as one of the upkeep steps `atomaut update` runs and at the end of the store's install: atomaut's own are the release's, and each repository
 * `tickets.monitoring.dashboards` names has the files of its `grafana/` folder in `dashboards/projects/<owner>/<name>/`, as each file of `dashboardFiles` is there under its own name (HEY-534). That folder is wholly this module's, and nothing is written outside it for a project.
 * @module
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";
import type { Place } from "../install.types.ts";
import { defaultPlace } from "../install-program.ts";
import { MONITORING_DIR } from "../journal.ts";
import { dashboardsIn, linesIn, pruneEmptyFolders, putDashboard, removeDashboard } from "./dashboard-files.ts";
import { claimText, noClaims } from "./dashboard-rules.ts";
import { recordProblems } from "./problems.ts";
import { projectChanges } from "./project-changes.ts";
import type { Changes, Claims, DashboardSeams, Named, RefreshDashboardsOptions, Removal, Write } from "./project-dashboards.types.ts";
import { liveCode, readFile, repositoryDashboards } from "./repository-read.ts";

/** The folder, inside the dashboards folder, that holds the projects' files. */
export const PROJECTS = "projects";

/** The file, beside the store's own, that lists the dashboards a release put there. */
const OWN_RECORD = "own-dashboards";

const liveSeams: DashboardSeams = {
  release: join(MONITORING_DIR, "grafana/dashboards"),
  repositories: () => readTicketSettings().monitoring?.dashboards ?? [],
  files: () => readTicketSettings().monitoring?.dashboardFiles ?? [],
  now: Date.now,
  code: liveCode,
  say: (line) => console.log(line),
};

/**
 * Refreshes the dashboards of the store installed in `place`; any other host does nothing and says nothing. THROWS when a project's file is refused, once every other file is in place.
 * @param options where the store is installed, and what the refresh runs through
 * @param options.place where the store is installed
 * @param options.seams what the refresh runs through, where it is not the live one
 */
export function refreshDashboards({ place = defaultPlace(), seams = {} }: RefreshDashboardsOptions = {}): void {
  if (!isStore(place)) return;
  const all: DashboardSeams = { ...liveSeams, ...seams };
  const folder = join(place.dir, "grafana/dashboards");
  const release = dashboardsIn(all.release);
  dropRetired(place, release, all.say);
  replaceOwn(folder, release, all.say);
  refreshProjects(place, release, all);
}

/** Whether `place` is a store: it has the collector's unit, which an uninstall removes while it leaves the folder behind, and the stack's compose file. */
export function isStore(place: Place): boolean {
  return existsSync(join(place.unitDir, "monitoring-vector.service")) && existsSync(join(place.dir, "compose.yaml"));
}

/**
 * Removes each dashboard an earlier release put in the store of `place` that `release` no longer holds, and records what this one puts there. A file left behind by a rename would use its uid twice.
 * Only a recorded file is removed, so one a person copied in stays. It tells `say`.
 */
function dropRetired(place: Place, release: ReadonlyMap<string, string>, say: DashboardSeams["say"]): void {
  const record = join(place.dir, OWN_RECORD);
  const retired = linesIn(record).filter((path) => !release.has(path));
  for (const path of retired) removeSaid({ path: join(place.dir, "grafana/dashboards", path), line: `removed atomaut's dashboard ${path}, which this release no longer holds` }, say);
  putDashboard(record, release.keys().map((path) => `${path}\n`).toArray().join(""));
}

/** Writes each of the dashboards of `release` that `folder` does not hold as the release has it, and tells `say`. */
function replaceOwn(folder: string, release: ReadonlyMap<string, string>, say: DashboardSeams["say"]): void {
  const installed = dashboardsIn(folder);
  const differing = [...release].filter(([path, text]) => installed.get(path) !== text);
  for (const [path, text] of differing) {
    putDashboard(join(folder, path), text);
    say(`${installed.has(path) ? "replaced" : "installed"} atomaut's dashboard ${path} with this release's`);
  }
}

function refreshProjects(place: Place, release: ReadonlyMap<string, string>, seams: DashboardSeams): void {
  const folder = join(place.dir, "grafana/dashboards");
  const root = join(folder, PROJECTS);
  const installed = dashboardsIn(root);
  const holdings = { ...readNamed(seams), claims: claimsBeforeProjects(folder, release) };
  const changes = projectChanges(root, installed, holdings);
  applyChanges(root, changes, seams.say);
  recordProblems(place.dir, changes.troubles, seams.now());
  if (changes.refusals.length > 0) throw new Error(changes.refusals.join("; "));
}

/** What each repository and file that `seams` names holds. The code host is not asked for when none is named. */
function readNamed(seams: DashboardSeams): Named {
  const [repositories, files] = [seams.repositories(), seams.files()];
  if (repositories.length === 0 && files.length === 0) return { fetched: new Map(), listed: [] };
  const code = seams.code();
  return {
    fetched: new Map(repositories.map((repository) => [repository, repositoryDashboards(repository, code)])),
    listed: files.map((file) => ({ ...file, fetched: readFile(file, code) })),
  };
}

/** The uids and titles of the dashboards of `release` and of every file a person put in `folder`. */
function claimsBeforeProjects(folder: string, release: ReadonlyMap<string, string>): Claims {
  const claims = noClaims();
  for (const [path, text] of release) claimText(claims, text, `atomaut's own ${path}`);
  const copied = [...dashboardsIn(folder)].filter(([path]) => !path.startsWith(`${PROJECTS}/`) && !release.has(path));
  for (const [path, text] of copied) claimText(claims, text, `${join(folder, path)} (delete that file if a person copied it in)`);
  return claims;
}

/** Makes `changes` under `root` and tells `say`. It removes before it writes, so that a uid that moved from one file to another is never in two. */
function applyChanges(root: string, changes: Changes, say: DashboardSeams["say"]): void {
  for (const line of changes.warnings) say(line);
  for (const removal of changes.removals) removeSaid(removal, say);
  for (const write of changes.writes) putSaid(write, say);
  pruneEmptyFolders(root);
}

/** Removes the file at `path` and tells `say` the `line`. */
function removeSaid({ path, line }: Removal, say: DashboardSeams["say"]): void {
  removeDashboard(path);
  say(line);
}

/** Puts `text` at `path` and tells `say` the `line`. */
function putSaid({ path, text, line }: Write, say: DashboardSeams["say"]): void {
  putDashboard(path, text);
  say(line);
}
