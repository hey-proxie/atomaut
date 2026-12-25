/**
 * The drift of the installed units as one list: `hostUnitDrift` asks every check and keeps their findings, with the install a held checkout waits for and the project's units directory when it is empty.
 */
import { rowReviewSkillDrift } from "./row-review-skill.ts";
import { unclassifiedInLiveTree, projectUnitsDirOf } from "./unit-writes.ts";
import { unitsWithoutHostEnv } from "./unit-host-variable.ts";
import { missingUnitNodes, missingUnitPrograms } from "./missing-program-findings.ts";
import { modelEffortDrift, permissionModeDrift } from "./host-settings-drift.ts";
import { readdirSync } from "node:fs";
import { LATEST } from "../lib/release-tag.ts";
import { installedToolLink, toolDirectory } from "../install/tool-copy/tool-versions.ts";
import { installPendingFindings } from "../update-tool.ts";
import { pnpmDrift } from "../host/host-pnpm.ts";
import { codexClientDaemonDrift } from "../agents/codex-drift.ts";
import { homeHostConfig } from "../host/host-config.ts";
import { INSTALLED_DIR, REPO_ROOT, isUnit, shippedUnitNames, type ShippedDeps, unitPrefix } from "./shipped-unit-texts-and-declarations.ts";
import { reviewerDoorDrift } from "./gh-wrapper-and-notes.ts";
import { codexTrustDrift, defaultSystemctl, failedUnits, hostIdentityDrift, humanLoginOnHost, identityDrift, orphanedUnits, supersededHostScripts, systemdUserAvailable, type Finding, unitDrift, unitState } from "./host-drift-findings-and-notes.ts";

/**
 * Every shipped unit's drift, in one call -- what both the CLI and the gate ask for. An empty list on a
 * machine with no user systemd, which is not the same claim as "this host is correct" and is why
 * `driftReport` says which of the two it is.
 *
 * EIGHT QUESTIONS NOW, THE EIGHTH ASKED FIRST (#2620): is every entry of the two shipped directories classified (`unclassifiedEntries`)?
 * SEVEN BEFORE IT. Is what we ship installed (`unitDrift`), is what is installed still ours
 * (`orphanedUnits`), is a copy of what we ship still sitting where it used to be hand-placed
 * (`supersededHostScripts`, #1998), DOES THE PROGRAM EACH INSTALLED UNIT NAMES EXIST AT THE DIRECTORY IT
 * RESOLVES AGAINST (`missingUnitPrograms`, #2174), IS THE `gh` IDENTITY POLICY THE REVIEWED ONE
 * (`hostIdentityDrift`, #2332), DOES EVERY SHIPPED UNIT SAY WHICH ACCOUNT IT ACTS AS, AND IS THE ANSWER NEVER THE
 * PERSON (`identityDrift`, #1974, #2332), and can a session act at all (`permissionModeDrift`).
 *
 * THE FOURTH IS THE ONLY ONE THE OTHERS CANNOT SEE BETWEEN THEM. Every check above compares the tree to
 * the host; a unit copied perfectly from the tree agrees on both sides and reads clean while the file its
 * `ExecStart` names -- resolved against the unit's OWN `WorkingDirectory`, a different tree again -- is
 * absent. "Installed and current" was never the same claim as "the program it names exists".
 * Present, current and running are asked separately, since enabled and running are different questions.
 * A machine with no user systemd is not an agent host, so its `~/.claude` posture is not checked either: a laptop told it is in auto mode would learn to ignore this command.
 * The findings are typed `Finding[]` because the leaf declares only the fields it sets, and a spread of its narrower type would narrow every consumer's element.
 * @param deps the seams each check is asked with, and the host they read
 */
export function hostUnitDrift(deps: Parameters<typeof unitState>[1] & Parameters<typeof supersededHostScripts>[0] &
Parameters<typeof hostIdentityDrift>[0] & Parameters<typeof identityDrift>[0] & Parameters<typeof humanLoginOnHost>[0] & Parameters<typeof codexTrustDrift>[0] &
{ pnpm?: Parameters<typeof pnpmDrift>[0]; codexDrift?: Partial<Parameters<typeof codexClientDaemonDrift>[0]>; } = {}) {
  if (!systemdUserAvailable(deps.systemctl ?? defaultSystemctl)) return [];
  const codexDaemonDisagreement: Finding[] = codexClientDaemonDrift({ home: (deps.host ?? homeHostConfig()).home,
    readCodexConfig: deps.readCodexConfig, ...deps.codexDrift });
  return [...unclassifiedInLiveTree(deps), ...unitDrift(shippedUnitNames(deps).map((u) => unitState(u, deps))),
    ...orphanedUnits(deps), ...emptyProjectUnitsFinding(deps), ...supersededHostScripts(deps), ...missingUnitPrograms(deps), ...missingUnitNodes(deps), ...failedUnits(shippedUnitNames(deps), deps.systemctl), ...hostInstallPending(deps), ...unitsWithoutHostEnv(deps),
    ...hostIdentityDrift(deps), ...reviewerDoorDrift(deps), ...rowReviewSkillDrift(deps), ...identityDrift(deps), ...humanLoginOnHost(deps), ...codexTrustDrift(deps),
    ...codexDaemonDisagreement, ...permissionModeDrift(deps), ...modelEffortDrift(deps), ...pnpmDrift({ repoRoot: REPO_ROOT, ...deps.pnpm })];
}

/**
 * THE INSTALL THE HELD CHECKOUT IS WAITING FOR (a11ign/a11ign#4392): `host-install-pending`, one finding per installed unit (or the launcher) that runs a program the release
 * `update-tool` would move to lacks, and (a11ign/agent-org#714) one `package.json` finding when the release declares `dependencies` the tool's `node_modules` does not hold, which
 * `update-tool` installs itself and so reports only after that install failed. The questions live in `update-tool.ts`, which asks them before every move, so the hold and this report cannot disagree; it is in `hostUnitDrift`
 * so the gate's `hostDriftOrders` wakes `orchestrator` with the unit names from a tick that still runs. A host naming no `tool` has no checkout to hold, and reports nothing. A host that runs the installed tool has no checkout to hold, and nothing moves its `tool` there, so the finding could never clear.
 * @param deps the host, the installed directory and the seams the held checkout is read with
 * @returns the findings of the install the held checkout waits for
 */
export function hostInstallPending(deps: ShippedDeps & { installedDir?: string; run?: (args: string[]) => string } = {}): Finding[] {
  const host = deps.host ?? homeHostConfig();
  if (host.tool === undefined) return [];
  if (installedToolLink(toolDirectory(deps.env ?? process.env, host.home)) !== null) return [];
  return installPendingFindings({ tool: host.tool, toolVersion: host.toolVersion ?? LATEST, binDir: host.binDir, prefix: unitPrefix(deps),
    installedDir: deps.installedDir ?? INSTALLED_DIR, read: deps.read, readDir: deps.readDir, run: deps.run });
}

/**
 * THE PROJECT'S UNITS DIRECTORY IS THERE AND HOLDS NONE OF ITS UNITS, while the host has installed some (#1505, the third line of the change).
 * That is what deleting a host's whole project timer set looks like from the inside: `host:install` removes every installed unit no shipped set
 * names, and an empty directory names none of the project's. A directory that does not exist is silence here, since the missing-unit check asks that. A directory that is there and cannot be read is unknown, never safe, so the install remedy is withheld for it.
 * @param deps the shipped and installed directories, and the seams they are listed with
 * @returns the findings for the project's units directory
 */
export function emptyProjectUnitsFinding(deps: ShippedDeps & { installedDir?: string; readDir?: typeof readdirSync; } = {}): Finding[] {
  const dir = projectUnitsDirOf(deps);
  const { installedDir = INSTALLED_DIR, readDir = readdirSync } = deps;
  if (dir === null) return [];
  const held = namesOrError(dir, readDir);
  if ("err" in held) return unreadableUnitsFindings(dir, held.err);
  const prefix = unitPrefix(deps);
  if (held.names.some(isOwnUnit(prefix))) return [];
  const installedNames = namesOrError(installedDir, readDir);
  if ("err" in installedNames) return unreadableUnitsFindings(installedDir, installedNames.err);
  return emptyUnitsFindings(dir, prefix, installedNames.names.filter(isOwnUnit(prefix)));
}

/**
 * The predicate for the units the project's prefix says are its own.
 * @param prefix the project's unit prefix
 */
function isOwnUnit(prefix: string): (name: string) => boolean {
  return (name) => name.startsWith(prefix) && isUnit(name);
}

/**
 * The names a directory holds, or the error that stopped the listing.
 * @param dir the directory to list
 * @param readDir lists the directory
 */
function namesOrError(dir: string, readDir: typeof readdirSync): { names: string[] } | { err: unknown } {
  try {
    return { names: readDir(dir).map(String) };
  } catch (err) {
    return { err };
  }
}

/**
 * A directory that cannot be listed is a finding unless it does not exist: a missing directory is the missing-unit check's to say.
 * @param unit the directory's path
 * @param err the error the listing failed with
 */
function unreadableUnitsFindings(unit: string, err: unknown): Finding[] {
  if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
  return [{ unit, problem: "PROJECT UNITS UNREADABLE", unitsUnreadable: true,
    detail: `${unit} exists but could not be read (${(err as Error).message}), so nothing here can say which units it holds. Settle why it cannot be read before anything is installed or removed.` }];
}

/**
 * The finding for a project directory with none of its units while the host has some installed.
 * @param dir the project's units directory
 * @param prefix the project's unit prefix
 * @param installed the project's units that are installed
 */
function emptyUnitsFindings(dir: string, prefix: string, installed: string[]): Finding[] {
  if (installed.length === 0) return [];
  return [{ unit: dir, problem: "PROJECT UNITS EMPTY", noProjectUnits: true,
    detail: `it holds no \`${prefix}*\` unit, but ${installed.length} are installed (${installed.join(", ")}). \`host:install\` would REMOVE every installed `
      + "unit the tool does not ship, and those are this project's: the checkout these units were read from is not the one this host serves "
      + "(`ATOMAUT_HOST`), or its units were deleted. Settle which before anything is installed or removed." }];
}
