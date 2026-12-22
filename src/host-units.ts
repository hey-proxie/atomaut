#!/usr/bin/env node
// @ts-check
// command: compare the systemd units this repo SHIPS against the ones the agent host actually runs
//
// #1858: A UNIT FILE IN THE REPOSITORY IS NOT A RUNNING TIMER, and for five hours nothing could tell the
// difference.
//
// MEASURED 2026-09-21. #1844 shipped `a11ign-fleet-gated-nightly.{service,timer}` -- the scheduler built
// so the nightly fleet batch would stop depending on a session remembering to run it. It merged at
// 19:22Z. At 19:38Z the chairman asked why nothing was happening, and the answer was:
//
//     systemctl --user is-enabled a11ign-fleet-gated-nightly.timer  ->  not-found
//
// The unit was in `packages/agent-org/host/` and had never been copied to `~/.config/systemd/user/`.
// INSTALLING THE SCHEDULER DEPENDED ON A SESSION REMEMBERING -- the exact defect the scheduler was
// built to remove, one level up, and invisible because nothing compared the two directories.
//
// The second unit told the same story in a quieter way. `a11ign-corpus-snapshot.timer` WAS installed and
// WAS enabled -- and was `inactive`, with no NEXT and no LAST, on a host up for nine days. Somebody ran
// `systemctl --user enable` without `--now` and nothing ever said so. **`enabled` and `running` are
// different questions and only one of them was ever asked.**
//
// So this file asks all three, because each failed differently in the same hour:
//
//   PRESENT   is the shipped unit in ~/.config/systemd/user at all?        (fleet-gated-nightly: no)
//   CURRENT   does the installed copy still MATCH the shipped one?         (they are copies, not symlinks)
//   RUNNING   for a .timer, is it enabled AND active?                      (corpus-snapshot: enabled, not active)
//
// WHY COPIES AND NOT SYMLINKS, since a symlink would make CURRENT unfalsifiable: that is the convention
// already on the host (`ls -l ~/.config/systemd/user` shows regular files), and changing it is a decision
// about the host rather than a check on it. This reports the drift a copy allows instead of silently
// adopting a different install strategy -- and `hostUnitsInstall` below re-copies, so the remedy is one
// command either way.
import { reviewerDoorPath } from "./reviewer-door-path.ts";
import {
  readdirSync, readFileSync, mkdirSync, rmSync, realpathSync, writeFileSync, lstatSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { TEMPLATE_SUFFIX } from "./host-config.ts";
import { ticketOnlyHostLine } from "./host-units/ticket-only-host-line.ts";
import { activateCodeHost } from "./plugins/activate-host.ts";
import {
  INSTALLED_DIR, SHIPPED_DIR, namesIn, shippedContext, shippedUnitNames, shippedUnitText,
  startedByEnable, type ShippedDeps, unitPrefix,
} from "./host-units/shipped-unit-texts-and-declarations.ts";
import { keepPrevious, textIfThere, type KeepDeps } from "./host-units/keep-previous.ts";
import { restartStaleLongRunning, type RestartDeps } from "./host-units/long-running-restart.ts";
import { installUnitNode } from "./host-units/unit-node.ts";
import { repairFlagsRefusal } from "./host-units/host-finding-repairs.ts";
import {
  hostIdentityInstall, hostNotes, reviewerDoorInstall, toolVersionNotes,
} from "./host-units/gh-wrapper-and-notes.ts";
import {
  defaultGit, defaultSystemctl, orphanedUnits, readToolVersionAgreement, systemdUserAvailable,
  toolVersionFindings,
} from "./host-units/host-drift-findings-and-notes.ts";
import { projectUnitsLine, unclassifiedInLiveTree } from "./host-units-m1.ts";
import { driftReport, fixHostFindings, hostConfigRefusal, hostFindings, jsonReport, projectUnitsDirOf, rowReviewSkillInstall, shippedUnitsWithoutHostVariable, startUnits } from "./host-units-m2.ts";
import type { UnitsInstallDeps } from "./host-units-m2.ts";
export { driftReport, emptyProjectUnitsFinding, hostUnitDrift, missingUnitNodes, persistentSeatDrift, rowReviewSkillDrift, rowReviewSkillInstall, rowReviewSkillPath, rowReviewSkillState, sessionModelDrift, unitsWithoutHostEnv } from "./host-units-m2.ts";
export type { RowReviewSkillState } from "./host-units-m2.ts";
export { hostInstallPending, hostVariableAsRun, missingUnitPrograms, modelEffortDrift, permissionModeDrift, projectUnitsLine, unclassifiedEntries, workingDirectoryOf } from "./host-units-m1.ts";

/** Where `systemd-tmpfiles --user` reads its rules from, which is what `systemd-tmpfiles-clean.timer` (a USER unit on this host) runs over. */
export const USER_TMPFILES_DIR = `${process.env.HOME ?? ""}/.config/user-tmpfiles.d`;

/** The shipped `*.tmpfiles.conf.in` files: the name without that suffix is the name the rule is installed under, as `<name>.conf`. */
const TMPFILES_SUFFIX = `.tmpfiles.conf${TEMPLATE_SUFFIX}`;

/** What {@link keepPrevious} needs of an install's own seams: it reads, lists and writes where the install does, and says its lines where the install says its own. */
const keepDeps = (deps: { read?: typeof readFileSync; readDir?: typeof readdirSync; write?: typeof writeFileSync }, out: (line: string) => void): KeepDeps =>
  ({ read: deps.read, readDir: deps.readDir, write: deps.write, out: (line) => out(`${line}\n`) });

/** The units one pass wrote: `fresh` held no copy before, `changed` replaced a different one. */
type UnitWrites = { fresh: string[]; changed: string[]; before: Map<string, string | null> };

/** One step of the unattended install: the name its failure is said under, and what it does. */
type UpkeepStep = Readonly<{ name: string; run: () => unknown }>;

async function main() {
  refuseUnknownFlags(["--install", "--json", "--allow-no-apps", "--unattended", "--fix", "--dry-run"], { entry: import.meta.url, command: "pnpm run host:check" });
  const refusal = repairFlagsRefusal(process.argv.slice(2));
  if (refusal !== null) throw new Error(refusal);
  const ticketOnly = ticketOnlyHostWhy();
  if (ticketOnly !== null) return sayTicketOnlyHost(ticketOnly);
  // The routing wrapper is the code host plugin's (A11-160): the plugin the host file names is activated once, and the checks below ask it for the wrapper's text and rules.
  await activateCodeHost();
  if (process.argv.slice(2).includes("--json")) {
    process.stdout.write(jsonReport());
    return;
  }
  const asked = systemdUserAvailable();
  if (process.argv.slice(2).includes("--unattended")) {
    refuseUnattendedWithoutInstall();
    const why = agentsHostOrWhy();
    if (why !== null) process.stdout.write(`host install: nothing installed, ${why}\n`);
    else if (hostInstallUnattended().length > 0) process.exitCode = 1;
    return;
  }
  if (process.argv.slice(2).includes("--install")) {
    if (hostUnitsInstallWithNode().failed.length > 0) process.exitCode = 1;
    hostIdentityInstall({ allowNoApps: process.argv.slice(2).includes("--allow-no-apps") });
    reviewerDoorInstall();
    rowReviewSkillInstall();
    const findings = hostFindings();
    process.stdout.write(asked ? driftReport(findings, hostNotes()) : hostUnitsNotChecked());
    return;
  }
  if (process.argv.slice(2).includes("--fix")) await fixHostFindings({ dryRun: process.argv.slice(2).includes("--dry-run"), asked });
  const versions = readToolVersionAgreement();
  const drift = [...hostFindings(), ...toolVersionFindings(versions)];
  process.stdout.write(projectUnitsLine(projectUnitsDirOf()) + (asked ? driftReport(drift, [...hostNotes(), ...toolVersionNotes(versions)]) : hostUnitsNotChecked()));
  if (drift.length > 0) process.exitCode = 1;
}

/** `--unattended` is a mode of the install: a run with it and without `--install` is refused. */
function refuseUnattendedWithoutInstall(): void {
  const args = process.argv.slice(2);
  if (args.includes("--unattended") && !args.includes("--install")) throw new Error("--unattended is a mode of the install: use `atomaut host:install --unattended`");
}

/** A ticket-only host's whole run: say `why` in the form of the mode, and touch nothing. `--json` wins over the other modes, as it does on any host. */
function sayTicketOnlyHost(why: string): void {
  if (!process.argv.slice(2).includes("--json")) refuseUnattendedWithoutInstall();
  process.stdout.write(ticketOnlyHostLine(process.argv.slice(2), why));
}

/** Why a ticket-only host (HEY-101, HEY-150) runs none of the host check and the install: it has no units, host declaration or project for them to read. */
const TICKET_ONLY_HOST_WHY = "this is a ticket-only host: its services are `atomaut start`'s, and it runs none of the units host:install ships";

/** {@link TICKET_ONLY_HOST_WHY} when this host is a ticket-only one, or `null`. */
function ticketOnlyHostWhy(): string | null {
  return HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? TICKET_ONLY_HOST_WHY : null;
}

/** Whether this machine is an agents host the install is for: a systemd user manager, and a host declaration the tool can read. Said, on each run, when it is not: an update on any other machine installs nothing. */
function agentsHostOrWhy(): string | null {
  const ticketOnly = ticketOnlyHostWhy();
  if (ticketOnly !== null) return ticketOnly;
  return systemdUserAvailable() ? hostConfigRefusal() : "this machine runs no systemd user manager";
}

/**
 * THE INSTALL THE ORG RUNS ITSELF AFTER AN UPDATE (A11-354). `host:install` was refused inside a ticket run and nothing else ran it, so a unit a release shipped (A11-348's `tmp-prune` pair,
 * 2026-10-27) sat uninstalled on the host for as long as nobody typed the command. `update` now runs `host:install --unattended` from the INSTALLED release (`<tool>/current`, never a checkout)
 * after every update, and this is what that runs: everything the release ships to the host, written only where it differs, each replaced file kept beside the new one, and nothing a person
 * decides. A step that fails is said and does not stop the next, so a `gh` wrapper that is refused does not keep a unit from being installed; the failures are the return.
 *
 * WHAT IT LEAVES ALONE, because the finding stays the person's: a timer installed and `disabled` (somebody stopped it), an orphan (deleting is a person's), the kdump and pstore settings (root),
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
  for (const { name, run } of steps) {
    try {
      run();
    } catch (error) {
      const line = `COULD NOT INSTALL ${name}: ${String((error as Error)?.message ?? error)}`;
      failed.push(line);
      err(line);
    }
  }
  return failed;
}

/** The step both installs start with: the `node` the units start, placed as `deps` says. */
const unitNodeStep = (deps: UnitsInstallDeps): UpkeepStep => ({ name: "the units' node", run: () => installUnitNode(deps) });

/** The files and units a release ships to the host, in the order the manual install writes them; `deps` places the node and the units elsewhere (a test's). */
export function upkeepSteps(deps: UnitsInstallDeps = {}): UpkeepStep[] {
  return [
    unitNodeStep(deps),
    { name: "the units", run: () => hostUnitsUpkeep(deps) },
    { name: "the identity files, the launcher and the workers README", run: () => hostIdentityInstall({ onlyChanged: true }) },
    { name: "the reviewers' door", run: () => reviewerDoorInstall({ onlyChanged: true }) },
    { name: "the row-review skill", run: () => rowReviewSkillInstall({ onlyChanged: true }) },
  ];
}

/**
 * THE ORG RUNNING THE UNITS' INSTALL ITSELF AFTER AN UPDATE (A11-354), which does less than a person's `host:install`: it writes only the units that differ, starts only a unit that was not
 * installed before (a unit that is installed and `disabled` was stopped by somebody, and stays so: `NOT ENABLED` is still its finding), restarts a changed timer that is running so that it
 * runs the new schedule, and removes nothing (an orphan is still its finding). A pass that finds every unit current runs no `systemctl` that changes anything (it only reads where a long-running service runs, `restartStaleLongRunning`), and one whose manager fails puts the files back.
 * @param [deps]
 * @returns the units the release ships
 */
export function hostUnitsUpkeep(deps: UnitsInstallDeps = {}): string[] {
  const { installedDir = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync } = deps;
  const { units, writes } = writeAllShippedUnits(deps, { onlyChanged: true });
  const upkept = reloadAndStart(writes, units, { ...deps, installedDir, systemctl, write: deps.write ?? writeFileSync, rm });
  restartStaleLongRunning(upkept, restartDepsOf({ ...deps, installedDir, systemctl }));
  return upkept;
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
 * Refuse what may not be installed, then write the units and the tmpfiles rules: every one, or only those that differ. The step both installs share.
 * `readDir` IS INJECTED THROUGH TO BOTH DISCOVERIES (the orphan lookup of `hostUnitsInstall` too): a hard-wired `readdirSync` once left the removal path unreachable by a test, so deleting
 * the ENTIRE removal loop killed zero tests -- found by mutating it.
 */
function writeAllShippedUnits(deps: UnitsInstallDeps, { onlyChanged }: { onlyChanged: boolean }): { units: string[]; writes: UnitWrites } {
  const { installedDir = INSTALLED_DIR, mkdir = mkdirSync } = deps;
  refuseUnclassified(deps);
  refuseUnitsWithoutHostVariable(deps);
  const units = shippedUnitNames(deps);
  mkdir(installedDir, { recursive: true });
  const writes = writeShippedUnits(units, { ...deps, onlyChanged });
  installTmpfiles({ ...deps, onlyChanged });
  return { units, writes };
}

/** An install REFUSES while an entry is classified nowhere: it would copy whatever a glob matched. @param {Parameters<typeof unclassifiedInLiveTree>[0]} deps */
function refuseUnclassified(deps: Parameters<typeof unclassifiedInLiveTree>[0]) {
  const refused = unclassifiedInLiveTree(deps);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/** An install REFUSES a unit that would start without `ATOMAUT_HOST` (#3039), before anything is written. @param {Parameters<typeof shippedUnitsWithoutHostVariable>[0]} deps */
function refuseUnitsWithoutHostVariable(deps: Parameters<typeof shippedUnitsWithoutHostVariable>[0]) {
  const refused = shippedUnitsWithoutHostVariable(deps);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/**
 * Copies each shipped tmpfiles rule into the user's rule directory (a11ign/a11ign#3849). VERBATIM, never rendered: the rule says `%h`, which
 * systemd expands, so there is no host value to fill in and the installed bytes are the shipped bytes. Idempotent, like the units beside it.
 * @returns the rule files it wrote
 */
export function installTmpfiles(deps: ShippedDeps & { tmpfilesDir?: string; write?: typeof writeFileSync; mkdir?: typeof mkdirSync; out?: (line: string) => void; onlyChanged?: boolean; } = {}): string[] {
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, tmpfilesDir = USER_TMPFILES_DIR, write = writeFileSync, mkdir = mkdirSync,
    read = readFileSync, out = (text) => process.stdout.write(text), onlyChanged = false } = deps;
  const rules = namesIn(shippedDir, readDir).filter((name) => name.endsWith(TMPFILES_SUFFIX));
  if (rules.length > 0) mkdir(tmpfilesDir, { recursive: true });
  return rules.flatMap((rule) => {
    const installed = `${rule.slice(0, -TMPFILES_SUFFIX.length)}.conf`;
    const [target, text] = [join(tmpfilesDir, installed), read(join(shippedDir, rule), "utf8")];
    const previous = textIfThere(target, read);
    if (onlyChanged && previous === text) return [];
    keepPrevious(target, { previous, next: text }, keepDeps(deps, out));
    write(target, text);
    out(`installed ${installed} (user tmpfiles rule)\n`);
    return [installed];
  });
}

/**
 * WRITTEN, NOT COPIED (#2620): three of the units are rendered from templates, so there is no file to copy, and one path for every unit
 * means the installed bytes are always the ones `unitState` compared.
 */
function writeShippedUnits(units: string[], deps: ShippedDeps & { installedDir?: string; write?: typeof writeFileSync; out?: (line: string) => void; onlyChanged?: boolean; }): UnitWrites {
  const { installedDir = INSTALLED_DIR, write = writeFileSync, out = (text) => process.stdout.write(text), read = readFileSync, onlyChanged = false } = deps;
  const writes: UnitWrites = { fresh: [], changed: [], before: new Map() };
  for (const unit of units) {
    const text = shippedUnitText(unit, deps);
    if (text === null) throw new Error(`cannot install ${unit}: the shipped copy could not be read`);
    const previous = textIfThere(join(installedDir, unit), read);
    const skipUnchanged = onlyChanged && (previous === text || isLink(join(installedDir, unit)));
    if (skipUnchanged) continue;
    (previous === null ? writes.fresh : writes.changed).push(unit);
    writes.before.set(unit, previous);
    keepPrevious(join(installedDir, unit), { previous, next: text }, keepDeps(deps, out));
    write(join(installedDir, unit), text);
    out(`installed ${unit}\n`);
  }
  return writes;
}

/** Whether `path` is a symlink: a unit that is `masked` is one to `/dev/null`, which is somebody's decision, and a write through it would reach the device. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The end of an UNATTENDED pass (A11-354): the manager reads what was written, a unit that was not installed before is started, and a timer that was replaced while it ran is restarted
 * (`try-restart` does nothing to one that is stopped), because a timer keeps the schedule it started with. A running long-running service keeps its process until it is restarted, so the pass
 * ends by restarting each one whose process runs other code than the installed tool (`restartStaleLongRunning`, HEY-110); one that already runs it is left alone.
 */
function reloadAndStart(writes: UnitWrites, units: string[], deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; write: typeof writeFileSync; rm: typeof rmSync; }): string[] {
  const { out = (text) => process.stdout.write(text), systemctl } = deps;
  const { fresh, changed } = writes;
  if (fresh.length + changed.length === 0) return units;
  try {
    systemctl(["daemon-reload"]);
    startUnits(fresh, deps);
    for (const timer of changed.filter((unit) => unit.endsWith(".timer"))) {
      systemctl(["try-restart", timer]);
      out(`restarted ${timer} if it was running, so that it runs the schedule written above\n`);
    }
  } catch (error) {
    undoWrites(writes, deps);
    throw error;
  }
  return units;
}

/**
 * THE FILES ARE PUT BACK WHEN THE MANAGER FAILED AFTER THEM. A pass compares files and not the manager's state, so units that were written and never reloaded or started would look current
 * on the next run, which would then do nothing for ever. Putting the previous text back (or removing a unit that was not there) makes the next run write them again and try again; the
 * copy kept beside a replaced file stays. The error is the caller's.
 */
function undoWrites({ before }: UnitWrites, { installedDir, write, rm }: { installedDir: string; write: typeof writeFileSync; rm: typeof rmSync }): void {
  for (const [unit, previous] of before) {
    if (previous === null) rm(join(installedDir, unit), { force: true });
    else write(join(installedDir, unit), previous);
  }
}

/**
 * NOT ASKED and ALL CORRECT read identically as an empty list, so the report must not say the second
 * when it means the first -- that substitution is this repository's most-repeated defect.
 * @param {Finding[]} drift

 * @param {Finding[]} [notes] what is reported and is NOT a failure (#2332): they never enter the count, the
 *   exit code or the remedy line, and are printed even when nothing else drifted.
 */
/** The report for a machine that systemd could not be asked about: it says so, and claims nothing about any host. */
export function hostUnitsNotChecked(): string {
  return "host units: NOT CHECKED -- this machine runs no systemd user manager, so it is not an "
    + "agent host. That is not a claim that any host is correct.\n";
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
 * @param [deps]
 * @returns the units it installed
 */
export function hostUnitsInstall(deps: UnitsInstallDeps = {}): string[] {
  const { installedDir = INSTALLED_DIR, systemctl = defaultSystemctl, rm = rmSync, out = (text) => process.stdout.write(text) } = deps;
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, git = defaultGit } = deps;
  out(projectUnitsLine(projectUnitsDirOf(deps), { read: readDir }));
  const { units } = writeAllShippedUnits(deps, { onlyChanged: false });
  // REMOVED BEFORE THE RELOAD, so systemd never re-reads a unit that is on its way out. `disable --now`
  // first because deleting the file leaves an enabled symlink in `timers.target.wants` behind, and a
  // dangling want is a warning on every subsequent `daemon-reload` -- noise that trains an operator to
  // ignore this command's output.
  const orphans = orphanedUnits({ ...deps, shippedDir, installedDir, readDir, git });
  const compared = `${shippedDir} and ${projectUnitsDirOf(deps) ?? "no project units directory"}`;
  for (const { unit } of orphans) out(`ORPHAN ${unit} -- not shipped by the directories compared: ${compared}\n`);
  for (const { unit } of orphans) {
    if (startedByEnable(unit, unitPrefix(deps))) systemctl(["disable", "--now", unit]);
    rm(join(installedDir, unit), { force: true });
    out(`REMOVED ${unit} -- no longer shipped by this repository\n`);
  }
  systemctl(["daemon-reload"]);
  startUnits(units, { ...deps, installedDir, systemctl });
  return units;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();

// The door the gate posts through is the door the host installs: one definition, re-exported here (#1311).
export { reviewerDoorPath };
