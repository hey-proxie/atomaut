/**
 * Which words of a `find` or `bfs` command are its paths (HEY-482). `bfs`, which also stands for `find` in a Claude Code shell, takes a path anywhere among its options and expression, so every word
 * that no option or test takes as its value is one, the value of `bfs`'s `-f` included. GNU `find` stops with an error at a path that follows its expression, so judging one there refuses nothing that would have run.
 *
 * @module
 */
import type { FindRead, Reading } from "./find-arguments.types.ts";

const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));

/** The options and tests whose next word is their value. */
const TAKE_ONE = words(
  "-D -S -j -amin -anewer -atime -cmin -cnewer -context -ctime -files0-from -flags -fls -fprint -fprint0 -fstype -gid -group -ilname -iname -inum -ipath -iregex -iwholename -limit -links -lname -maxdepth "
    + "-mindepth -mmin -mtime -name -newer -path -perm -printf -regex -regextype -samefile -since -size -type -uid -used -user -wholename -xattrname -xtype",
);
/** `-newerXY`, which compares one of a file's times with another's. */
const NEWER = /^-(?:[aBcm]newer|newer[aBcm][aBcmt])$/;
/** The actions that run the command up to their `;`. */
const RUN = words("-exec -execdir -ok -okdir");
/** A word of the expression or an option, and so no path. */
const NOT_A_PATH = /^(?:-.*|\(|\)|!|,|;)$/;

/** The paths `arguments_` name, and the last `-maxdepth` among them. PURE. */
export function findRead(arguments_: readonly string[]): FindRead {
  const reading: Reading = { paths: [], depths: [] };
  for (let at = 0; at < arguments_.length; at += 1) at += readAt(arguments_, at, reading);
  return { paths: reading.paths, depth: reading.depths.at(-1) };
}

/** Read the word at `at` of `arguments_` into `reading`, and give how many of the words after it belong to it. */
function readAt(arguments_: readonly string[], at: number, reading: Reading): number {
  const word = arguments_[at];
  if (RUN.has(word)) return commandLength(arguments_.slice(at + 1));
  if (word === "-fprintf") return 2;
  if (word === "-maxdepth") reading.depths.push(arguments_[at + 1]);
  if (!NOT_A_PATH.test(word)) reading.paths.push(word);
  return TAKE_ONE.has(word) || NEWER.test(word) ? 1 : 0;
}

/** How many words the command an action runs takes of `after`: up to its `;`, or its `{} +`. */
function commandLength(after: readonly string[]): number {
  const end = after.findIndex((word, at) => word === ";" || (word === "+" && after[at - 1] === "{}"));
  return end === -1 ? after.length : end + 1;
}
