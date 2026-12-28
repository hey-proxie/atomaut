/**
 * The test files an acceptance command names that the head does not hold (HEY-433), since rstest runs the files it finds and skips a missing one without a word.
 * PURE: the commands, the head's files and its root folders are handed in, and nothing is run.
 */
import { commandPathTokens } from "../../acceptance-commands/suite-and-checkout-commands/acceptance-path-tokens.ts";
import type { HeadTree } from "./absent-tests.types.ts";

const COMMENT = /(?:^|\s)#.*$/;
/** A quoted string, after the `-c` that makes a shell read it as a script when there is one. */
const QUOTED = /(?<script>(?<!\S)-[a-z]*c\s+)?(?:'[^']*'|"[^"]*")/g;
/** Where one command ends and the next begins. The `&` of a redirect such as `2>&1` is not one. */
const COMMAND_END = /&&|\|\||(?<![<>])&(?!>)|[;|]/;
const CLOSING_PARENTHESES = /\)+(?=['"`]*(?:\s|$))/g;
const CHANGES_FOLDER = /(?<![^\s'"`(])(?:cd|pushd)(?!\S)/;
/** A flag that makes another folder the base of the paths beside it. */
const BASE_FOLDER_FLAG = /(?<!\S)(?:-C|-F|-w|--dir|--prefix|--cwd|--chdir|--root|--filter|--workspace)(?=[\s=])|\byarn\s+workspace\s/;
/** A config file that lies directly in a folder, as `ui/rstest.config.ts` does, whose paths are then that folder's. The group is the folder. */
const FOLDER_CONFIG = /(?<!\S)--config[\s=]+(?:\.\/)?(?<folder>[^\s/]+)\/[^\s/]+(?!\S)/;
const TEST_FILE = /\.test\.tsx?$/;

/**
 * The test files `commands` name by a whole repo-relative path that are not among the head's files, each once, in the order named.
 * @param commands the acceptance commands, run as one shell
 * @param tree the head's files and root folders
 */
export function absentTestFiles(commands: readonly string[], tree: HeadTree): string[] {
  const { files, rootDirs } = tree;
  const named = partsBeforeFolderChange(commands).filter((part) => !isBasedElsewhere(part, rootDirs)).flatMap((part) => commandPathTokens(part));
  return [...new Set(named)].filter((path) => TEST_FILE.test(path) && !path.split("/").includes("..") && !files.has(path));
}

/** Every command of every line of `commands`, up to the first `cd` or `pushd`, after which no path is known to be repo-relative. PURE. */
function partsBeforeFolderChange(commands: readonly string[]): string[] {
  const parts = commands.flatMap((command) => command.split("\n")).flatMap(commandsOfLine);
  const moved = parts.findIndex((part) => CHANGES_FOLDER.test(part));
  return moved === -1 ? parts : [...parts.slice(0, moved), parts[moved].slice(0, parts[moved].search(CHANGES_FOLDER))];
}

/** The commands of one `line`, its comment cut off and the parentheses that close a word dropped. PURE. */
function commandsOfLine(line: string): string[] {
  const code = withoutQuotedOperators(line.replace(COMMENT, ""));
  return code.split(COMMAND_END).map((part) => part.replaceAll(CLOSING_PARENTHESES, ""));
}

/** `code` with each operator inside a quoted string, such as the name filter `'one | two'`, made a plain character: it ends no command unless the string is a `-c` script. PURE. */
function withoutQuotedOperators(code: string): string {
  return code.replaceAll(QUOTED, (quoted, script: string | undefined) => (script === undefined ? quoted.replaceAll(/[&;|]/g, "_") : quoted));
}

/** Whether the paths of `part` are relative to another folder: a flag or the config it names says so, or it runs a package script named `<folder>:<name>`, each folder one of `rootDirectories`. PURE. */
function isBasedElsewhere(part: string, rootDirectories: readonly string[]): boolean {
  const configFolder = FOLDER_CONFIG.exec(part)?.groups?.folder ?? "";
  if (BASE_FOLDER_FLAG.test(part) || rootDirectories.includes(configFolder)) return true;
  return part.split(/[\s'"`(]+/).some((word) => rootDirectories.some((folder) => word.startsWith(`${folder}:`)));
}
