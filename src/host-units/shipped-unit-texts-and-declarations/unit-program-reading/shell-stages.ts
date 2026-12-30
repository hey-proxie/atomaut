/** One shell command read stage by stage, down to the files each runs and the package scripts it follows. */

import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { agentOrgCommand } from "../../../acceptance-commands/suite-and-checkout-commands/script-entries-and-command-table.ts";
import { COMMANDS } from "../../../commands.ts";
import type { FollowState, ScriptBases, StageRuns } from "../unit-program-reading.types.ts";

/**
 * What a unit starts, read down to the repository files it runs: the programs of its `Exec*` lines, followed through `pnpm run` and a shell's file argument, and the commands no file can be read from.
 */
/**
 * The tool's own `src/`, found from where this module runs, never from the project's layout.
 */
export const TOOL_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Node's inline-code options: what follows is CODE to evaluate (a unit's load check, `node -e "import('./x.ts')"`), so there is no script file to name. */
const INLINE_CODE_OPTIONS = new Set(["-e", "--eval", "-p", "--print"]);

/**
 * Every stage of a shell command, in order: the files each runs are added to `state`, and a package script it runs is followed into.
 * @param text the command, or a script's command
 * @param state the entries found so far, the scripts already followed, and the bases each stage is read against
 */
export function follow(text: string, state: FollowState): void {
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
 * The package managers whose `<tool> run <script>` is followed through package.json. `pnpm` is here since
 * #2892 moved the host's units onto it: a unit that spelled it and a parser that did not know it would
 * have scored every one of them OPAQUE, and `unitsSpendingGh` would have lost them without a failure.
 */
export const PACKAGE_RUNNERS = new Set(["npm", "npx", "pnpm"]);

/**
 * The interpreters that take the file to run as their first argument. NOT in `ANALYSABLE_TOOLS`, and the
 * split is the point: `pnpm run <name>` is followable because package.json answers it, while
 * `/usr/bin/bash <path>` is followable only when the PATH lands inside this repository. A `bash` that
 * starts something out of tree is exactly as opaque as the bare path it replaced.
 */
const SHELLS = new Set(["bash", "sh", "dash"]);
