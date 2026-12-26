/**
 * The test files an acceptance command names that the head does not hold (HEY-433), since rstest runs the files it finds and skips a missing one without a word.
 * PURE: the commands, the head's files and its root folders are handed in, and nothing is run.
 */
import { commandPathTokens } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import type { HeadTree } from "./absent-tests.types.ts";

const COMMENT = /(?:^|\s)#.*$/;
/** A quoted word with no space in it, such as the name filter `'one|two'`: an operator inside it ends no command. */
const QUOTED_WORD = /'[^'\s]*'|"[^"\s]*"/g;
/** Where one command ends and the next begins. The `&` of a redirect such as `2>&1` is not one. */
const COMMAND_END = /&&|\|\||(?<![<>])&(?!>)|[;|]/;
const CLOSING_PARENTHESES = /\)+(?=['"`]*(?:\s|$))/g;
const CHANGES_FOLDER = /(?<![^\s'"`(])(?:cd|pushd)(?!\S)/;
/** A flag that makes another folder the base of the paths beside it. */
const BASE_FOLDER_FLAG = /(?<!\S)(?:-C|--dir|--prefix|--cwd|--root|--filter)(?=[\s=])/;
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
  const code = line.replace(COMMENT, "").replaceAll(QUOTED_WORD, (word) => word.replaceAll(/[&;|]/g, "_"));
  return code.split(COMMAND_END).map((part) => part.replaceAll(CLOSING_PARENTHESES, ""));
}

/** Whether the paths of `part` are relative to another folder: a flag says so, or it runs a package script named after one of `rootDirectories`. PURE. */
function isBasedElsewhere(part: string, rootDirectories: readonly string[]): boolean {
  if (BASE_FOLDER_FLAG.test(part)) return true;
  return part.split(/[\s'"`(]+/).some((word) => rootDirectories.some((folder) => word.startsWith(`${folder}:`)));
}
