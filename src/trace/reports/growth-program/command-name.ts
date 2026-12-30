/**
 * The command a Bash call ran, as the by-command table names it.
 */

import { baseName, ENV_ASSIGNMENT,segmentsOf, SETUP_COMMANDS, unquote } from "../../shell-commands/shell-segments.ts";
import type { Request } from "../growth.types.ts";
import { SEVERAL_COMMANDS,UNPARSED } from "./labels.ts";

/**
 * The command of a Bash call, for `--by-command`: its first command's first word, and for `gh`, `git`, `pnpm` their first subcommand, since `git status` and `git log` are not one thing to cap.
 * A piped or chained line is its first command, so a request is never split across two names. Setup (an assignment, `export`, `set`, a `cd <dir> &&`) names nothing to cap, so it is skipped.
 * A command the splitter cannot read is `(unparsed)` and keeps its tokens there, never under another's name.
 */
const COMMAND_NAME = /^[\w./~@[-]/;

const SUBCOMMAND_TOOLS = new Set(["gh", "git", "pnpm"]);

/** Flags of those tools that take a value, which the first subcommand lies past (`git -C <dir> status`, `gh -R <repo> pr list`, `pnpm --filter <pkg> test`). */
const VALUE_FLAGS = new Set(["-C", "-c", "-R", "--repo", "--git-dir", "--work-tree", "--filter", "-F", "--dir"]);

/**
 * For a request whose tool is Bash: its one command, or `(several commands)` when it ran different ones in parallel
 * @param request the request whose Bash calls ran the commands
 */
export function commandOf(request: Request): string {
  const names = new Set(request.commands.map(commandName));
  return names.size === 1 ? [...names][0] : (names.size === 0 ? UNPARSED : SEVERAL_COMMANDS);
}

/**
 * The command a Bash call ran, as the by-command table names it: the first segment that is not setup, else the first setup command (a call of only `cd`), else `(unparsed)`.
 * `line` is the call's `command` input.
 */
export function commandName(line: string): string {
  let setup: string | null = null;
  for (const segment of segmentsOf(line)) {
    const name = commandOfSegment(segment);
    if (name === null || SETUP_COMMANDS.has(name)) setup ??= name;
    else return name;
  }
  return setup ?? UNPARSED;
}

/** The command `segment` runs, `UNPARSED` when it cannot be read, `null` when there are no words past its prefix. */
function commandOfSegment(segment: string[] | null): string | null {
  if (segment === null) return UNPARSED;
  const words = afterPrefix(segment);
  if (words.length === 0) return null;
  const name = nameOfSegment(words);
  return !COMMAND_NAME.test(name) || baseName(unquote(words[0])) === "" ? UNPARSED : name;
}

/**
 * The words past the leading assignments (`FOO=1 cmd`) and a subshell's opening `(`
 * @param words the segment's words
 */
function afterPrefix(words: string[]): string[] {
  const rest = [...words];
  while (rest.length > 0 && ENV_ASSIGNMENT.test(rest[0])) rest.shift();
  if (rest.length > 0) rest[0] = rest[0].replace(/^\(+/, "");
  return rest[0] === "" ? rest.slice(1) : rest;
}

/**
 * `node` has no subcommand: what it runs is its first argument, a flag (`node -e`, `node --test`) or a script (`node growth.ts`).
 * @param words the segment's words, its leading `VAR=value` assignments and `(` removed
 */
function nameOfSegment(words: string[]): string {
  const [name, ...arguments_] = words.map(unquote);
  const command = baseName(name).replace(/\)+$/, "");
  const next = command === "node" ? arguments_[0] : (SUBCOMMAND_TOOLS.has(command) ? subcommandOf(arguments_) : null);
  return next === null || next === undefined ? command : `${command} ${baseName(next)}`;
}

/**
 * The first argument that is not a flag, past the value of a flag that takes one
 * @param arguments_ the arguments of the command
 */
function subcommandOf(arguments_: string[]): string | null {
  for (let at = 0; at < arguments_.length; at += 1) {
    if (VALUE_FLAGS.has(arguments_[at])) at += 1;
    else if (!arguments_[at].startsWith("-")) return arguments_[at];
  }
  return null;
}
