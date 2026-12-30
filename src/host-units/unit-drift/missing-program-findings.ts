/**
 * The findings for an installed unit whose program, or the node it starts, is not there: each state of the installed copy has its own wording, because the remedy for each is not the same.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { homeHostConfig } from "../../host/host-config.ts";
import { unitNodeBinaries } from "../../host/node-strips-types.ts";
import type { Finding, InstalledCopyState } from "../host-drift-findings-and-notes/index.types.ts";
import { execCommands, INSTALLED_DIR, packageScripts, programCandidates, shippedUnitText, textOf, unitPrefix } from "../shipped-unit-texts-and-declarations.ts";
import type { UnitReadDependencies } from "../unit-install/unit-install-types.types.ts";
import { isRunnable, unitNodePaths } from "../unit-install/unit-node.ts";
import { moduleOwnerOf } from "./command-modules.ts";
import type { IdleProgramFact, IdleProgramSite, MissingForUnitSeams, MissingProgramDetail, MissingProgramFact, MissingProgramUnitsSeams, ProgramSeams } from "./missing-program-findings.types.ts";
import { installedOrgUnits, installedUnitTexts, workingDirectoryOf } from "./unit-host-variable.ts";

/**
 * Where `ExecStart` resolved, said the same way in all three sentences.
 * @param path the program the unit's `ExecStart` names
 * @param directory the `WorkingDirectory` the program is resolved against
 */
const resolvedAgainst = (path: string, directory: string) =>
  `the program it starts is not there: ${path}. \`ExecStart\` is resolved against this unit's own `
  + `\`WorkingDirectory=${directory}\``;

const MISSING_PROGRAM_DETAIL: Record<InstalledCopyState, MissingProgramDetail> = {
  current: (path, directory) => `the unit is installed and matches the repository, and `
    + `${resolvedAgainst(path, directory)}, which is `
    + "a different tree from the one it was installed from -- so the unit text can be perfectly current "
    + "while the file it names is absent, renamed, or simply older than the merge. THE SHARED REMEDY "
    + "DOES NOT FIX THIS: re-installing copies the same correct unit again. Bring that checkout up to "
    + "date, or correct the path, and this clears.",
  stale: (path, directory) => `${capitalised(resolvedAgainst(path, directory))}. This is read off the INSTALLED `
    + "text, which is what the service manager will run -- and that text ALSO differs from the "
    + "repository's, reported separately as STALE. So unlike a current unit, this one MAY be fixed by "
    + "the shared remedy: re-installing replaces this text with the repository's, which can name a "
    + "different program. Run the remedy, then read this again.",
  unshipped: (path, directory) => `${capitalised(resolvedAgainst(path, directory))}. This repository does not ship `
    + "this unit at all, so there is no repository copy for it to match or differ from -- that is "
    + "`orphanedUnits`'s finding, and the shared remedy would DELETE the unit rather than repair this "
    + "path. Settle what the unit is first; only then is a missing program a fault of ours.",
};

const capitalised = (sentence: string) => sentence.charAt(0).toUpperCase() + sentence.slice(1);

/**
 * THE `node` THE INSTALLED UNITS START, WHICH `missingUnitPrograms` DOES NOT ASK ABOUT: it follows the script, and a unit whose interpreter is absent never gets that far (HEY-35: eleven units,
 * each installed and current, each `203/EXEC`, and no finding). One finding for each binary that cannot be run, naming its units, since they share one repair. `dependencies` places the units and the home.
 * @param dependencies the units and the home they are read with
 */
export function missingUnitNodes(dependencies: UnitReadDependencies = {}): Finding[] {
  const { home = homedir() } = dependencies;
  const linked = unitNodePaths(dependencies.host ?? homeHostConfig());
  return unitNodeBinaries(installedUnitTexts(dependencies), home)
    .filter(({ binary }) => isAbsolute(binary) && !isRunnable(binary))
    .map(({ binary, callers }) => {
      const finding = linked.includes(binary) ? linkedNodeFinding : unlinkedNodeFinding;
      return finding(callers.join(", "), binary);
    });
}

/** What is said of a `binary` a unit starts and cannot. */
const cannotStart = (binary: string): string => `\`${binary}\` is started and cannot be run, so systemd cannot start it (203/EXEC).`;

/** The finding for a `binary` the install links a node at, naming the `units` that start it. */
const linkedNodeFinding = (units: string, binary: string): Finding => ({ unit: units, problem: "NODE MISSING",
  detail: `${cannotStart(binary)} \`atomaut host:install\` links the node it runs under there; something else in that place has to be moved aside first.` });

/** The finding for a `binary` the install does not link, naming the `units` that start it: no run of it repairs this. */
const unlinkedNodeFinding = (units: string, binary: string): Finding => ({ unit: units, problem: "NODE MISSING", manualFix: true,
  detail: `${cannotStart(binary)} The install links no node there: put one there, or change the unit.` });


/**
 * A UNIT THAT IS BYTE-CORRECT AND NAMES A PROGRAM THAT IS NOT THERE -- #2174's constraint 3.
 *
 * WHY EVERY OTHER CHECK HERE IS BLIND TO IT. `unitDrift` compares SHIPPED unit text against INSTALLED
 * unit text, so a unit installed perfectly from the tree agrees with the tree on both sides and reads
 * clean -- while `ExecStart` is repository-RELATIVE and resolves against the `WorkingDirectory` the unit
 * names, which is a DIFFERENT TREE from the one anybody installed from. A stale primary checkout, a
 * renamed script, a `WorkingDirectory` pointing at a worktree somebody deleted: in all three the unit is
 * current, `host:check` reads green, and the timer fails at its next firing on a missing file.
 *
 * MEASURED, AND IT IS WHY THIS EXISTS. Closing #2173 on 2026-09-23 the primary checkout happened to be
 * at `518de0e32` and carried `packages/agent-org/host/board-report-dispatch.sh`, so the 06:10Z board
 * edition would run. Had it been left at the `72c8fbcd5` it held earlier that day, every reading taken
 * that afternoon would have been identical and the firing would still have failed.
 *
 * **TWO FINDINGS, NEVER ONE.** "Differs from the tree" and "matches the tree and names something that is
 * not there" have different causes and different remedies -- the first is fixed by `host:install`, and
 * **the second is not fixed by it at all**, because installing the unit again reinstalls the same correct
 * text. Folding them into one finding would print the shared remedy against a fault the remedy cannot
 * touch, which is `uncovered`'s whole reason for existing one function down.
 *
 * IT READS THE INSTALLED TEXT, NOT THE SHIPPED TEXT, because the question is what the SERVICE MANAGER
 * will execute. A unit not installed at all is `unitDrift`'s finding and is skipped here, so one fault
 * never prints twice.
 *
 * WHAT IT CANNOT SEE, STATED. Only the three tools `programCandidates` can follow -- `node`, a shell, and
 * `pnpm run` through the WorkingDirectory's own `package.json`. A `bash -c '...'`, an opaque binary
 * or an absolute path outside the repository yields no candidate and is silently fine here; that is
 * `opaqueCommands`'s territory and this function does not pretend otherwise. A unit with no
 * `WorkingDirectory=` line is SKIPPED rather than guessed at -- a relative path would then resolve
 * against systemd's own default, and inventing a base directory to check against is how a checker starts
 * reporting faults that are really its own.
 * IT STILL READS THE SHIPPED TEXT, FOR ONE THING ONLY: whether the installed copy matches it. Found in
 * review of #2184 -- the finding's sentence claimed *"the unit is installed and matches the repository"*
 * on EVERY unit it charged, because it never looked. On a unit that is STALE that is a false statement
 * about the unit's state, and the remedy it prints from it (*"re-installing copies the same correct unit
 * again"*) is false too: re-installing REPLACES a stale text, and the repository's copy may name a
 * program that is there. The state is measured here and rendered by `missingProgramFinding`, so no
 * sentence in this file asserts a comparison that was never made.
 * @param dependencies the host's directories, and the seams the units and programs are read with
 */
export function missingUnitPrograms(dependencies: MissingProgramUnitsSeams = {}): Finding[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, readDir: readDirectory = readdirSync, read = readFileSync, exists = existsSync, home = homedir() } = dependencies;
  return installedOrgUnits(installedDirectory, readDirectory, unitPrefix(dependencies)).flatMap((unit) => {
    const text = textOf(join(installedDirectory, unit), read);
    const installedCopy = installedCopyState(shippedUnitText(unit, dependencies), text);
    return missingForUnit(unit, text, { installedCopy, read, exists, home });
  });
}

/**
 * A unit whose text cannot be read is `unitDrift`'s finding, and guessing at what it starts would report a second fault for one cause.
 * @param unit the unit's file name
 * @param text the INSTALLED unit's text, or `null` if unreadable
 * `installedCopy` HAS NO DEFAULT, deliberately. The sentence this function's findings print depends on
 * it, and a default would let a future caller re-acquire the exact false claim review caught in #2184 --
 * "matches the repository" said by a reader that never compared -- silently and by omission.
 * @param deps @returns {Finding[]}
 * @param deps.installedCopy the InstalledCopyState
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.home the string
 */
function missingForUnit(unit: string, text: string | null, { installedCopy, read = readFileSync, exists = existsSync, home = homedir() }: MissingForUnitSeams): Finding[] {
  if (text === null) return [];
  const directory = workingDirectoryOf(text);
  if (directory === null) return [];
  const programs = startedPrograms(text, directory, { read, home });
  return [
    ...programs.filter((path) => !exists(path)).map((path) => missingProgramFinding({ unit, path, dir: directory, installedCopy })),
    ...idleProgramFindings(unit, text, { directory, installedCopy, exists, home }),
  ];
}

/**
 * The programs the unit's commands start, as the paths they resolve to, whether or not they are there.
 * @param text the installed unit's text
 * @param directory the unit's working directory
 * @param seams the seams the scripts are read with
 * @param seams.read reads the package scripts
 * @param seams.home the home directory the candidates resolve against
 */
function startedPrograms(text: string, directory: string, seams: ProgramSeams): string[] {
  const scripts = packageScripts(directory, seams.read);
  return [...new Set(execCommands(text)
    .flatMap((command) => programCandidates(command, { repoRoot: directory, scripts, home: seams.home })))];
}

/**
 * The findings of the unit's commands that start a command's module in place of its script, those inside a `sh -c '...'` line included.
 * @param unit the unit's file name
 * @param text the installed unit's text
 * @param site the directory the unit runs in, how its installed copy compares, and the seams
 * @param site.directory the unit's working directory
 * @param site.installedCopy how the installed unit compares with the repository's
 * @param site.exists says whether a path is there
 * @param site.home the home directory the paths resolve against
 */
function idleProgramFindings(unit: string, text: string, { directory, installedCopy, exists, home }: IdleProgramSite): Finding[] {
  const nodeStarts = execCommands(text).flatMap((command) => [command, ...startsInShellLine(command)]);
  const paths = new Set(nodeStarts.flatMap((command) => programCandidates(command, { repoRoot: directory, scripts: {}, home })));
  return [...paths].flatMap((path) => {
    const owner = moduleOwnerOf(path, exists);
    return owner === undefined ? [] : [idleProgramFinding({ unit, path, installedCopy, owner })];
  });
}

/**
 * Each `node <file>` inside a shell's `-c` line, as a command of its own.
 * @param command one command of a unit
 */
function startsInShellLine(command: string): string[] {
  if (!/^\S*\b(?:ba|da)?sh\s+-\w*c\s/.test(command)) return [];
  return command.matchAll(/(?<=^|[\s'"])\S*\bnode\s+(?:--?\S+\s+)*[^\s'";|&]+/g).map(([start]) => start.replace(/^['"]/, "")).toArray();
}

/**
 * The finding for a started module: the run is recorded as a success, so nothing else on the host shows it.
 * @param fact what was found
 * @param fact.unit the unit that starts it
 * @param fact.path the file it starts
 * @param fact.installedCopy how the installed unit compares with the repository's
 * @param fact.owner the command the file belongs to
 */
function idleProgramFinding({ unit, path, installedCopy, owner }: IdleProgramFact): Finding {
  return { unit, problem: "PROGRAM DOES NOTHING", idleProgram: path, installedCopy,
    detail: `it starts ${path}, which is a module: node loads it, does nothing and exits 0, so every run looks like a success. `
      + `Start \`${owner.script}\` in its place, or \`atomaut ${owner.command}\`.` };
}

/**
 * ONE FAULT, THREE SENTENCES -- because the fault is the same in all three ("the program the service
 * manager will run is not there") and the REMEDY is not. The path is read off the INSTALLED text either
 * way; what changes is what this finding is entitled to say about the unit around it.
 * @param given the unit, the missing program's path, the unit's working directory, and how its installed copy compares
 * @param given.unit the unit's file name
 * @param given.path the program the installed text names, which is not there
 * @param given.dir the working directory the path resolves against
 * @param given.installedCopy how the installed copy compares with the repository's
 */
function missingProgramFinding({ unit, path, dir, installedCopy }: MissingProgramFact): Finding {
  return { unit, problem: "PROGRAM MISSING", missingProgram: path, installedCopy,
    detail: MISSING_PROGRAM_DETAIL[installedCopy](path, dir) };
}

/**
 * THREE STATES AND NOT A BOOLEAN, for the same reason `unitState.current` is nullable: "differs from the
 * repository" and "the repository does not ship this at all" are different facts with different remedies,
 * and an orphan answering `false` to "does it match?" would print the stale sentence at a unit that has
 * nothing to be stale against. `textOf` returns null for BOTH an absent and an unreadable shipped file;
 * an unreadable one is `unitDrift`'s finding and lands here as `unshipped`, whose sentence claims only
 * that this repository has no copy to compare -- which is what a reader that could not read one knows.
 * @param shippedText the repository's copy of the unit, or `null` when it ships none
 * @param installedText the installed copy's text, or `null` when there is none
 * @returns how the installed copy compares with the repository's
 */
function installedCopyState(shippedText: string | null, installedText: string | null): InstalledCopyState {
  if (shippedText === null) return "unshipped";
  return shippedText === installedText ? "current" : "stale";
}
