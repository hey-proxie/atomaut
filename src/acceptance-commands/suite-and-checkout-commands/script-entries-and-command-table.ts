/**
 * What a `pnpm run <script>` resolves to: the file a package script runs, and the tool's own command table that names the program for `atomaut <command>`.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { homeProjectDeclaration } from "../../project/project-config.ts";
import { ENV_ASSIGNMENT, SUITE_SCRIPTS } from "../command-classes-and-declarations.ts";
import type { CommandTable, ErrorWithCode } from "./script-entries-and-command-table.types.ts";

/**
 * Every `pnpm run <script>` named, whatever the script, unlike `SUITE_COMMAND` which knows only the four suite names. A script
 * such as `ready:audit` names no test glob, so `testFilesRunBy` would return nothing for it. A chain names more than one
 * script, so the match is global.
 */
const PACKAGE_SCRIPT_RUN = /(?:^|&&|\|\||;)\s*p?npm\s+run\s+([\w:-]+)(?![:\w-])/g;

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;

/**
 * The tool's own `src/`, where the table's programs live. It is taken from where this module runs, not read from any declaration.
 */
const TOOL_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * #2724: every operational script's resolved entry file that `command` invokes via `pnpm run <script>` --
 * the `SPAWNS_GH`-through-a-script-name population #621's closure walk could reach for a `.test.ts` entry
 * but never for an arbitrary package script name, because nothing before this asked `pnpm run <script>` what
 * file it runs. `SUITE_SCRIPTS` is excluded: those name a `*.test.ts` glob, already walked by
 * `testFilesRunBy`'s own suite-script branch, not a single module this function would resolve to one file.
 *
 * @param command the command line whose `pnpm run` scripts are resolved
 * @param commands the command table that names each program, or `null`
 */
export function operationalScriptEntries(command: string, commands: CommandTable | null): string[] {
  const manifest = readableScripts();
  if (manifest === null) return [];
  const { scripts } = manifest;
  const names = command.trim().matchAll(PACKAGE_SCRIPT_RUN).map((match) => match[1])
    .filter((name) => !SUITE_SCRIPTS.includes(name)).toArray();
  return [...new Set(names)]
    .map((name) => (typeof scripts[name] === "string" ? singleNodeInvocation(scripts[name], commands) : null))
    .filter((entry) => entry !== null);
}

function readableScripts() {
  try {
    return { scripts: JSON.parse(readFileSync("package.json", "utf8")).scripts ?? {} };
  } catch {
    return null;
  }
}

/**
 * #2724: the ONE file `scriptBody` runs, when it is nothing but a bare `node <file>` invocation -- optional
 * leading env assignments (the same shape `firstRealToken` already strips), optional trailing flags, but no
 * `&&`/`||`/`|`/`;` of its own. `ready:audit`'s body (`node packages/agent-org/src/commands/queue/ready-label-audit-cli.ts`)
 * is exactly this shape; a script that chains further commands, or does not invoke `node` at all, resolves
 * to `null` -- this only ever ADDS a file to check, never guesses one where the shape is ambiguous.
 *
 * #3063: `atomaut <command> [flags]` (also `pnpm exec atomaut`) is the one exception to "the
 * file named is the file run": the project runs the tool through its `bin`, so the file is the PROGRAM the tool's
 * command table names for `<command>`, under the tool's `src/`. `commands` is that table (`commandTable`); a
 * command it does not name, or no table, resolves to `null`.
 */
export function singleNodeInvocation(scriptBody: string, commands: CommandTable | null = commandTable()): string | null {
  if (/&&|\|\||\||;/.test(scriptBody)) return null;
  const tokens = scriptBody.trim().split(/\s+/).filter((token) => !ENV_ASSIGNMENT.test(token));
  const command = agentOrgCommand(tokens);
  if (command !== null) return commands && Object.hasOwn(commands, command) ? programFile(commands[command]) : null;
  return tokens[0] === "node" && SCRIPT_FILE.test(tokens[1] ?? "") ? tokens[1] : null;
}

/**
 * The absolute path under the tool's `src/` of `program`, or null when it names no script file or climbs out of
 * `src/` (a `..` segment, or an absolute path): a file the tool would not run is no file this should charge.
 */
function programFile(program: unknown): string | null {
  if (typeof program !== "string" || !SCRIPT_FILE.test(program)) return null;
  const file = resolve(TOOL_SRC, program);
  const fromSource = relative(TOOL_SRC, file);
  return fromSource === ".." || fromSource.startsWith(`..${sep}`) || isAbsolute(fromSource) ? null : file;
}

/**
 * The tool's command table: `COMMANDS` exported by `./commands.ts`, which a11ign/a11ign#3068 adds. NULL while
 * that file does not exist -- the one state this reads as "no table" -- and a THROW when it exists without a
 * `COMMANDS` object, because a table this cannot read would resolve every `atomaut <command>` to nothing,
 * which is the silent weakening this exists to prevent. Read with `require`, which loads an ES module
 * synchronously, since the classifier is synchronous all the way up.
 */
export function commandTable(): CommandTable | null {
  const required = requireCommandsModule();
  if (required === null) return null;
  const { loaded } = required;
  if (loaded === null || typeof loaded.COMMANDS !== "object" || loaded.COMMANDS === null) {
    throw new Error("src/commands.ts exists but exports no `COMMANDS` object (command name -> program file under "
      + "src/), which is what the acceptance classifier reads `atomaut <command>` through (" + homeProjectDeclaration().tracker[0].repo + "#3063)");
  }
  return loaded.COMMANDS;
}

function requireCommandsModule() {
  try {
    return { loaded: createRequire(import.meta.url)("../../commands.ts") };
  } catch (error) {
    if (isCommandsModuleAbsent(error)) return null;
    throw error;
  }
}

function isCommandsModuleAbsent(cause: unknown): boolean {
  return (cause as ErrorWithCode).code === "MODULE_NOT_FOUND" && String((cause as Error).message).includes("commands.ts");
}

/**
 * The command name when `tokens` run the tool through its `bin` (`atomaut <command>`, `pnpm exec atomaut <command>`),
 * else null. A flag where the command should be is no command.
 */
export function agentOrgCommand(tokens: string[]): string | null {
  const at = commandPositionOf(tokens);
  const command = tokens[at + 1];
  return at === -1 || command === undefined || command.startsWith("-") ? null : command;
}

/** Where the tool's own name sits in `tokens`: 0 for `atomaut`, 1 after the runner word, 2 after the runner's `exec`, and -1 when it is not run. */
function commandPositionOf(tokens: string[]): number {
  if (tokens[0] === "atomaut") return 0;
  if (tokens[0] === "npx" && tokens[1] === "atomaut") return 1;
  return tokens[0] === "pnpm" && tokens[1] === "exec" && tokens[2] === "atomaut" ? 2 : -1;
}
