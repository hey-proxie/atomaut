import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { agentOrgCommand } from "../../acceptance-commands/suite-and-checkout-commands/script-entries-and-command-table.ts";
import { COMMANDS } from "../../commands.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { logicalLines } from "./unit-environment-reading.ts";
import type { EntriesFromCommandOptions, FollowState, ProgramCandidatesOptions, ScriptBases, StageRuns } from "./unit-program-reading.types.ts";

/**
 * What a unit starts, read down to the repository files it runs: the programs of its `Exec*` lines, followed through `pnpm run` and a shell's file argument, and the commands no file can be read from.
 */
/**
 * The tool's own `src/`, found from where this module runs, never from the project's layout.
 */
const TOOL_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Node's inline-code options: what follows is CODE to evaluate (a unit's load check, `node -e "import('./x.ts')"`), so there is no script file to name. */
const INLINE_CODE_OPTIONS = new Set(["-e", "--eval", "-p", "--print"]);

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
 * Every stage of a shell command, in order: the files each runs are added to `state`, and a package script it runs is followed into.
 * @param text the command, or a script's command
 * @param state the entries found so far, the scripts already followed, and the bases each stage is read against
 */
function follow(text: string, state: FollowState): void {
  for (const stage of text.split(/\|\||&&|[|;]/)) {
    const runs = stageRuns(stage, state.bases);
    if ("script" in runs) {
      followScript(runs.script, state);
    } else {
      state.entries.push(...runs.files);
    }
  }
}

/**
 * Follows a package script once: its command is read the same way as a command typed into a unit.
 * @param name the script's name
 * @param state the entries found so far, the scripts already followed, and the bases each stage is read against
 */
function followScript(name: string, state: FollowState): void {
  if (state.seen.has(name) || typeof state.scripts[name] !== "string") return;
  state.seen.add(name);
  follow(state.scripts[name], state);
}

/**
 * What one stage of a shell command runs. Node's own leading options are not the script, and `bash -c` stays unread. A project's script that runs the tool through its one bin names the table's program, not a path.
 * @param stage the one command of a shell pipeline
 * @param bases the repository, the working directory and the home
 * @param bases.repoRoot the checkout the script paths are read against
 * @param bases.cwd the unit's working directory, when it is not the checkout
 * @param bases.home the home directory
 */
function stageRuns(stage: string, bases: ScriptBases): StageRuns {
  const argv = stage.trim().split(/\s+/).filter(Boolean);
  const tool = basename(argv[0] ?? "");
  const script = tool === "node" ? scriptOfNode(argv.slice(1)) : argv[1];
  const command = agentOrgCommand([tool, ...argv.slice(1)]);
  if (command !== null && Object.hasOwn(COMMANDS, command)) return { files: [resolve(TOOL_SRC, (COMMANDS as Record<string, string>)[command])] };
  const isScriptRun = (tool === "node" || SHELLS.has(tool)) && isPath(script);
  if (isScriptRun) return { files: scriptPaths(script, bases) };
  return PACKAGE_RUNNERS.has(tool) && argv[1] === "run" && argv[2] ? { script: argv[2] } : { files: [] };
}

/**
 * The files a script path may name. systemd expands a leading `%h` before anything runs, so the file it starts is under the home, not the WorkingDirectory.
 * @param script the path as the unit writes it
 * @param bases the repository, the working directory and the home
 * @param bases.repoRoot the checkout the script paths are read against
 * @param bases.cwd the unit's working directory, when it is not the checkout
 * @param bases.home the home directory
 */
function scriptPaths(script: string, { repoRoot, cwd, home }: ScriptBases): string[] {
  const path = expandLeadingHome(script, home);
  return [resolve(repoRoot, path), ...(cwd === undefined ? [] : [resolve(cwd, path)])];
}

/**
 * An argument that could be a script path, as opposed to an OPTION -- `bash -c`, `node --enable-source-maps`.
 *
 * FOUND BY #2174, AND IT WAS A LATENT FALSE POSITIVE THAT NOTHING COULD SEE. This file's own header has
 * claimed since #1998 that "`bash -c '...'` resolves to nothing and is correctly left unread" -- and it
 * did not. `-c` was resolved as a path to `<repoRoot>/-c`, and the ONLY reason nothing ever reported it
 * was `entriesFromCommand`'s `exists` filter, which drops a file that is not there. The claim was true by
 * accident of a filter applied for a different reason.
 *
 * `missingUnitPrograms` asks the OPPOSITE question -- which candidates do NOT exist -- so that accident
 * reversed into a finding: every unit running `bash -c` would have been reported as naming a missing
 * program `<WorkingDirectory>/-c`. The check would have been noisiest on exactly the units it understands
 * least, which is how a real finding gets silenced.
 *
 * So the rule is stated here rather than left to a filter: an argument beginning `-` is an option, and an
 * option is not a path. `entriesFromCommand`'s behaviour is unchanged -- it dropped these anyway -- and
 * the header's claim is now true because of a decision instead of a coincidence.
 * @param argument the argument as the command gives it, or undefined
 */
function isPath(argument: string | undefined): argument is string {
  return typeof argument === "string" && argument !== "" && !argument.startsWith("-");
}

/**
 * THE LEADING HOME SPECIFIER, EXPANDED AS SYSTEMD EXPANDS IT (#1112). `%h/repos/control/src/fleet-watch.ts` is the file the service
 * manager runs, and `resolve` would otherwise join it under the unit's WorkingDirectory as a literal `%h` directory, which is how a
 * present program was reported as PROGRAM MISSING. ONLY THE LEADING SPECIFIER: a `%h` later in an argument is left as written.
 * `~` is deliberately NOT here: systemd does not expand it in ExecStart, so reading it as the home would call a missing program present.
 * @param path the path as the unit writes it
 * @param home the home directory the specifier expands to
 */
function expandLeadingHome(path: string, home: string): string {
  return path.replace(/^(?:%h|\$HOME|\$\{HOME\})(?=\/|$)/, () => home);
}

/**
 * The first argument node would run as a script: past its flags, and past the VALUE of a spaced `--import` (`--import <module>`), which is not a path.
 * Nothing at all when node is handed inline code (`-e`, `-p`, `--eval`, `--print`, or their `=` forms, #581): the next token is the code, and
 * returning it made `host:check` charge `<WorkingDirectory>/"import('./x.ts')"` as a missing program for a unit whose load check exits 0.
 * @param arguments_ the arguments node was started with
 */
function scriptOfNode(arguments_: string[]): string | undefined {
  for (let argumentIndex = 0; argumentIndex < arguments_.length; argumentIndex += 1) {
    if (INLINE_CODE_OPTIONS.has(arguments_[argumentIndex]) || /^--(?:eval|print)=/.test(arguments_[argumentIndex])) return undefined;
    if (arguments_[argumentIndex] === "--import") argumentIndex += 1;
    else if (!arguments_[argumentIndex].startsWith("-")) return arguments_[argumentIndex];
  }
  return undefined;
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

/**
 * The package managers whose `<tool> run <script>` is followed through package.json. `pnpm` is here since
 * #2892 moved the host's units onto it: a unit that spelled it and a parser that did not know it would
 * have scored every one of them OPAQUE, and `unitsSpendingGh` would have lost them without a failure.
 */
const PACKAGE_RUNNERS = new Set(["npm", "npx", "pnpm"]);

/** The only tools `entriesFromCommand` can follow into a repository file WITHOUT a path to check. */
const ANALYSABLE_TOOLS = new Set(["node", ...PACKAGE_RUNNERS]);

/** The programs of the system that start no other program, so there is nothing behind them to read: none reaches `gh` (HEY-478). */
const LEAF_PROGRAMS = new Set(["systemd-tmpfiles"]);

/**
 * The interpreters that take the file to run as their first argument. NOT in `ANALYSABLE_TOOLS`, and the
 * split is the point: `pnpm run <name>` is followable because package.json answers it, while
 * `/usr/bin/bash <path>` is followable only when the PATH lands inside this repository. A `bash` that
 * starts something out of tree is exactly as opaque as the bare path it replaced.
 */
const SHELLS = new Set(["bash", "sh", "dash"]);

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
