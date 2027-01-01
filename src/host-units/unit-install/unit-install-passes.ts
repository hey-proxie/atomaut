/**
 * The passes that install the units: the unattended run the org makes after an update, its upkeep steps, and the full install that `host:install` runs.
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { refreshAlertRules } from "../../monitoring/alert-rules/refresh-alert-rules.ts";
import { refreshDashboards } from "../../monitoring/project-dashboards/refresh-dashboards.ts";
import { refreshDoor } from "../../monitoring/read-door/install/install-door.ts";
import { refreshReleaseScript, refreshRules } from "../../monitoring/refresh.ts";
import { refreshStoreSettings } from "../../monitoring/store-settings/store-settings.ts";
import { hostIdentityInstall } from "../gh-wrapper-and-notes/identity-install.ts";
import { reviewerDoorInstall } from "../gh-wrapper-and-notes/reviewer-door.ts";
import { projectUnitsLine } from "../host-check/host-check-report.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { defaultGit } from "../host-drift-findings-and-notes/orphan-origin-git.ts";
import { orphanedUnits } from "../host-drift-findings-and-notes/orphaned-units-findings.ts";
import { defaultSystemctl } from "../host-drift-findings-and-notes/systemd-unit-state.ts";
import { textIfThere } from "../keep-previous.ts";
import { rowReviewSkillInstall } from "../row-review-skill.ts";
import { INSTALLED_DIR, removalRank, SHIPPED_DIR, shippedContext, startedByEnable, unitPrefix } from "../shipped-unit-texts-and-declarations.ts";
import { restartStaleLongRunning } from "./long-running-restart.ts";
import type { RestartDependencies } from "./long-running-restart.types.ts";
import type { InstallStepsOptions, InstallWithNodeOptions, InstallWithNodeResult, OrphanPlace, RestartPassSeams } from "./unit-install-passes.types.ts";
import type { UnitsInstallDependencies, UnitWrites, UpkeepStep } from "./unit-install-types.types.ts";
import { installUnitNode } from "./unit-node.ts";
import type { LineSink } from "./unit-node.types.ts";
import { removeUnaskedUnits } from "./unit-removal.ts";
import { reloadAndStart, startUnits } from "./unit-startup-and-undo.ts";
import { projectUnitsDirectoryOf, writeAllShippedUnits } from "./unit-writes.ts";

/**
 * THE INSTALL THE ORG RUNS ITSELF AFTER AN UPDATE (A11-354). `host:install` was refused inside a ticket run and nothing else ran it, so a unit a release shipped (A11-348's `tmp-prune` pair,
 * 2026-10-27) sat uninstalled on the host for as long as nobody typed the command. `update` now runs `host:install --unattended` from the INSTALLED release (`<tool>/current`, never a checkout)
 * after every update, and this is what that runs: everything the release ships to the host, written only where it differs, each replaced file kept beside the new one, and nothing a person
 * decides. A step that fails is said and does not stop the next, so a `gh` wrapper that is refused does not keep a unit from being installed; the failures are the return.
 *
 * WHAT IT LEAVES ALONE, because the finding stays the person's: a timer installed and `disabled` (somebody stopped it), an orphan the tool does not ship (deleting is a person's), the kdump and pstore settings (root),
 * and the Codex trust table (a person's dotfile). None of them is written, and none is reported installed.
 * @param [deps] @returns {string[]} one line for each step that failed
 * @param deps.steps the readonly list of UpkeepStep
 * @param deps.err the function
 */
export function hostInstallUnattended({ steps = upkeepSteps(), err }: InstallStepsOptions = {}): string[] {
  return runInstallSteps(steps, err);
}

/** Runs each of `steps`, saying one that fails through `error` and going on to the next: the run both installs make of a step that may fail. The failures are the return. */
function runInstallSteps(steps: readonly UpkeepStep[], error: LineSink = (line) => { process.stderr.write(`${line}\n`); }): string[] {
  const failed: string[] = [];
  for (const step of steps) {
    const line = installStepFailure(step);
    if (line !== null) failed.push(sayFailure(line, error));
  }
  return failed;
}

/**
 * Says `line`, a failed step's, through `error`, and gives it back for the return.
 * @param line the line that says the failure
 * @param error the logger the line is said through
 */
function sayFailure(line: string, error: LineSink): string {
  error(line);
  return line;
}

/**
 * What a step that failed is said as, or `null` when it ran.
 * @param step the step: the name its failure is said under, and what it does
 * @param step.name the name its failure is said under
 * @param step.run what the step does
 */
function installStepFailure({ name, run }: UpkeepStep): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return `COULD NOT INSTALL ${name}: ${String((error as Error)?.message ?? error)}`;
  }
}

/**
 * The step both installs start with: the `node` the units start, placed as `dependencies` says.
 * @param dependencies the seams the node is placed with
 */
const unitNodeStep = (dependencies: UnitsInstallDependencies): UpkeepStep => ({ name: "the units' node", run: () => installUnitNode(dependencies) });

/**
 * The files and units a release ships to the host, in the order the manual install writes them; `dependencies` places the node, the units and the collector elsewhere (a test's).
 * @param dependencies the seams the node, the units and the collector are placed with
 * @returns the steps, in order
 */
export function upkeepSteps(dependencies: UnitsInstallDependencies = {}): UpkeepStep[] {
  return [
    unitNodeStep(dependencies),
    { name: "the units", run: () => hostUnitsUpkeep(dependencies) },
    { name: "the identity files, the launcher and the workers README", run: () => hostIdentityInstall({ onlyChanged: true }) },
    { name: "the reviewers' door", run: () => reviewerDoorInstall({ onlyChanged: true }) },
    { name: "the row-review skill", run: () => rowReviewSkillInstall({ onlyChanged: true }) },
    ...monitoringSteps(dependencies),
  ];
}

/**
 * The steps that bring an installed monitoring up to date, each doing nothing on a host without it. The read door comes after the rules, so that the collector has this release's secret patterns before anything can be read.
 * @param dependencies the seams the collector and the store are placed with
 */
function monitoringSteps(dependencies: UnitsInstallDependencies): UpkeepStep[] {
  const { place, seams, store, alerts, dashboards } = dependencies.monitoring ?? {};
  return [
    { name: "the monitoring rules", run: () => refreshRules({ place, seams }) },
    { name: "the read door", run: () => refreshDoor({ place, seams }) },
    { name: "the store's settings", run: () => refreshStoreSettings({ place, seams: store }) },
    { name: "Grafana's provisioning files", run: () => refreshAlertRules({ place, seams: alerts }) },
    { name: "the monitoring tunnel's release script", run: () => refreshReleaseScript(place, seams) },
    { name: "the dashboards", run: () => refreshDashboards({ place, seams: dashboards }) },
  ];
}

/**
 * THE ORG RUNNING THE UNITS' INSTALL ITSELF AFTER AN UPDATE (A11-354), which does less than a person's `host:install`: it writes only the units that differ, starts only a unit that was not
 * installed before (a unit that is installed and `disabled` was stopped by somebody, and stays so: `NOT ENABLED` is still its finding), restarts a changed timer that is running so that it
 * runs the new schedule, and removes only a unit of the tool's own that this host is no longer shipped (`removeUnaskedUnits`, HEY-296); a unit the tool does not know is still its finding. A pass that finds every unit current runs no `systemctl` that changes anything (it only reads where a long-running service runs, `restartStaleLongRunning`), and one whose manager fails puts the files back.
 * @param dependencies the seams the pass reads and writes the units with
 * @returns the units the release ships
 */
export function hostUnitsUpkeep(dependencies: UnitsInstallDependencies = {}): string[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync } = dependencies;
  const { units, writes } = writeAllShippedUnits(dependencies, { onlyChanged: true });
  const failed = reloadAndStart(writes, { ...dependencies, installedDir: installedDirectory, systemctl, write: dependencies.write ?? writeFileSync, rm });
  restartStaleLongRunning(units, restartDependenciesOf({ ...dependencies, installedDir: installedDirectory, systemctl }));
  removeUnaskedUnits({ ...dependencies, installedDir: installedDirectory, systemctl });
  refuseFailed(failed);
  return units;
}

/** Throws what `failed` says, once everything else the pass does is done. */
function refuseFailed(failed: readonly string[]): void {
  if (failed.length > 0) throw new Error(failed.join("; "));
}

/**
 * What the restart of a stale long-running service is given, from the dependencies of the pass. Its reads default to the `systemctl` the caller handed, so a test that hands only that never asks the real manager;
 * a production pass hands none, and both are the real one.
 * @param dependencies the pass's seams, with the installed directory and the manager's command
 */
function restartDependenciesOf(dependencies: RestartPassSeams): RestartDependencies {
  const { installedDir, systemctl, systemctlRead = systemctl, cwdOf, out, env: environment = process.env } = dependencies;
  return { host: shippedContext(dependencies).host(), env: environment, prefix: unitPrefix(dependencies), installedDir, systemctl, systemctlRead, cwdOf, out };
}

/**
 * A person's install of the units over the dependencies: the `node` they start first, so that the first run `enable --now` asks for finds it (HEY-35). A node that cannot be linked is said through `dependencies.err`
 * and returned, and does not keep the rest from being installed.
 * @param dependencies the seams the units are installed with, and the logger a failed link is said through
 * @returns the units installed, and the lines of the steps that failed
 */
export function hostUnitsInstallWithNode(dependencies: InstallWithNodeOptions = {}): InstallWithNodeResult {
  const failed = runInstallSteps([unitNodeStep(dependencies)], dependencies.err);
  return { units: hostUnitsInstall(dependencies), failed };
}

/**
 * Copy every shipped unit into place and start every timer AND every long-running service (#3025). IDEMPOTENT -- re-running it on a correct
 * host changes nothing, which is what lets it be the single remedy every message here names.
 *
 * `enable --now`, NEVER a bare `enable`: the bare form is what left `a11ign-corpus-snapshot.timer`
 * enabled and dead for nine days, and an installer that can reproduce the bug it exists to fix is not
 * an installer. For the listener the SERVICE is what is enabled: no timer starts it, so a bare `enable` would leave it dead until a reboot.
 *
 * A COPY IT REPLACES IS KEPT BESIDE THE NEW ONE as `<unit>.bak-<stamp>`, with the lines that changed said (A11-354).
 * Orphans are removed before the reload, so systemd never re-reads a unit on its way out. Each is disabled first, since deleting the file leaves an enabled symlink that warns on every daemon-reload.
 * @param dependencies the seams the units are written, started and removed with
 * @returns the units it installed
 */
export function hostUnitsInstall(dependencies: UnitsInstallDependencies = {}): string[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync, out = (text) => process.stdout.write(text) } = dependencies;
  const { shippedDir: shippedDirectory = SHIPPED_DIR, readDir: readDirectory = readdirSync, git = defaultGit } = dependencies;
  out(projectUnitsLine(projectUnitsDirectoryOf(dependencies), { read: readDirectory }));
  const { units, writes } = writeAllShippedUnits(dependencies, { onlyChanged: false });
  const orphans = orphanedUnits({ ...dependencies, shippedDir: shippedDirectory, installedDir: installedDirectory, readDir: readDirectory, git });
  removeOrphans(orphans, dependencies, { shippedDir: shippedDirectory, installedDir: installedDirectory, systemctl, rm, out });
  systemctl(["daemon-reload"]);
  const failed = startUnits(units, { ...dependencies, installedDir: installedDirectory, systemctl }, { changedSockets: socketsRewritten(writes, installedDirectory, dependencies.read) });
  refuseFailed(failed.map(({ reason }) => reason));
  return units;
}


/** The sockets whose text the pass replaced: of those it lists as `changed`, the ones whose text in `installedDirectory`, read by `read`, differs from the one `before` it. A person's install writes every unit, so it lists those it wrote as they were. */
function socketsRewritten({ changed, before }: UnitWrites, installedDirectory: string, read: typeof readFileSync = readFileSync): string[] {
  return changed.filter((unit) => unit.endsWith(".socket") && before.get(unit) !== textIfThere(join(installedDirectory, unit), read));
}

/**
 * Says each orphan, then removes each one.
 * @param orphans the installed units that the directories compared do not ship
 * @param dependencies the seams the units are asked with
 * @param place the directories compared, and the seams the removal is made with
 */
function removeOrphans(orphans: Finding[], dependencies: UnitsInstallDependencies, place: OrphanPlace): void {
  const compared = `${place.shippedDir} and ${projectUnitsDirectoryOf(dependencies) ?? "no project units directory"}`;
  for (const { unit } of orphans) place.out(`ORPHAN ${unit} -- not shipped by the directories compared: ${compared}\n`);
  const inRemovalOrder = orphans.toSorted((a, b) => removalRank(a.unit) - removalRank(b.unit));
  for (const { unit } of inRemovalOrder) removeOrphan(unit, dependencies, place);
}

/**
 * Removes one orphan: disabled first when it was enabled, so no enabled symlink is left to warn on every reload.
 * @param unit the orphan's file name
 * @param dependencies the seams the unit is asked with
 * @param place the installed directory, and the seams the removal is made with
 */
function removeOrphan(unit: string, dependencies: UnitsInstallDependencies, place: OrphanPlace): void {
  if (startedByEnable(unit, unitPrefix(dependencies))) place.systemctl(["disable", "--now", unit]);
  place.rm(join(place.installedDir, unit), { force: true });
  place.out(`REMOVED ${unit} -- no longer shipped by this repository\n`);
}
