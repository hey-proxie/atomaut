/**
 * The rule that refuses a search over every worktree, repository or cache before it starts (HEY-482): such a walk stalls the host's disk for every run. A Bash command is read as the other gates
 * read it (`shell-reading/`), so a `cd`, a pipe or a `bash -c` changes nothing and text that only mentions a search is none. What cannot be read from the text is allowed.
 *
 * @module
 */
import { join, resolve } from "node:path";
import { followCommands } from "../shell-reading/git-commands.ts";
import type { ShellCommand } from "../shell-reading/shell-script.types.ts";
import { baseName, programAt } from "../shell-reading/shell-handoffs.ts";
import { hasGlob, isGuarded, wideFolder } from "./guarded-paths.ts";
import { searchOf } from "./search-programs.ts";
import { assign, braced, CONDITIONAL, filled, under } from "./shell-values.ts";
import type { CommandReader, IsGiven, Judged, Judging, Search, SearchCall, SearchHost, SearchJudgment, SearchRoots, Upstream, WideSearch } from "./wide-search.types.ts";
import type { Filling } from "./shell-values.types.ts";

/** The tools the rule judges. */
export const SEARCH_TOOLS: ReadonlySet<string> = new Set(["Bash", "Grep", "Glob"]);

const NOTHING: SearchJudgment = { unread: 0 };
/** A program that gives the one it runs more words than the command holds. */
const FEEDS: ReadonlySet<string> = new Set(["xargs", "parallel"]);
/** The commands of the tool that run the command after their `--`. */
const RUNS_AFTER = /^(?:budget run|process start)$/;
const TOOL_COMMAND = /^(?:(?:\S*\/)?(?:atomaut|agent-org)|(?:\S*\/)?bin\.ts)$/;

/** Why the `call` is refused on `host`, or undefined when it may run. */
export function wideSearchRefusal(call: SearchCall, host: SearchHost): string | undefined {
  const { found } = judgeSearch(call, host);
  return found === undefined ? undefined : refusalOf(found, host.roots);
}

/** What the rule finds in one `call` of a tool on `host`: the first wide search, and how many roots it could not read. */
export function judgeSearch(call: SearchCall, host: SearchHost): SearchJudgment {
  if (call.tool === "Bash") return judgeCommand(String(call.input.command ?? ""), call.cwd, host);
  if (call.tool === "Grep") return judgeGrep(call, host);
  return call.tool === "Glob" ? judgeGlob(call, host) : NOTHING;
}

function refusalOf({ program, folder }: WideSearch, { ticketsDirectory }: SearchRoots): string {
  const record = ticketsDirectory === undefined ? "`brief.md` and `outcome.json` in its ticket folder" : `\`${join(ticketsDirectory, "<KEY>", "brief.md")}\` and \`outcome.json\``;
  return `refused, because \`${program}\` would read everything under \`${folder}\`, which holds every worktree, repository or cache of this host, and stalls its disk for every run. `
    + `Name one worktree, one ticket's folder or one result folder; use \`git grep\` in one repository; or read the path from the ticket's own record (${record}). \`find -maxdepth 2\` is allowed.`;
}

function judgeGrep(call: SearchCall, host: SearchHost): SearchJudgment {
  const paths = toolPaths(call, host);
  if (paths === undefined) return { unread: 1 };
  const folder = paths.map((path) => wideFolder(path, host)).find((each) => each !== undefined);
  return folder === undefined ? NOTHING : { found: { program: "Grep", folder }, unread: 0 };
}

/** A Glob `call` walks from its path joined with its pattern's fixed start on `host`; a pattern of at most two parts and no `**` is a small depth. */
function judgeGlob(call: SearchCall, host: SearchHost): SearchJudgment {
  const pattern = String(call.input.pattern ?? "");
  const parts = pattern.split("/");
  if (isShallowGlob(pattern, parts)) return NOTHING;
  const folders = globStarts(call, parts, host);
  if (folders === undefined) return { unread: 1 };
  const folder = folders.find((each) => isGuarded(resolve(each), host));
  return folder === undefined ? NOTHING : { found: { program: "Glob", folder }, unread: 0 };
}

/** Whether the walk of `pattern` goes at most two of its `parts` below its fixed start. */
function isShallowGlob(pattern: string, parts: readonly string[]): boolean {
  const first = parts.findIndex((part) => hasGlob(part));
  return !pattern.includes("**") && (first === -1 || parts.length - first <= 2);
}

/** The folders the Glob `call` starts to walk at: the `parts` of its pattern before the first glob, under its path on `host`. */
function globStarts(call: SearchCall, parts: readonly string[], host: SearchHost): readonly string[] | undefined {
  const first = parts.findIndex((part) => hasGlob(part));
  const start = parts.slice(0, first === -1 ? -1 : first).join("/") || (parts[0] === "" ? "/" : ".");
  const bases = toolPaths(call, host);
  return under(bases, filled(start, { home: host.roots.home, cwd: bases, variables: new Map() }));
}

/** The absolute paths the `path` of the `input` names on `host`, the `cwd` the call runs in when it names none. */
function toolPaths({ input, cwd }: SearchCall, host: SearchHost): readonly string[] | undefined {
  const bases = cwd === undefined ? undefined : [cwd];
  const path = typeof input.path === "string" && input.path !== "" ? input.path : ".";
  return under(bases, filled(path, { home: host.roots.home, cwd: bases, variables: new Map() }));
}

function judgeCommand(command: string, cwd: string | undefined, host: SearchHost): SearchJudgment {
  const judging: Judging = { host, cwd: cwd === undefined ? undefined : [cwd], variables: new Map(), judged: [], lost: [] };
  followCommands(command, { command: commandReader(judging), script: () => {}, gaveUp: () => {} });
  return totalOf(judging.judged);
}

/** The first wide search of `judged`, and the roots none of them could read. */
function totalOf(judged: readonly SearchJudgment[]): SearchJudgment {
  let unread = 0;
  for (const each of judged) unread += each.unread;
  return { found: judged.find(({ found }) => found !== undefined)?.found, unread };
}

/** What reads each command of a line into `judging`: what it assigns, then the search it makes. One handed to another machine reads that machine's disk, so it is left. */
function commandReader(judging: Judging): CommandReader {
  return (shell, upstream, place) => {
    if (place.remote) return;
    noteDirectory(shell, judging);
    const filling = fillingAt(place.moves, judging);
    const isAlternative = shell.alternative === true;
    if (!isAlternative) assign(shell.words, filling);
    judging.judged.push(...judgedSearch(shell, upstream, { filling: isAlternative ? { ...filling, cwd: undefined } : filling, host: judging.host }));
  };
}

/** The judgment of the search `shell` makes, its words filled in by `filling` and judged on `host`, as a list of one, or of none; `upstream` is what is piped to it. */
function judgedSearch(shell: ShellCommand, upstream: Upstream, { filling, host }: Judged): SearchJudgment[] {
  const isGiven = (): boolean => upstream().length > 0 || shell.reads.length + shell.heredocs.length + shell.hereStrings.length > 0;
  const search = searchIn(shell.words, isGiven);
  return search === undefined || search.shallow ? [] : [judgeRoots(search, filling, host)];
}

function noteDirectory(shell: ShellCommand, { lost }: Judging): void {
  if (isLosingDirectory(shell)) lost.push(shell);
}

/** Whether the directory after the command of `words`, `alternative` when it follows a `||`, cannot be told: `popd` returns to one the reader does not keep, and a `cd` that may not run leaves either of two. */
function isLosingDirectory({ words, alternative }: ShellCommand): boolean {
  const isMove = words.some((word) => word === "cd" || word === "pushd");
  return words.includes("popd") || (words[0] === "pushd" && words.length === 1) || (isMove && (alternative === true || CONDITIONAL.has(words[0])));
}

/** What a command's words are filled in from, by the `host`, `cwd`, `variables` of the line and the commands that `lost` its directory, once the `cd`s of `moves` are made; its directory is undefined once one cannot be read. */
function fillingAt(moves: readonly string[], { host, cwd, variables, lost }: Judging): Filling {
  let filling: Filling = { home: host.roots.home, cwd, variables };
  for (const move of moves) filling = { ...filling, cwd: move.startsWith("-") ? undefined : under(filling.cwd, filled(move, filling)) };
  return lost.length > 0 ? { ...filling, cwd: undefined } : filling;
}

/** The search the `words` of a command make, run through the tool's `budget run` and `process start`; `isGiven` says whether the command is given something to read. */
function searchIn(words: readonly string[], isGiven: IsGiven): Search | undefined {
  const program = programRun(words);
  if (program === undefined) return undefined;
  const fed = words.slice(0, words.length - program.length).some((word) => FEEDS.has(baseName(word)));
  const search = searchOf(baseName(program[0]), program.slice(1), isGiven);
  return search === undefined ? undefined : { ...search, fed };
}

/** The program `words` run and its arguments, past every `budget run ... --` and `process start ... --` before it. */
function programRun(words: readonly string[]): readonly string[] | undefined {
  let rest: readonly string[] | undefined = words;
  let program: readonly string[] | undefined;
  while (rest !== undefined) {
    program = programIn(rest);
    rest = program === undefined ? undefined : handedOn(program);
  }
  return program;
}

function programIn(words: readonly string[]): readonly string[] | undefined {
  const at = programAt(words);
  return at === -1 ? undefined : words.slice(at);
}

/** The words `program` hands the tool's `budget run` or `process start` to run, or undefined when it is neither. */
function handedOn(program: readonly string[]): readonly string[] | undefined {
  const separator = program.indexOf("--");
  if (separator === -1) return undefined;
  const before = program.slice(0, separator);
  const at = before.findIndex((word) => TOOL_COMMAND.test(word));
  return at !== -1 && RUNS_AFTER.test(before.slice(at + 1, at + 3).join(" ")) ? program.slice(separator + 1) : undefined;
}

/** The `roots` of a search of `program` judged one by one by `filling` and `host`. A search another program feeds (`fed`), which names no root of its own, is unread. */
function judgeRoots({ program, roots, fed }: Search, filling: Filling, host: SearchHost): SearchJudgment {
  if (fed && roots.length === 1 && roots[0] === ".") return { unread: 1 };
  const each = roots.flatMap((word) => braced(word) ?? [undefined]).map((root) => rootPaths(root, filling));
  const folder = each.flatMap((paths = []) => paths).map((path) => wideFolder(path, host)).find((wide) => wide !== undefined);
  return { found: folder === undefined ? undefined : { program, folder }, unread: each.filter((paths) => paths === undefined).length };
}

/** The absolute paths `root` names by `filling`; `{}` stands for what another program puts there, so it is unread. */
function rootPaths(root: string | undefined, filling: Filling): readonly string[] | undefined {
  return root === undefined || root.includes("{}") ? undefined : under(filling.cwd, filled(root, filling));
}
