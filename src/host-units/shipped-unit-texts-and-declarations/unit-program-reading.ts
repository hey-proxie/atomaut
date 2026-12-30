import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { logicalLines } from "./unit-environment-reading.ts";
import type { EntriesFromCommandOptions, FollowState, ProgramCandidatesOptions } from "./unit-program-reading.types.ts";
import { follow, PACKAGE_RUNNERS, TOOL_SRC } from "./unit-program-reading/shell-stages.ts";

/**
 * Every repository file a unit starts, across all of its `Exec*` directives.
 * @param unitText the unit's text
 * @param dependencies how the paths are resolved: the repository root, its scripts, and the existence check
 * @param dependencies.repoRoot the checkout the paths are read against
 * @param dependencies.scripts the repository's npm scripts
 * @param dependencies.exists the check that a path is a file
 */
export function unitEntryPoints(unitText: string, dependencies: EntriesFromCommandOptions = {}): string[] {
  const withBase = { ...dependencies, cwd: toolBaseOf(unitText, dependencies.repoRoot) };
  return [...new Set(execCommands(unitText).flatMap((command) => entriesFromCommand(command, withBase)))];
}

/**
 * THE FILES A SHELL COMMAND WOULD ACTUALLY RUN, following `pnpm run` through package.json.
 * `ExecStart=/usr/bin/pnpm run corpus:snapshot` is a path to `corpus-snapshot.mjs` with one hop in
 * between, and a check that stopped at the word `npm` would see no entry point at all and pass.
 *
 * A SHELL IS THE THIRD INTERPRETER AND IT ARRIVED LAST (#1998). `/usr/bin/bash <path>` is read exactly
 * as `/usr/bin/node <path>` is, and the path is RELATIVE TO THIS CHECKOUT rather than to the
 * `WorkingDirectory` the unit names -- which is what makes the answer the same in the primary checkout,
 * in a worktree and in CI. `bash -c '...'` resolves to nothing and is correctly left unread.
 * @param command the string
 * @param [options]
 * @param options.repoRoot the string
 * @param options.scripts the Record
 * @param options.exists the exists
 * @param options.cwd the string
 * @returns absolute paths, deduplicated, that exist
 */
export function entriesFromCommand(command: string, { repoRoot: repositoryRoot = HOME_CHECKOUT, scripts = packageScripts(repositoryRoot), cwd,
  exists = existsSync }: EntriesFromCommandOptions = {}): string[] {
  return programCandidates(command, { repoRoot: repositoryRoot, scripts, cwd }).filter((entry) => exists(entry));
}

/**
 * The repository's own npm scripts, which is how a unit's `pnpm run <name>` becomes a file path. When no scripts resolve, every `pnpm run` command yields no entry point and the check passes silently, so the non-emptiness assertion on that population is the only control.
 * @param repositoryRoot the checkout whose package.json is read
 * @param read the file reader
 */
export function packageScripts(repositoryRoot = HOME_CHECKOUT, read = readFileSync) {
  try {
    const text = String(read(join(repositoryRoot, "package.json")));
    return (JSON.parse(text).scripts ?? {} as Record<string, string>);
  } catch {
    return {};
  }
}

/**
 * THE SAME RESOLUTION AS `entriesFromCommand`, WITHOUT THE `exists` FILTER -- split out for #2174.
 *
 * `entriesFromCommand` answers "which repository files does this unit run", so filtering to the ones
 * that exist is right there: a path that resolves to nothing is not a file whose `gh` spend anyone can
 * analyse. **That filter is also why that function structurally cannot answer #2174's constraint 3** --
 * a unit naming a program that is not there returns `[]`, indistinguishable from a unit naming no
 * repository file at all. The candidate list is the thing both questions need, so it is computed once
 * here and each caller applies its own predicate.
 *
 * EXTRACTED RATHER THAN RETYPED, and that is the point: a second copy of this resolution would be a
 * second answer to "what does this unit run", and `regionRefusalReason`'s own header already records
 * what a hand-written second reader cost when it disagreed with the shared one in BOTH directions.
 * A unit run from the TOOL'S checkout (`toolForm`, #2974) starts `node src/work-tick.ts`, which is relative to the tool and not to the
 * project, so a `cwd` adds that base as a SECOND candidate; the caller's `exists` keeps the real one.
 * @param command the string
 * @param [options]
 * @param options.repoRoot the string
 * @param options.scripts the Record
 * @param options.cwd A unit run from the TOOL'S checkout (`toolForm`, #2974) starts `node src/work-tick.ts`, which is relative to the tool and not to the project, so a `cwd` adds that base as a SECOND candidate
 * @param options.home the string
 * @returns absolute paths, deduplicated, WHETHER OR NOT THEY EXIST
 */
export function programCandidates(command: string, { repoRoot: repositoryRoot = HOME_CHECKOUT,
  scripts = packageScripts(repositoryRoot), cwd, home = homedir() }: ProgramCandidatesOptions = {}): string[] {
  const state: FollowState = { entries: [], seen: new Set(), scripts, bases: { repoRoot: repositoryRoot, cwd, home } };
  follow(command, state);
  return [...new Set(state.entries)];
}

/**
 * Every `Exec*=` command a unit runs, with systemd's own prefixes stripped (`-` ignore failure,
 * `@` argv[0] override, `+`/`!` privilege). Every `Exec` directive rather than the two this row found,
 * so an `ExecStopPost` that spends the pool is not a second incident.
 * @param unitText the unit's text
 */
export function execCommands(unitText: string): string[] {
  return unitText.matchAll(/^Exec[A-Za-z]*=(.*)$/gm)
    .map((m) => m[1].trim().replace(/^[-@+!:]+/, "").trim())
    .filter((command) => command !== "")
    .toArray();
}

/** The tool's own root: where a unit run from the tool's checkout finds the `src/` and `host/` paths it names. */
const TOOL_ROOT = resolve(TOOL_SRC, "..");

/**
 * THE BASE A UNIT'S RELATIVE PATHS ARE ALSO READ AGAINST: the tool's root when the unit declares a `WorkingDirectory` other than the
 * project's checkout, and nothing otherwise. A unit in tool form (#2974) says `WorkingDirectory=<tool>` and `ExecStart=node src/...`;
 * resolved against the project only, it names no file, falls out of `unitsSpendingGh`'s population, and a unit that spends a rate limit is
 * no longer checked for whose. The project-relative answer stays first, so a unit in the old form is read exactly as it was.
 * @param unitText the unit's text
 * @param repositoryRoot the project's checkout the unit's paths are read against
 */
function toolBaseOf(unitText: string, repositoryRoot: string = HOME_CHECKOUT): string | undefined {
  const declared = logicalLines(unitText).map((line) => /^WorkingDirectory\s*=\s*(\/\S*)$/.exec(line)?.[1]).findLast(Boolean);
  return declared === undefined || declared === repositoryRoot ? undefined : TOOL_ROOT;
}

/** The only tools `entriesFromCommand` can follow into a repository file WITHOUT a path to check. */
const ANALYSABLE_TOOLS = new Set(["node", ...PACKAGE_RUNNERS]);

/** The programs of the system that start no other program, so there is nothing behind them to read: none reaches `gh` (HEY-478). */
const LEAF_PROGRAMS = new Set(["systemd-tmpfiles"]);

/**
 * AN `Exec*=` COMMAND THIS REPOSITORY CANNOT READ -- and NOT ASKED must not report as CLEAN (#1993).
 *
 * MEASURED 2026-09-22. `a11ign-board-report.service` starts `~/.local/bin/board-report-dispatch.sh`,
 * a host script this tree does not ship. `unitEntryPoints` follows `node <file>` and `pnpm run <script>`
 * and nothing else, so for this unit it returned the empty list -- and an empty list of entry points
 * reached no `gh` spawn, which `unitsSpendingGh` scored exactly as it scores a unit that genuinely
 * spawns nothing. The unit spends a human's REST pool daily on two `gh` subcommands.
 *
 * So the question a bare path answers is UNKNOWN, not NO, and the conservative reading is the only safe
 * one: a unit that starts something this repository cannot read must SAY which account it acts as,
 * because nothing here can ever work out whether it needs to.
 *
 * TWO WAYS TO NOT BE OPAQUE, and #1998 added the second. The first is the tool: `pnpm`/`npm`/`npx`/`node` can
 * be followed by name. The second is the FILE: any command that resolves to something this repository
 * ships is readable whatever started it -- which is the only reading under which the board dispatch
 * stops being charged because its script was READ, rather than because the unit left the population.
 * An unreadable command with a `gh` in it and an unreadable command without one are still the same
 * answer here, and that answer is still UNKNOWN.
 * @param unitText the unit's text
 * @param dependencies how the paths are resolved: the repository root, its scripts, and the existence check
 * @param dependencies.repoRoot the checkout the paths are read against
 * @param dependencies.scripts the repository's npm scripts
 * @param dependencies.exists the check that a path is a file
 */
export function opaqueCommands(unitText: string, dependencies: EntriesFromCommandOptions = {}): string[] {
  const withBase = { ...dependencies, cwd: toolBaseOf(unitText, dependencies.repoRoot) };
  return execCommands(unitText).filter((command) => !isReadByName(command) && entriesFromCommand(command, withBase).length === 0);
}

/**
 * Whether the program a command starts answers for itself, with no file of it to read.
 * @param command the command as the unit runs it
 */
function isReadByName(command: string): boolean {
  const program = basename(command.split(/\s+/).find(Boolean) ?? "");
  return ANALYSABLE_TOOLS.has(program) || LEAF_PROGRAMS.has(program);
}

/**
 * `pnpm run <script>` SPAWNED FROM CODE, which no import edge carries.
 * `corpus-release-nightly.mjs` reaches `gh` only through `pnpmCliInvocation(["run", "corpus:release", ...])`
 * (`npmCliInvocation("npm", ["run", ...])` before #2889, still recognised here) -- an
 * import-closure walk alone reports it clean, and it is not. A `--silent` between `run` and the script is not handled.
 */
export const RUNS_PACKAGE_SCRIPT = /(?:["'`]npm["'`]\s*,\s*|pnpmCliInvocation\(\s*)\[\s*["'`]run["'`]\s*,\s*["'`]([^"'`]+)["'`]/g;
