/** The files the store's Compose stack mounts, and what every `docker compose` call on them starts with. */

import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Place } from "../install.types.ts";
import { MONITORING_DIR } from "../journal.ts";
import { PROJECT } from "../place.ts";
import { PROJECTS } from "../project-dashboards/refresh-dashboards.ts";
import { expectedRuns, missedRunRules, removedRules } from "../render.ts";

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
