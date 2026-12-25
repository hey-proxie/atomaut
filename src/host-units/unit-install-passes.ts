/**
 * The passes that install the units: the unattended run the org makes after an update, its upkeep steps, and the full install that `host:install` runs.
 */
import { rowReviewSkillInstall } from "./row-review-skill.ts";
import { projectUnitsLine } from "./host-check-report.ts";
import { projectUnitsDirOf, writeAllShippedUnits } from "./unit-writes.ts";
import { reloadAndStart, startUnits } from "./unit-startup-and-undo.ts";
import type { UnitsInstallDeps, UnitWrites, UpkeepStep } from "./unit-install-types.ts";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { textIfThere } from "./keep-previous.ts";
import { join } from "node:path";
import { INSTALLED_DIR, SHIPPED_DIR, removalRank, shippedContext, startedByEnable, unitPrefix } from "./shipped-unit-texts-and-declarations.ts";
import { restartStaleLongRunning, type RestartDeps } from "./long-running-restart.ts";
import { removeUnaskedUnits } from "./unit-removal.ts";
import { installUnitNode } from "./unit-node.ts";
import { hostIdentityInstall, reviewerDoorInstall } from "./gh-wrapper-and-notes.ts";
import { refreshReleaseScript, refreshRules } from "../monitoring/refresh.ts";
import { defaultGit, defaultSystemctl, orphanedUnits, type Finding } from "./host-drift-findings-and-notes.ts";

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
export function hostInstallUnattended({ steps = upkeepSteps(), err }: { steps?: readonly UpkeepStep[]; err?: (line: string) => void; } = {}): string[] {
  return runInstallSteps(steps, err);
}

/** Runs each of `steps`, saying one that fails through `err` and going on to the next: the run both installs make of a step that may fail. The failures are the return. */
function runInstallSteps(steps: readonly UpkeepStep[], err: (line: string) => void = (line) => { process.stderr.write(`${line}\n`); }): string[] {
  const failed: string[] = [];
  for (const step of steps) {
    const line = installStepFailure(step);
    if (line !== null) {
      failed.push(line);
      err(line);
    }
  }
  return failed;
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

/** The step both installs start with: the `node` the units start, placed as `deps` says. */
const unitNodeStep = (deps: UnitsInstallDeps): UpkeepStep => ({ name: "the units' node", run: () => installUnitNode(deps) });

/** The files and units a release ships to the host, in the order the manual install writes them; `deps` places the node, the units and the collector elsewhere (a test's). */
export function upkeepSteps(deps: UnitsInstallDeps = {}): UpkeepStep[] {
  return [
    unitNodeStep(deps),
    { name: "the units", run: () => hostUnitsUpkeep(deps) },
    { name: "the identity files, the launcher and the workers README", run: () => hostIdentityInstall({ onlyChanged: true }) },
    { name: "the reviewers' door", run: () => reviewerDoorInstall({ onlyChanged: true }) },
    { name: "the row-review skill", run: () => rowReviewSkillInstall({ onlyChanged: true }) },
    { name: "the monitoring rules", run: () => refreshRules(deps.monitoring?.place, deps.monitoring?.seams) },
    { name: "the monitoring tunnel's release script", run: () => refreshReleaseScript(deps.monitoring?.place, deps.monitoring?.seams) },
  ];
}

/**
 * THE ORG RUNNING THE UNITS' INSTALL ITSELF AFTER AN UPDATE (A11-354), which does less than a person's `host:install`: it writes only the units that differ, starts only a unit that was not
 * installed before (a unit that is installed and `disabled` was stopped by somebody, and stays so: `NOT ENABLED` is still its finding), restarts a changed timer that is running so that it
 * runs the new schedule, and removes only a unit of the tool's own that this host is no longer shipped (`removeUnaskedUnits`, HEY-296); a unit the tool does not know is still its finding. A pass that finds every unit current runs no `systemctl` that changes anything (it only reads where a long-running service runs, `restartStaleLongRunning`), and one whose manager fails puts the files back.
 * @param deps the seams the pass reads and writes the units with
 * @returns the units the release ships
 */
export function hostUnitsUpkeep(deps: UnitsInstallDeps = {}): string[] {
  const { installedDir = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync } = deps;
  const { units, writes } = writeAllShippedUnits(deps, { onlyChanged: true });
  const failed = reloadAndStart(writes, { ...deps, installedDir, systemctl, write: deps.write ?? writeFileSync, rm });
  restartStaleLongRunning(units, restartDepsOf({ ...deps, installedDir, systemctl }));
  removeUnaskedUnits({ ...deps, installedDir, systemctl });
  refuseFailed(failed);
  return units;
}

/** Throws what `failed` says, once everything else the pass does is done. */
function refuseFailed(failed: readonly string[]): void {
  if (failed.length > 0) throw new Error(failed.join("; "));
}

/**
 * What the restart of a stale long-running service is given, from the `deps` of the pass. Its reads default to the `systemctl` the caller handed, so a test that hands only that never asks the real manager;
 * a production pass hands none, and both are the real one.
 */
function restartDepsOf(deps: UnitsInstallDeps & { installedDir: string; systemctl: (args: string[]) => string; }): RestartDeps {
  const { installedDir, systemctl, systemctlRead = systemctl, cwdOf, out, env = process.env } = deps;
  return { host: shippedContext(deps).host(), env, prefix: unitPrefix(deps), installedDir, systemctl, systemctlRead, cwdOf, out };
}

/**
 * A person's install of the units over `deps`: the `node` they start first, so that the first run `enable --now` asks for finds it (HEY-35). A node that cannot be linked is said through `deps.err`
 * and returned, and does not keep the rest from being installed.
 */
export function hostUnitsInstallWithNode(deps: UnitsInstallDeps & { err?: (line: string) => void } = {}): { units: string[]; failed: string[] } {
  const failed = runInstallSteps([unitNodeStep(deps)], deps.err);
  return { units: hostUnitsInstall(deps), failed };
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
 * @param deps the seams the units are written, started and removed with
 * @returns the units it installed
 */
export function hostUnitsInstall(deps: UnitsInstallDeps = {}): string[] {
  const { installedDir = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync, out = (text) => process.stdout.write(text) } = deps;
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, git = defaultGit } = deps;
  out(projectUnitsLine(projectUnitsDirOf(deps), { read: readDir }));
  const { units, writes } = writeAllShippedUnits(deps, { onlyChanged: false });
  const orphans = orphanedUnits({ ...deps, shippedDir, installedDir, readDir, git });
  removeOrphans(orphans, deps, { shippedDir, installedDir, systemctl, rm, out });
  systemctl(["daemon-reload"]);
  const failed = startUnits(units, { ...deps, installedDir, systemctl }, { changedSockets: socketsRewritten(writes, installedDir, deps.read) });
  refuseFailed(failed.map(({ reason }) => reason));
  return units;
}

/** The sockets whose text the pass replaced: of those it lists as `changed`, the ones whose text in `installedDir`, read by `read`, differs from the one `before` it. A person's install writes every unit, so it lists those it wrote as they were. */
function socketsRewritten({ changed, before }: UnitWrites, installedDir: string, read: typeof readFileSync = readFileSync): string[] {
  return changed.filter((unit) => unit.endsWith(".socket") && before.get(unit) !== textIfThere(join(installedDir, unit), read));
}

/** Where the units compared and removed are: the directories, and the seams the removal is made with. */
type OrphanPlace = { shippedDir: string; installedDir: string; systemctl: (args: string[]) => string; rm: typeof rmSync; out: (line: string) => void; };

/**
 * Says each orphan, then removes each one.
 * @param orphans the installed units that the directories compared do not ship
 * @param deps the seams the units are asked with
 * @param place the directories compared, and the seams the removal is made with
 */
function removeOrphans(orphans: Finding[], deps: UnitsInstallDeps, place: OrphanPlace): void {
  const compared = `${place.shippedDir} and ${projectUnitsDirOf(deps) ?? "no project units directory"}`;
  for (const { unit } of orphans) place.out(`ORPHAN ${unit} -- not shipped by the directories compared: ${compared}\n`);
  for (const { unit } of orphans.toSorted((a, b) => removalRank(a.unit) - removalRank(b.unit))) removeOrphan(unit, deps, place);
}

/**
 * Removes one orphan: disabled first when it was enabled, so no enabled symlink is left to warn on every reload.
 * @param unit the orphan's file name
 * @param deps the seams the unit is asked with
 * @param place the installed directory, and the seams the removal is made with
 */
function removeOrphan(unit: string, deps: UnitsInstallDeps, place: OrphanPlace): void {
  if (startedByEnable(unit, unitPrefix(deps))) place.systemctl(["disable", "--now", unit]);
  place.rm(join(place.installedDir, unit), { force: true });
  place.out(`REMOVED ${unit} -- no longer shipped by this repository\n`);
}
