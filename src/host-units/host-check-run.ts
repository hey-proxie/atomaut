/**
 * The run of `host:check` and `host:install`: the flags each mode reads, the refusals for a ticket-only host or an unattended run without install, the `--fix` repairs, and the `--json` report the gate reads.
 */
import { homeHostConfig, hostConfigPath } from "../host/host-config.ts";
import { kernelFindings } from "../host-kernel/host-kernel-program.ts";
import { TOOL_ROOT } from "../install/paths.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { activateCodeHost } from "../plugins/activation/activate-host.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { hostNotes, toolVersionNotes } from "./gh-wrapper-and-notes.ts";
import { tickAppRoleSilent } from "./gh-wrapper-and-notes/app-role-silent-tick.ts";
import { hostIdentityInstall } from "./gh-wrapper-and-notes/identity-install.ts";
import { reviewerDoorInstall } from "./gh-wrapper-and-notes/reviewer-door.ts";
import { tickRerenderGhWrapper } from "./gh-wrapper-and-notes/wrapper-tick-rerender.ts";
import { driftReport, hostUnitsNotChecked, projectUnitsLine } from "./host-check/host-check-report.ts";
import { repairFlagsRefusal, repairHostFindings, withoutRepair } from "./host-check/host-finding-repairs.ts";
import { ticketOnlyHostLine } from "./host-check/ticket-only-host-line.ts";
import type { FixRun, SystemdAsked } from "./host-check-run.types.ts";
import { wrapperOf } from "./host-drift-findings-and-notes/identity-files-findings.ts";
import { systemdUserAvailable } from "./host-drift-findings-and-notes/systemd-unit-state.ts";
import { readToolVersionAgreement, toolVersionFindings } from "./host-drift-findings-and-notes/tool-version-findings.ts";
import { rowReviewSkillInstall } from "./row-review-skill.ts";
import { persistentSeatDrift, sessionModelDrift } from "./session-drift/session-and-seat-drift.ts";
import { hostUnitDrift } from "./unit-drift/installed-unit-drift.ts";
import { hostInstallUnattended, hostUnitsInstallWithNode } from "./unit-install/unit-install-passes.ts";
import { projectUnitsDirectoryOf } from "./unit-install/unit-writes.ts";
import { wrapperToolRefusal } from "./wrapper-tool-rule.ts";

export async function main(entry: string) {
  refuseUnknownFlags(["--install", "--json", "--allow-no-apps", "--unattended", "--fix", "--dry-run", "--help"], { entry, command: "pnpm run host:check" });
  refuseRepairFlags();
  const ticketOnly = ticketOnlyHostWhy();
  if (ticketOnly !== null) return sayTicketOnlyHost(ticketOnly);
  await activateCodeHost();
  if (process.argv.slice(2).includes("--json")) return writeJsonReport();
  return runFlaggedMode({ asked: systemdUserAvailable() });
}

/** A refused repair flag throws, as the check does for any refused flag. */
function refuseRepairFlags(): void {
  const refusal = repairFlagsRefusal(process.argv.slice(2));
  if (refusal !== null) throw new Error(refusal);
}

/** The `--json` report: the same findings the report is built from, written as one line of JSON. */
function writeJsonReport(): void {
  process.stdout.write(jsonReport());
}

/**
 * The mode the arguments name, after the `--json` report: the unattended install, the install, or the check, with its `--fix` repairs first.
 * @param given what the run asks of the host
 * @param given.asked whether systemd was there to be asked
 */
async function runFlaggedMode({ asked }: SystemdAsked): Promise<void> {
  if (process.argv.slice(2).includes("--unattended")) return runUnattended();
  if (process.argv.slice(2).includes("--install")) return runInstall({ asked });
  if (process.argv.slice(2).includes("--fix")) await fixHostFindings({ dryRun: process.argv.slice(2).includes("--dry-run"), asked });
  return reportDrift({ asked });
}

function runUnattended(): void {
  refuseUnattendedWithoutInstall();
  const why = agentsHostOrWhy();
  if (why !== null) process.stdout.write(`host install: nothing installed, ${why}\n`);
  else if (hostInstallUnattended().length > 0) process.exitCode = 1;
}

/**
 * The `--install` mode: the units, the identity files, the reviewers' door and the row-review skill are installed, and the check is printed after them.
 * @param given what the `--install` run is asked of the host
 * @param given.asked whether systemd was there to be asked
 */
function runInstall({ asked }: SystemdAsked): void {
  refuseInstallFromAnotherCopy();
  if (hostUnitsInstallWithNode().failed.length > 0) process.exitCode = 1;
  hostIdentityInstall({ allowNoApps: process.argv.slice(2).includes("--allow-no-apps") });
  reviewerDoorInstall();
  rowReviewSkillInstall();
  const findings = hostFindings();
  process.stdout.write(asked ? driftReport(findings, hostNotes()) : hostUnitsNotChecked());
}

/**
 * Refuses, before the install's first write, to install from a copy that is not the tool the host file names (HEY-480): an old checkout would otherwise put its units on the host and only then be refused the `gh` wrapper.
 * A code host with no wrapper has no such rule, so its install goes on.
 */
export function refuseInstallFromAnotherCopy(): void {
  if (wrapperOf() === null) return;
  const refusal = wrapperToolRefusal({ host: homeHostConfig(), hostFile: hostConfigPath(), target: null, runsFrom: TOOL_ROOT });
  if (refusal !== null) throw refusal;
}

function reportDrift({ asked }: SystemdAsked): void {
  const versions = readToolVersionAgreement();
  const drift = [...hostFindings(), ...toolVersionFindings(versions)];
  process.stdout.write(projectUnitsLine(projectUnitsDirectoryOf()) + (asked ? driftReport(drift, [...hostNotes(), ...toolVersionNotes(versions)]) : hostUnitsNotChecked()));
  if (drift.length > 0) process.exitCode = 1;
}

/**
 * `host:check --fix` (A11-500): runs the repair each finding carries, one line each, before the check diagnoses again and prints what is left. A finding whose fix is a person's (`access`, `frozen`) is said
 * as left for one, and `dryRun` says what would run and runs nothing. A machine that is not an agent host (`asked` false: systemd was not there to ask) has no findings to repair.
 */
async function fixHostFindings({ dryRun, asked }: Readonly<FixRun>): Promise<void> {
  if (!asked) return;
  const lines = await repairHostFindings(hostFindings(), { dryRun });
  process.stdout.write(lines.length === 0 ? "host repairs: no finding carries a repair.\n" : lines.map((line) => `host repairs: ${line}\n`).join(""));
}

/** `--unattended` is a mode of the install: a run with it and without `--install` is refused. */
function refuseUnattendedWithoutInstall(): void {
  const arguments_ = process.argv.slice(2);
  if (arguments_.includes("--unattended") && !arguments_.includes("--install")) throw new Error("--unattended is a mode of the install: use `atomaut host:install --unattended`");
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

/** Why the host declaration is not an agents host's, or `null` when `homeHostConfig` reads it. */
function hostConfigRefusal(): string | null {
  try {
    homeHostConfig();
    return null;
  } catch (error) {
    return `its host declaration is not an agents host's (${String((error as Error)?.message ?? error).split("\n", 1)[0]})`;
  }
}

/**
 * `hostUnitDrift` PLUS THE LIVE SESSIONS' MODELS (#2783), asked of herdr. It is here and not inside `hostUnitDrift` because
 * that function is pure of the running org -- twenty tests hand it a fixture host -- while this one reads whoever is running.
 */
function hostFindings() {
  return [...hostUnitDrift(), ...sessionModelDrift(), ...persistentSeatDrift(), ...kernelFindings({ crashSettings: systemdUserAvailable() })];
}

/**
 * `--json`: the SAME findings the report is built from, as data -- #2174's seam for `work-gate.ts`.
 *
 * THE GATE SPAWNS THIS RATHER THAN IMPORTING IT, and the reason is measured rather than stylistic. A
 * direct `import { hostUnitDrift }` in `work-gate.ts` costs nothing at load -- +1 file on a closure of
 * 21, 39.3ms against 39.4ms -- but it drags this file's `git log --all` (`addedOnSomeRef`) into the
 * gate's CAPABILITY closure, and the gate is imported by `row-claim/eligibility/runner-rule.ts`, which most of the
 * packaging suite reaches. MEASURED with `deriveClosureRequirements` over
 * `packages/lab/src/packaging/*.test.ts`: the files deriving a `history` requirement go from **4 to 28**.
 * That is a standing `History: full` tax on 24 test files that will never call this code, levied on
 * whoever next writes a PR whose Acceptance happens to name one of them.
 *
 * A PROCESS BOUNDARY IS THE CHEAPER FENCE. It costs one node startup per tick and leaves the gate's
 * closure at 4. And it buys a property an import cannot: THE GATE AND THE HUMAN READ THE SAME
 * INSTRUMENT. The woken session runs `pnpm run host:check`; the gate runs the same file in the same tree,
 * so the two can never disagree about what drifted -- which is the failure mode a second reader of the
 * same question always eventually produces (`regionRefusalReason`'s header records one that disagreed in
 * BOTH directions).
 *
 * `asked` IS CARRIED, because `findings: []` alone cannot say whether this is a correct host or a
 * machine that was never askable, and that substitution is this file's most-repeated warning.
 * The wrapper is re-rendered before the findings are read, so a switch merged this minute is not reported DIVERGED, and the detector asks only about what the re-render could not mend.
 * `notes` are not `findings`: the gate wakes a session on any finding, and a global `user.name` is not something to wake anybody for.
 */
function jsonReport() {
  const asked = systemdUserAvailable();
  const rerendered = asked ? tickRerenderGhWrapper() : [];
  if (asked) tickAppRoleSilent();
  return `${JSON.stringify({ asked, findings: asked ? hostFindings().map(withoutRepair) : [],
    notes: asked ? [...rerendered, ...hostNotes()] : [] })}\n`;
}
