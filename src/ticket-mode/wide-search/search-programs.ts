/**
 * What each search program reads of its arguments (HEY-482): the roots it would walk, and whether a small depth bounds the walk. An argument that is a pattern or an option's value is never a root.
 *
 * @module
 */
import type { Adding, IsGiven, Parsed, Search, SearchReader, ValueOptions } from "./wide-search.types.ts";

/** A depth this small, or smaller, is allowed. */
const SHALLOW_DEPTH = 2;
const HERE: readonly string[] = ["."];
/** The start of find's expression, after its paths. */
const EXPRESSION = /^(?:-|\(|\)|!|,)/;

const words = (text: string): string[] => text.split(" ");

const GREP_VALUES: ValueOptions = { short: "efmABCdD", long: words("regexp file max-count after-context before-context context directories devices include exclude exclude-dir exclude-from label binary-files group-separator color-mode") };
const UGREP_VALUES: ValueOptions = { short: "efmABCdDgJMNOtT", long: words("regexp file max-count after-context before-context context directories devices include exclude exclude-dir include-dir include-from exclude-from glob file-type jobs format file-magic neg-regexp max-files") };
const RG_VALUES: ValueOptions = { short: "ABCdeEfgjmMrtT", long: words("after-context before-context context color colors context-separator max-depth maxdepth encoding engine file glob iglob max-columns max-count max-filesize path-separator pre pre-glob regexp replace sort sortr threads type type-add type-not type-clear ignore-file field-context-separator field-match-separator hyperlink-format generate dfa-size-limit regex-size-limit") };
const FD_VALUES: ValueOptions = { short: "dteEjcS", long: words("max-depth maxdepth min-depth exact-depth type extension exclude threads color size changed-within changed-before owner max-results ignore-file path-separator batch-size format base-directory search-path and") };
const DU_VALUES: ValueOptions = { short: "dtXB", long: words("max-depth threshold exclude exclude-from block-size files0-from time-style") };
const LS_VALUES: ValueOptions = { short: "IwT", long: words("ignore hide width tabsize block-size format sort time time-style color quoting-style") };

const grep: SearchReader = (arguments_) => {
  const read = parsed(arguments_, GREP_VALUES);
  return isRecursive(read) ? { roots: pathsAfterPattern(read), shallow: false } : undefined;
};

const ugrep: SearchReader = (arguments_) => {
  const read = parsed(arguments_, UGREP_VALUES);
  return isRecursive(read) ? { roots: pathsAfterPattern(read), shallow: hasAny(read, "1", "2") || isShallow(read, "max-depth", "depth") } : undefined;
};

const rg: SearchReader = (arguments_, isGiven) => {
  const read = parsed(arguments_, RG_VALUES);
  if (hasAny(read, "h", "V", "type-list", "pcre2-version")) return undefined;
  const roots = pathsAfterPattern(read);
  return roots === HERE && isGiven() ? undefined : { roots, shallow: isShallow(read, "d", "max-depth", "maxdepth") };
};

const fd: SearchReader = (arguments_) => {
  const read = parsed(withoutCommands(arguments_), FD_VALUES);
  if (hasAny(read, "h")) return undefined;
  return { roots: fdRoots(read), shallow: isShallow(read, "d", "max-depth", "maxdepth", "exact-depth") };
};

/** The roots of `fd` as `read`: what `--search-path` names, else the operands after the pattern, each under `--base-directory`. */
function fdRoots(read: Parsed): readonly string[] {
  const searched = valuesOf(read, "search-path");
  const named = searched.length > 0 ? searched : read.operands.slice(1);
  const roots = named.length > 0 ? named : HERE;
  const [base] = valuesOf(read, "base-directory");
  return base === undefined ? roots : roots.map((root) => (/^[/~]/.test(root) ? root : `${base}/${root}`));
}

/** `arguments_` without the commands fd runs on what it finds, each up to its `;`. */
function withoutCommands(arguments_: readonly string[]): readonly string[] {
  const at = arguments_.findIndex((word) => /^(?:-x|-X|--exec|--exec-batch)$/.test(word));
  if (at === -1) return arguments_;
  const end = arguments_.indexOf(";", at);
  return end === -1 ? arguments_.slice(0, at) : [...arguments_.slice(0, at), ...withoutCommands(arguments_.slice(end + 1))];
}

/** A depth of `du` bounds what it prints and not what it reads, so none of its `arguments_` is read as one. */
const du: SearchReader = (arguments_) => {
  const read = parsed(arguments_, DU_VALUES);
  if (hasAny(read, "files0-from")) return undefined;
  return { roots: read.operands.length > 0 ? read.operands : HERE, shallow: false };
};

const ls: SearchReader = (arguments_) => {
  const read = parsed(arguments_, LS_VALUES);
  return hasAny(read, "R", "recursive") ? { roots: read.operands.length > 0 ? read.operands : HERE, shallow: false } : undefined;
};

/** `arguments_` as options and operands, reading the value of each option `takes` names. */
function parsed(arguments_: readonly string[], takes: ValueOptions): Parsed {
  const options = new Map<string, string[]>();
  const operands: string[] = [];
  const adding: Adding = { takes, add: (name, value) => void options.set(name, [...(options.get(name) ?? []), value]) };
  const end = arguments_.indexOf("--");
  const before = end === -1 ? arguments_ : arguments_.slice(0, end);
  for (let at = 0; at < before.length; at += 1) at += readWord(before.slice(at, at + 2), adding, operands);
  return { options, operands: [...operands, ...(end === -1 ? [] : arguments_.slice(end + 1))] };
}

/** Read `word` into `adding` as an option, or into the `operands`; returns 1 when it took `next` as its value. */
function readWord([word, next]: readonly string[], adding: Adding, operands: string[]): number {
  if (word.startsWith("--")) return longOption(word, next, adding);
  if (word.length > 1 && word.startsWith("-")) return shortOptions(word, next, adding);
  operands.push(word);
  return 0;
}

/** Add the long option `word` by the `add` of `takes`; returns 1 when it took `next` as its value. */
function longOption(word: string, next: string | undefined, { takes, add }: Adding): number {
  const equals = word.indexOf("=");
  const name = word.slice(2, equals === -1 ? undefined : equals);
  const isTaken = equals === -1 && takes.long.includes(name);
  const own = equals === -1 ? "" : word.slice(equals + 1);
  add(name, isTaken ? (next ?? "") : own);
  return isTaken ? 1 : 0;
}

/** Add by `add` each letter of the cluster `word`, the first one `takes` names ending it with the rest as its value; returns 1 when that value is `next`. */
function shortOptions(word: string, next: string | undefined, { takes, add }: Adding): number {
  const letters = [...word.slice(1)];
  const valued = letters.findIndex((letter) => takes.short.includes(letter));
  const bare = valued === -1 ? letters : letters.slice(0, valued);
  for (const letter of bare) add(letter, "");
  if (valued === -1) return 0;
  const attached = word.slice(valued + 2);
  add(letters[valued], attached === "" ? (next ?? "") : attached);
  return attached === "" ? 1 : 0;
}

const hasAny = ({ options }: Parsed, ...names: string[]): boolean => names.some((name) => options.has(name));
const valuesOf = ({ options }: Parsed, ...names: string[]): string[] => names.flatMap((name) => options.get(name) ?? []);

/** Whether one of the depth options `names` of `read` holds a small depth; a `min,max` value is read by its last number. */
const isShallow = (read: Parsed, ...names: string[]): boolean => valuesOf(read, ...names).some((value) => Number(value.split(",").at(-1)) <= SHALLOW_DEPTH);

/** The operands of `read` after the pattern, or all of them when an option gave the pattern, and the directory when there is none. */
function pathsAfterPattern(read: Parsed): readonly string[] {
  const isPatternGiven = hasAny(read, "e", "f", "regexp", "file", "neg-regexp", "files");
  const paths = read.operands.slice(isPatternGiven ? 0 : 1).filter((path) => path !== "-");
  return paths.length > 0 ? paths : HERE;
}

const isRecursive = (read: Parsed): boolean => hasAny(read, "r", "R", "recursive", "dereference-recursive") || valuesOf(read, "d", "directories").includes("recurse");

/** The words of find's and bfs's own options, which stand before the paths. */
const FIND_OPTION = /^-(?:[HLPEXdxs]|O\d*)$/;
const FIND_VALUE_OPTION = /^-[DSj]$/;

const find: SearchReader = (arguments_) => {
  const paths = findPaths(arguments_);
  const depth = arguments_[arguments_.indexOf("-maxdepth") + 1];
  return { roots: paths.length > 0 ? paths : HERE, shallow: arguments_.includes("-maxdepth") && Number(depth) <= SHALLOW_DEPTH };
};

/** The paths of `find` among its `arguments_`: those after its options and before its expression. */
function findPaths(arguments_: readonly string[]): string[] {
  let at = 0;
  while (isFindOption(arguments_[at])) at += FIND_VALUE_OPTION.test(arguments_[at]) ? 2 : 1;
  const rest = arguments_.slice(at);
  const end = rest.findIndex((word) => EXPRESSION.test(word) && word !== "--");
  const paths = rest.slice(0, end === -1 ? rest.length : end).filter((word) => word !== "--");
  return paths;
}

const isFindOption = (word = ""): boolean => FIND_OPTION.test(word) || FIND_VALUE_OPTION.test(word);

const rgrep: SearchReader = (arguments_) => grep(["-r", ...arguments_], () => false);

const bfs: SearchReader = (arguments_, isGiven) => {
  const named = arguments_.filter((_, index) => arguments_[index - 1] === "-f");
  const read = find(arguments_, isGiven);
  return read === undefined || named.length === 0 ? read : { ...read, roots: [...findPaths(arguments_), ...named] };
};

const READERS: Readonly<Record<string, SearchReader>> = { rgrep, grep, egrep: grep, fgrep: grep, zgrep: grep, ugrep, ug: ugrep, rg, find, bfs, fd, fdfind: fd, du, ls };

/** The search the program `name` makes with `arguments_`, `isGiven` saying whether it is given something to read; undefined when it makes none. PURE. */
export function searchOf(name: string, arguments_: readonly string[], isGiven: IsGiven): Omit<Search, "fed"> | undefined {
  if (!Object.hasOwn(READERS, name) || arguments_.some((word) => word === "--help" || word === "--version")) return undefined;
  const read = READERS[name](arguments_, isGiven);
  return read === undefined ? undefined : { program: name, ...read };
}
