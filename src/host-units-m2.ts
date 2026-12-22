/**
 * Split out of `src/host-units.ts` so every part stays within 500 lines (max-lines burndown, module 32 declarations).,Moved: ExpectedModels, RowReviewSkillState, UnitReadDeps, UnitsInstallDeps, cannotStart, driftReport, emptyProjectUnitsFinding, expectedModels, fixHostFindings, hostConfigRefusal, hostFindings, hostUnitDrift, installedUnitTexts, jsonReport, linkedNodeFinding, missingUnitNodes, modelDriftDetail, persistentSeatDrift, projectUnitsDirOf, readSeatModels, readTrackerKeys, rowReviewSkillDrift, rowReviewSkillInstall, rowReviewSkillPath, rowReviewSkillState, sessionModelDrift, shippedUnitsWithoutHostVariable, startUnits, unitToolDirectories, unitsWithoutHostEnv, unlinkedNodeFinding, windowEndedOnPurpose. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  readdirSync, readFileSync, mkdirSync, rmSync, writeFileSync, renameSync, chmodSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pnpmDrift } from "./host-pnpm.ts";
import { codexClientDaemonDrift } from "./codex-drift.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { DECLARED_CLAUDE_MODELS, HAIKU_MODEL_ID, HAIKU_TIER_LABEL } from "./worker-profile.ts";
import { absentSeats } from "./herdr-agents.ts";
import { persistentEntries } from "./project-roles.ts";
import { kernelFindings } from "./host-kernel.ts";
import { homeHostConfig } from "./host-config.ts";
import {
  INSTALLED_DIR, PROJECT_UNITS_DIR, REPO_ROOT, SHIPPED_DIR, isUnit, shippedContext,
  runningToolOf, shippedUnitNames, shippedUnitText, startedByEnable, textOf, type ShippedDeps,
  unitPrefix,
} from "./host-units/shipped-unit-texts-and-declarations.ts";
import { keepPrevious, textIfThere } from "./host-units/keep-previous.ts";
import { runnable, unitNodePaths } from "./host-units/unit-node.ts";
import { unitNodeBinaries } from "./node-strips-types.ts";
import { repairHostFindings, withoutRepair } from "./host-units/host-finding-repairs.ts";
import {
  ROW_REVIEW_SKILL_FILES, ROW_REVIEW_SKILL_SOURCE, hostNotes, readSeats, readSessionModels,
  reviewerDoorDrift, tickAppRoleSilent, tickRerenderGhWrapper, type SeatDeps,
  type SessionModelDeps, writeOwnedFile,
} from "./host-units/gh-wrapper-and-notes.ts";
import {
  codexTrustDrift, defaultSystemctl, endedOnPurpose, failedUnits, hostIdentityDrift,
  humanLoginOnHost, identityDrift, orphanedUnits, remedy, supersededHostScripts,
  systemdUserAvailable, type Finding, type WindowEnd, unitDrift, unitState,
} from "./host-units/host-drift-findings-and-notes.ts";
import {
  declaredModelId, dropInTexts, hostInstallPending, installedOrgUnits, missingUnitPrograms,
  modelEffortDrift, permissionModeDrift, readRowLabels, unclassifiedInLiveTree,
  unitWithoutHostVariable, workerInstance,
} from "./host-units-m1.ts";

export type RowReviewSkillState = {
  state: "CURRENT" | "STALE" | "NOT INSTALLED" | "SOURCE UNREADABLE";
  target: string;
  /** The files of the skill that are missing from the host or differ from the shipped ones. */
  differing: string[];
};

/** What both installs of the units are given: the host, the shipped and installed directories, and the seams that touch them. */
export type UnitsInstallDeps = ShippedDeps & {
  installedDir?: string; systemctl?: (args: string[]) => string; systemctlRead?: (args: string[]) => string; cwdOf?: (pid: number) => string; node?: string;
  write?: typeof writeFileSync; mkdir?: typeof mkdirSync; rm?: typeof rmSync;
  git?: (args: string[]) => string; out?: (line: string) => void;
};

type ExpectedModels =
  | { ids: string[]; source: "org" }
  | { ids: string[]; source: "worker" }
  | { ids: string[]; source: "tier"; row: number }
  | { ids: string[]; source: "roster"; declaredAs: string };

/** What a reading of the installed units is given: where they are, and the seams that read them. */
type UnitReadDeps = ShippedDeps & { installedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; home?: string };

/**
 * `host:check --fix` (A11-500): runs the repair each finding carries, one line each, before the check diagnoses again and prints what is left. A finding whose fix is a person's (`access`, `frozen`) is said
 * as left for one, and `dryRun` says what would run and runs nothing. A machine that is not an agent host (`asked` false: systemd was not there to ask) has no findings to repair.
 */
export async function fixHostFindings({ dryRun, asked }: Readonly<{ dryRun: boolean; asked: boolean }>): Promise<void> {
  if (!asked) return;
  const lines = await repairHostFindings(hostFindings(), { dryRun });
  process.stdout.write(lines.length === 0 ? "host repairs: no finding carries a repair.\n" : lines.map((line) => `host repairs: ${line}\n`).join(""));
}

/** Why the host declaration is not an agents host's, or `null` when `homeHostConfig` reads it. */
export function hostConfigRefusal(): string | null {
  try {
    homeHostConfig();
    return null;
  } catch (error) {
    return `its host declaration is not an agents host's (${String((error as Error)?.message ?? error).split("\n")[0]})`;
  }
}

/**
 * Install the skill: each file written ATOMICALLY (a temp file, then a rename, as every owned file is) into the directory THIS file decided, so the check and the
 * install cannot name two places. Refuses rather than writing an unreadable source. IDEMPOTENT: a file already equal is rewritten with the same bytes, or left alone with `onlyChanged`
 * (the org's own unattended pass, A11-354). A file it replaces is kept beside the new one as `<file>.bak-<stamp>`.
 * @param [deps]
 * @param deps.mkdir the mkdir
 * @param deps.write the write
 * @param deps.chmod the chmod
 * @param deps.rename the rename
 * @param deps.out the out
 * @param deps.onlyChanged IDEMPOTENT: a file already equal is rewritten with the same bytes, or left alone with `onlyChanged` (the org's own unattended pass, A11-354).
 * @returns the paths it wrote
 */
export function rowReviewSkillInstall({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, out = (text) => process.stdout.write(text), onlyChanged = false, ...where }: Parameters<typeof rowReviewSkillState>[0] & {
  mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; out?: (line: string) => void; onlyChanged?: boolean;
} = {}): string[] {
  const { read = readFileSync, source = ROW_REVIEW_SKILL_SOURCE } = where;
  const target = rowReviewSkillPath(where);
  const texts = ROW_REVIEW_SKILL_FILES.map((name) => ({ name, text: textOf(join(source, name), read) }));
  const unreadable = texts.filter((file) => file.text === null).map((file) => file.name);
  if (unreadable.length > 0) throw new Error(`cannot install the row-review skill: ${unreadable.join(", ")} of ${source} could not be read`);
  return texts.flatMap(({ name, text }) => {
    const path = join(target, name);
    const previous = textIfThere(path, read);
    if (onlyChanged && previous === text) return [];
    writeOwnedFile({ target: path, mode: 0o644, text: text as string, mkdir, write, chmod, rename });
    keepPrevious(path, { previous, next: text as string }, { read, write, mode: 0o644, out: (line) => out(`${line}\n`) });
    out(`installed ${path}\n`);
    return [path];
  });
}

/**
 * The same question asked of what `host:install` is ABOUT TO WRITE: the shipped text, with the drop-ins already on the host (they are not
 * ours to remove, and they are what is left running). Asked before any write, so a refusal leaves the host as it was.
 * @param deps @returns {Finding[]}
 */
export function shippedUnitsWithoutHostVariable(deps: ShippedDeps & { installedDir?: string; }): Finding[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  const tools = unitToolDirectories(deps);
  return shippedUnitNames(deps).flatMap((unit) => {
    const text = shippedUnitText(unit, deps);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDir, unit, { readDir, read }), tools });
  });
}

/** `enable --now` each of `units` a timer or a long-running service, unless its window ended on purpose (#3484). */
export function startUnits(units: string[], deps: ShippedDeps & { installedDir: string; systemctl: (args: string[]) => string; out?: (line: string) => void; }): void {
  const { out = (text) => process.stdout.write(text) } = deps;
  for (const started of units.filter((u) => startedByEnable(u, unitPrefix(deps)))) {
    const ended = windowEndedOnPurpose(started, deps);
    if (ended !== null) {
      out(`SKIPPED ${started} -- its window ended (${ended.cause}, ${ended.ticks} ticks, ${ended.at}); arm it with shadow-window.ts --arm\n`);
      continue;
    }
    deps.systemctl(["enable", "--now", started]);
    out(`enabled --now ${started}\n`);
  }
}

/**
 * The window end the installer must NOT undo (#3484): the same reading `windowEndNotes` calls `EXPECTED DISABLED`, so the checker and the
 * installer cannot disagree about one unit. Only a timer systemd reports `disabled` WITH a `stop` row is declined: a timer disabled with no
 * record, or one whose stop a later marker superseded, is somebody's deliberate stop or a re-armed window and keeps `enable --now`, and an
 * enabled one is enabled again as before (idempotent, and what restarts one that is enabled but dead -- #1858).
 * @param unit @param {Parameters<typeof unitState>[1]} deps @returns {WindowEnd | null}
 */
function windowEndedOnPurpose(unit: string, deps: Parameters<typeof unitState>[1]): WindowEnd | null {
  const state = unitState(unit, deps);
  return endedOnPurpose(state) ? state.windowEnded ?? null : null;
}

/**
 * `--json`: the SAME findings the report is built from, as data -- #2174's seam for `work-gate.ts`.
 *
 * THE GATE SPAWNS THIS RATHER THAN IMPORTING IT, and the reason is measured rather than stylistic. A
 * direct `import { hostUnitDrift }` in `work-gate.ts` costs nothing at load -- +1 file on a closure of
 * 21, 39.3ms against 39.4ms -- but it drags this file's `git log --all` (`addedOnSomeRef`) into the
 * gate's CAPABILITY closure, and the gate is imported by `row-claim/runner-rule.ts`, which most of the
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
 */
export function jsonReport() {
  const asked = systemdUserAvailable();
  // THE TICK'S TWO TURNS AT agent-org#790, in this order and BEFORE the findings are read: the wrapper is re-rendered first, so a switch that merged this minute is not reported
  // DIVERGED by the process that just fixed it, and the detector asks about what the re-render could not mend. Both only on a host with a user systemd, which is an agent host.
  const rerendered = asked ? tickRerenderGhWrapper() : [];
  if (asked) tickAppRoleSilent();
  // `notes` ARE NOT `findings`: the gate wakes a session on any finding, and a global `user.name` is not
  // something to wake anybody for (#2332).
  return `${JSON.stringify({ asked, findings: asked ? hostFindings().map(withoutRepair) : [],
    notes: asked ? [...rerendered, ...hostNotes()] : [] })}\n`;
}

/**
 * `hostUnitDrift` PLUS THE LIVE SESSIONS' MODELS (#2783), asked of herdr. It is here and not inside `hostUnitDrift` because
 * that function is pure of the running org -- twenty tests hand it a fixture host -- while this one reads whoever is running.
 */
export function hostFindings() {
  return [...hostUnitDrift(), ...sessionModelDrift(), ...persistentSeatDrift(), ...kernelFindings({ crashSettings: systemdUserAvailable() })];
}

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
 * @param [deps]
 */
export function hostUnitDrift(deps: Parameters<typeof unitState>[1] & Parameters<typeof supersededHostScripts>[0] &
Parameters<typeof hostIdentityDrift>[0] & Parameters<typeof identityDrift>[0] & Parameters<typeof humanLoginOnHost>[0] & Parameters<typeof codexTrustDrift>[0] &
{ pnpm?: Parameters<typeof pnpmDrift>[0]; codexDrift?: Partial<Parameters<typeof codexClientDaemonDrift>[0]>; } = {}) {
  if (!systemdUserAvailable(deps.systemctl ?? defaultSystemctl)) return [];
  // THE SAME GATE COVERS BOTH. A machine with no user systemd is not an agent host, so its `~/.claude`
  // posture is nobody's business either -- and a laptop told "ORG IS IN AUTO MODE" teaches its owner to
  // ignore this command, which would lose the timer finding along with it.
  // TYPED `Finding[]`: the leaf declares only the fields it sets, and a spread of its narrower type would narrow every consumer's element.
  const codexDaemonDisagreement: Finding[] = codexClientDaemonDrift({ home: (deps.host ?? homeHostConfig()).home,
    readCodexConfig: deps.readCodexConfig, ...deps.codexDrift });
  return [...unclassifiedInLiveTree(deps), ...unitDrift(shippedUnitNames(deps).map((u) => unitState(u, deps))),
    ...orphanedUnits(deps), ...emptyProjectUnitsFinding(deps), ...supersededHostScripts(deps), ...missingUnitPrograms(deps), ...missingUnitNodes(deps), ...failedUnits(shippedUnitNames(deps), deps.systemctl), ...hostInstallPending(deps), ...unitsWithoutHostEnv(deps),
    ...hostIdentityDrift(deps), ...reviewerDoorDrift(deps), ...rowReviewSkillDrift(deps), ...identityDrift(deps), ...humanLoginOnHost(deps), ...codexTrustDrift(deps),
    ...codexDaemonDisagreement, ...permissionModeDrift(deps), ...modelEffortDrift(deps), ...pnpmDrift({ repoRoot: REPO_ROOT, ...deps.pnpm })];
}

/**
 * Every INSTALLED unit that would start without `ATOMAUT_HOST`, read as the service manager would run it (#3039). An unreadable unit is
 * `unitDrift`'s finding and is skipped here, and a host that names no `tool` has no unit this applies to.
 * @param [deps] @returns {Finding[]}
 */
export function unitsWithoutHostEnv(deps: ShippedDeps & { installedDir?: string; } = {}): Finding[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  const tools = unitToolDirectories(deps);
  return installedOrgUnits(installedDir, readDir, unitPrefix(deps)).flatMap((unit) => {
    const text = textOf(join(installedDir, unit), read);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDir, unit, { readDir, read }), tools });
  });
}

/**
 * The directories a unit of this host runs the tool from, for the `deps` that place the host: where it runs now (`runningToolOf`: the installed `current` link, else host.json's `tool`) and
 * host.json's `tool` itself, which a unit installed before HEY-110 still names. None for a host that names no `tool`, whose units run the project's checkout.
 */
function unitToolDirectories(deps: ShippedDeps): string[] {
  const host = shippedContext(deps).host();
  if (host.tool === undefined) return [];
  return [...new Set([runningToolOf(host, deps.env ?? process.env), host.tool])].filter((dir): dir is string => dir !== undefined);
}

/**
 * THE `node` THE INSTALLED UNITS START, WHICH `missingUnitPrograms` DOES NOT ASK ABOUT: it follows the script, and a unit whose interpreter is absent never gets that far (HEY-35: eleven units,
 * each installed and current, each `203/EXEC`, and no finding). One finding for each binary that cannot be run, naming its units, since they share one repair. `deps` places the units and the home.
 */
export function missingUnitNodes(deps: UnitReadDeps = {}): Finding[] {
  const { home = homedir() } = deps;
  const linked = unitNodePaths(deps.host ?? homeHostConfig());
  return unitNodeBinaries(installedUnitTexts(deps), home)
    .filter(({ binary }) => isAbsolute(binary) && !runnable(binary))
    .map(({ binary, callers }) => {
      const finding = linked.includes(binary) ? linkedNodeFinding : unlinkedNodeFinding;
      return finding(callers.join(", "), binary);
    });
}

/** The finding for a `binary` the install links a node at, naming the `units` that start it. */
const linkedNodeFinding = (units: string, binary: string): Finding => ({ unit: units, problem: "NODE MISSING",
  detail: `${cannotStart(binary)} \`atomaut host:install\` links the node it runs under there; something else in that place has to be moved aside first.` });

/** The finding for a `binary` the install does not link, naming the `units` that start it: no run of it repairs this. */
const unlinkedNodeFinding = (units: string, binary: string): Finding => ({ unit: units, problem: "NODE MISSING", manualFix: true,
  detail: `${cannotStart(binary)} The install links no node there: put one there, or change the unit.` });

/** What is said of a `binary` a unit starts and cannot. */
const cannotStart = (binary: string): string => `\`${binary}\` is started and cannot be run, so systemd cannot start it (203/EXEC).`;

/** The installed units of the project's prefix that can be read, under `installedDir` of `deps`, with their text. */
function installedUnitTexts(deps: UnitReadDeps): { name: string; text: string }[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  return installedOrgUnits(installedDir, readDir, unitPrefix(deps)).flatMap((name) => {
    const text = textOf(join(installedDir, name), read);
    return text === null ? [] : [{ name, text }];
  });
}

/**
 * The skill against the repository's: nothing when CURRENT. `host:install` copies it, so the remedy line is honest here.
 * @param [deps]
 * @returns
 */
export function rowReviewSkillDrift(deps: Parameters<typeof rowReviewSkillState>[0] = {}): Finding[] {
  const { state, target, differing } = rowReviewSkillState(deps);
  if (state === "CURRENT") return [];
  const detail = {
    "SOURCE UNREADABLE": `the repository's src/skills/row-review/ file(s) ${differing.join(", ")} could not be read, so the installed skill cannot be compared to it.`,
    "NOT INSTALLED": `the repository ships the reviewer's row-review skill and this host has none at ${target}: an order that names it cannot run it. \`host:install\` copies it.`,
    STALE: `${differing.join(", ")} at ${target} is missing or is not the shipped copy: the reviewer reviews with a skill that was not the one reviewed and tested. \`host:install\` copies it.`,
  }[state];
  return [{ unit: target, problem: `row-review skill ${state}`, detail }];
}

/**
 * Is the installed skill the shipped one. `SOURCE UNREADABLE` is not `STALE`: two unreadable files must not compare equal (the door's rule). `NOT INSTALLED` is every
 * file absent; some absent and some present is `STALE`, because a half-installed skill is one Codex loads without its licence or without its body.
 * @param [deps]
 */
export function rowReviewSkillState(deps: ShippedDeps & { read?: typeof readFileSync; source?: string; skillDir?: string; } = {}): RowReviewSkillState {
  const { read = readFileSync, source = ROW_REVIEW_SKILL_SOURCE } = deps;
  const target = rowReviewSkillPath(deps);
  const shipped = ROW_REVIEW_SKILL_FILES.map((name) => ({ name, shipped: textOf(join(source, name), read), installed: textOf(join(target, name), read) }));
  const unreadable = shipped.filter((file) => file.shipped === null).map((file) => file.name);
  if (unreadable.length > 0) return { state: "SOURCE UNREADABLE", target, differing: unreadable };
  const differing = shipped.filter((file) => file.installed !== file.shipped).map((file) => file.name);
  const state = differing.length === 0 ? "CURRENT" : shipped.every((file) => file.installed === null) ? "NOT INSTALLED" : "STALE";
  return { state, target, differing };
}

/** Where Codex reads the skill from: `<home>/.codex/skills/row-review`, under the host's home as `codexTrustDrift` reads `~/.codex/config.toml`. `skillDir` places it elsewhere (a test's). @param {ShippedDeps & { skillDir?: string }} [deps] */
export function rowReviewSkillPath(deps: ShippedDeps & { skillDir?: string; } = {}): string {
  return deps.skillDir ?? join((deps.host ?? homeHostConfig()).home, ".codex", "skills", "row-review");
}

/**
 * THE PROJECT'S UNITS DIRECTORY IS THERE AND HOLDS NONE OF ITS UNITS, while the host has installed some (#1505, the third line of the change).
 * That is what deleting a host's whole project timer set looks like from the inside: `host:install` removes every installed unit no shipped set
 * names, and an empty directory names none of the project's. A directory that does not exist is silence here, since the missing-unit check asks that.
 * @param [deps] @returns {Finding[]}
 */
export function emptyProjectUnitsFinding(deps: ShippedDeps & { installedDir?: string; readDir?: typeof readdirSync; } = {}): Finding[] {
  const dir = projectUnitsDirOf(deps);
  const { installedDir = INSTALLED_DIR, readDir = readdirSync } = deps;
  if (dir === null) return [];
  // A directory that is not there is silence here, since the missing-unit check asks that. One that is there and cannot be read is
  // UNKNOWN, never safe: it is reported as unreadable, and the install remedy is withheld for it (`remedy`).
  const unreadable = (unit: string, err: unknown): Finding[] => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    return [{ unit, problem: "PROJECT UNITS UNREADABLE", unitsUnreadable: true,
      detail: `${unit} exists but could not be read (${(err as Error).message}), so nothing here can say which units it holds. Settle why it cannot be read before anything is installed or removed.` }];
  };
  let held: string[];
  try {
    held = readDir(dir).map(String);
  } catch (err) {
    return unreadable(dir, err);
  }
  const prefix = unitPrefix(deps);
  const isOwn = (name: string) => name.startsWith(prefix) && isUnit(name);
  if (held.some(isOwn)) return [];
  let installedNames: string[];
  try {
    installedNames = readDir(installedDir).map(String);
  } catch (err) {
    return unreadable(installedDir, err);
  }
  const installed = installedNames.filter(isOwn);
  if (installed.length === 0) return [];
  return [{ unit: dir, problem: "PROJECT UNITS EMPTY", noProjectUnits: true,
    detail: `it holds no \`${prefix}*\` unit, but ${installed.length} are installed (${installed.join(", ")}). \`host:install\` would REMOVE every installed `
      + "unit the tool does not ship, and those are this project's: the checkout these units were read from is not the one this host serves "
      + "(`ATOMAUT_HOST`), or its units were deleted. Settle which before anything is installed or removed." }];
}

/**
 * The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no
 * `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 * @param [deps] @returns {string | null}
 * @param deps.shippedDir The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 * @param deps.projectUnitsDir The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 */
export function projectUnitsDirOf({ shippedDir, projectUnitsDir }: ShippedDeps = {}): string | null {
  if (projectUnitsDir !== undefined) return projectUnitsDir;
  return (shippedDir ?? SHIPPED_DIR) === SHIPPED_DIR ? PROJECT_UNITS_DIR : null;
}

/** @param [deps] @returns {Finding[]} */
export function sessionModelDrift(deps: SessionModelDeps = {}): Finding[] {
  const sessions = readSessionModels(deps);
  const seatModels = sessions.length === 0 ? null : (deps.seatModels ?? readSeatModels)();
  return sessions.flatMap(({ name, model }) => {
    const expected = expectedModels(name, deps, seatModels);
    if (model === null || expected === null || expected.ids.includes(model)) return [];
    return [{ unit: `session ${name}`, problem: "SESSION ON AN UNDECLARED MODEL", detail: modelDriftDetail(model, expected) }];
  });
}

/** What the finding says about where the expectation came from and what, if anything, the reader can do. */
function modelDriftDetail(model: string, expected: ExpectedModels): string {
  const ids = expected.ids.map((i) => `\`${i}\``).join(", ");
  const found = `its last answer came from \`${model}\``;
  switch (expected.source) {
    case "roster":
      return `${found}; its roster entry declares \`${expected.declaredAs}\`${expected.declaredAs === expected.ids[0] ? "" : ` (${ids})`}. A resumed session keeps its saved model, not the roster's. `
        + `Run \`/model ${expected.declaredAs}\` in that session: this check reads and cannot switch it.`;
    case "tier":
      return `${found}; row #${expected.row} carries \`${HAIKU_TIER_LABEL}\`, so the tier expects ${ids}. The tier was not applied to this worker; this check reads and cannot switch it.`;
    case "worker":
      return `${found}; the org declares ${expected.ids.filter((id) => id !== HAIKU_MODEL_ID).map((i) => `\`${i}\``).join(", ")}, and a worker may also be on \`${HAIKU_MODEL_ID}\` when the router chose it at its start. `
        + "A resumed session keeps its saved model, not settings.json's. Run `/model <alias>` in that session: this check reads and cannot switch it.";
    default:
      return `${found}; the org declares ${ids}. A resumed session keeps its saved model, not settings.json's. Run \`/model <alias>\` in that session: this check reads and cannot switch it.`;
  }
}

/**
 * THE MODEL A SESSION IS EXPECTED TO RUN. Four things decide it, the most specific first:
 *
 * - **Its roster entry (#4762).** A persistent seat whose entry declares a `model` is expected on THAT model alone (#4740: a11ign#4760 declared the
 *   liaison on Haiku, and judging it against Sonnet called the declared state drift, with a remedy that would have undone the declaration). A declared
 *   alias this file cannot resolve ({@link declaredModelId}) yields `null`: nothing to judge it against, so not a finding -- the other answer is a guess.
 * - **Its row's tier (#4457).** A `tier:haiku` row gets a `claude-haiku-5-5` worker BY DESIGN (`HAIKU_TIER_LABEL`), so judging that worker against
 *   Sonnet alone called the intended state drift, and its remedy (`/model sonnet`) would have undone the saving the tier is for. A worker is named
 *   for its row, so the row's labels decide.
 * - **Its start (agent-org#795).** An engineer instance (`worker-<n>`, or `worker-<key>-<n>` for another tracker's row) is STARTED by the gate on a profile the router
 *   chose (`routeOnly`, `engineer-route.ts`): Sonnet (the org's declared model) or `HAIKU_MODEL_ID`, and a routed row carries no label saying which. So it is
 *   expected on the org's models OR Haiku. That is for engineer instances ONLY: a standing seat on Haiku is still the resumed-session drift this finding
 *   exists for (#2783), and the roster entry above is how a seat declares Haiku. A keyed worker's row is another tracker's, which `readRowLabels` cannot read
 *   (it would read the first tracker's row of that number), so it takes no tier from a label. A name that is not one of these is judged below.
 * - **The org's declared models.** Every other session, a seat declaring nothing.
 * @param name @param {SessionModelDeps} deps @param {Record<string, string> | null} seatModels {@link readSeatModels}, read once per check
 * @returns
 */
function expectedModels(name: string, { declared = DECLARED_CLAUDE_MODELS, rowLabels = readRowLabels, trackerKeys = readTrackerKeys }: SessionModelDeps, seatModels: Readonly<Record<string, string>> | null): ExpectedModels | null {
  const seatModel = seatModels?.[name];
  if (seatModel !== undefined) {
    const id = declaredModelId(seatModel, declared);
    return id === null ? null : { ids: [id], source: "roster", declaredAs: seatModel };
  }
  const orgIds = Object.values(declared).map((m) => m.id);
  const worker = workerInstance(name, trackerKeys);
  if (worker === null) return { ids: orgIds, source: "org" };
  if (worker.key === "" && rowLabels(worker.number)?.includes(HAIKU_TIER_LABEL)) return { ids: [HAIKU_MODEL_ID], source: "tier", row: worker.number };
  return { ids: [...orgIds, HAIKU_MODEL_ID], source: "worker" };
}

/**
 * The keys of the trackers beyond the first that the project declares, or `[]` when the declaration could not be read: an unreadable declaration
 * is "no key is known", so a keyed name is judged against the org's models alone, which fails toward the finding. Read lazily and on a keyed name only.
 * @returns
 */
function readTrackerKeys(): readonly string[] {
  try {
    return homeProjectDeclaration().tracker.map((tracker) => tracker.key).filter((key) => key !== "");
  } catch {
    return [];
  }
}

/**
 * The `model` each persistent seat's roster entry DECLARES (#4740), by seat name, or `null` when the roster would not be read. A seat that declares
 * none is absent from the table, and a malformed one is too: the launcher refuses it (`SEAT NOT STARTED`) and says so itself.
 * @returns
 */
function readSeatModels(): Record<string, string> | null {
  try {
    return Object.fromEntries(persistentEntries().flatMap(({ name, model, refusal }) => model === undefined || refusal !== undefined ? [] : [[name, model]]));
  } catch {
    return null;  // unreadable is not "declares nothing": the caller judges the seat against the org's models as before, and `persistentSeatNotes` names the roster
  }
}

/** @param [deps] @returns {Finding[]} */
export function persistentSeatDrift(deps: SeatDeps = {}): Finding[] {
  const { seats, agents } = readSeats(deps);
  if (seats === null || agents === null) return [];
  return absentSeats(seats, agents).map((seat) => ({
    unit: `seat ${seat}`, problem: "PERSISTENT SEAT NOT RUNNING", seatAbsent: true,
    detail: `the roster marks \`${seat}\` persistent and herdr lists no workspace labelled \`${seat}\`, so whatever is routed to it is refused. `
      + "The work tick starts it on its next run; if it is still absent after one, that tick's `SEAT NOT STARTED` line says why." }));
}

export function driftReport(drift: Finding[], notes: Finding[] = []) {
  const noted = notes.length === 0 ? "" : "notes (not failures):\n"
    + notes.map((d) => `  ${d.unit}: ${d.problem}\n    ${d.detail}\n`).join("");
  if (drift.length === 0) {
    return `host units: every shipped unit is installed, current and running, the gh identity files match, and the reviewer door is CURRENT.\n${noted}`;
  }
  return `host units: ${drift.length} problem(s).\n`
    + drift.map((d) => `  ${d.unit}: ${d.problem}\n    ${d.detail}\n`).join("")
    + remedy(drift) + noted;
}
