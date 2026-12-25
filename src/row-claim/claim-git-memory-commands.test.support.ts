/**
 * One repository of the in-memory git (`claim-git-memory.test.support.ts`): the answer to each command that reads a name or holds a tree.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { realLocation } from "../lib/real-location.ts";
import {
  branchOf, checkOut, commitAt, failed, filesAt, filesUnder, flagless, headSha, history, lines, lookUp, newState, type Head, type State,
} from "./claim-git-memory-state.test.support.ts";
import { add, between, commit, diff, fetch, log, merge, push, reset, type Command } from "./claim-git-memory-history.test.support.ts";

export type Repository = { holds: (folder: string) => boolean; answer: (folder: string, args: string[]) => string; state: State };

const nothing: Command = () => "";

const COMMANDS: Record<string, Command> = {
  add, commit, merge, fetch, push, reset, log, diff, clean, config, worktree, status, branch, remote,
  checkout: switchTo, switch: switchTo, "ls-remote": lsRemote, "rev-parse": revParse, "rev-list": revList, "merge-base": mergeBase,
  "symbolic-ref": symbolicRef, "for-each-ref": forEachRef, "update-ref": updateRef, "cat-file": catFile, "check-ignore": checkIgnore, tag, init: nothing,
};

export function gitRepository(root: string, files: Record<string, string>): Repository {
  return repositoryOver(newState(root, files));
}

export function repositoryOver(state: State): Repository {
  return { holds: (folder) => state.trees.has(realLocation(folder)), answer: (folder, args) => answer(state, folder, args), state };
}

function answer(state: State, folder: string, args: string[]): string {
  if (args[0] === "-c") return answer(withSetting(state, args[1]!), folder, args.slice(2));
  const command = COMMANDS[args[0]!];
  if (command === undefined) throw new Error(`the in-memory git does not know \`git ${args.join(" ")}\``);
  return command(state, folder, args.slice(1));
}

/** `state` as one command with `-c <setting>` sees it: a copy that shares everything the command changes, with the identity `setting` gives. */
function withSetting(state: State, setting: string): State {
  const [name, value] = setting.split(/=(.*)/s);
  return { ...state, identity: { ...state.identity, [name!.replace("user.", "")]: value } };
}

/** `config --get remote.origin.url` answers; every other `config` only seeds a repository. Takes `state`, `args`. */
function config(state: State, _folder: string, args: string[]): string {
  return args[0] === "--get" && args[1] === "remote.origin.url" ? `${state.url}\n` : "";
}

/** `remote set-url origin <url>`, where an address that is not the one the repository had cannot be reached, and `remote add`. Takes `state`, `action`, `url`. */
function remote(state: State, _folder: string, [action, , url]: string[]): string {
  if (action === "set-url") Object.assign(state, { lost: url !== state.url });
  if (action !== "add" && action !== "set-url") throw new Error(`the in-memory git does not know \`git remote ${action}\``);
  Object.assign(state, { url });
  return "";
}

function switchTo(state: State, folder: string, args: string[]): string {
  const [name, start] = flagless(args);
  if (args.includes("--detach")) return detach(state, folder, name);
  if (args.includes("-b") || args.includes("-c")) state.branches.set(name!, commitAt(state, folder, start ?? "HEAD"));
  if (!state.branches.has(name!)) return detach(state, folder, name);
  checkOut(state, folder, { branch: name! });
  return "";
}

function detach(state: State, folder: string, ref = "HEAD"): string {
  checkOut(state, folder, { sha: commitAt(state, folder, ref) });
  return "";
}

/** `tag <name>`: the commit HEAD is at. Takes `state`, `folder`, `name`. */
function tag(state: State, folder: string, [name]: string[]): string {
  state.refs.set(`refs/tags/${name}`, headSha(state, folder));
  return "";
}

/** `update-ref <ref> <sha>`, and `update-ref -d <ref>`. Takes `state`, `folder`, `args`. */
function updateRef(state: State, folder: string, args: string[]): string {
  const [ref, sha] = flagless(args);
  if (args.includes("-d")) state.refs.delete(ref!);
  else state.refs.set(ref!, commitAt(state, folder, sha!));
  return "";
}

function branch(state: State, folder: string, args: string[]): string {
  const [name, start] = flagless(args);
  if (args.includes("--list")) return state.branches.has(name!) ? `  ${name}\n` : "";
  if (args.includes("-D")) state.branches.delete(name!);
  else state.branches.set(name!, commitAt(state, folder, start ?? "HEAD"));
  return "";
}

function worktree(state: State, folder: string, [action, ...args]: string[]): string {
  if (action === "list") return [...state.trees].map(([path, head]) => listed(state, path, head)).join("\n");
  if (action === "add") return addTree(state, folder, args);
  if (action === "remove") return removeTree(state, folder, args);
  if (action === "prune") return prune(state);
  throw new Error(`the in-memory git does not know \`git worktree ${action}\``);
}

function prune(state: State): string {
  for (const path of state.trees.keys()) if (!existsSync(path)) state.trees.delete(path);
  return "";
}

function listed(state: State, path: string, head: Head): string {
  const on = "sha" in head ? "detached" : `branch refs/heads/${head.branch}`;
  return `worktree ${path}\nHEAD ${"sha" in head ? head.sha : state.branches.get(head.branch)}\n${on}\n`;
}

/** `worktree add [--quiet] [--detach] [-b|-B <name>] <path> [<start>]`: `args`, asked in `folder` of the repository `state`. */
function addTree(state: State, folder: string, args: string[]): string {
  const at = args.findIndex((arg) => arg === "-b" || arg === "-B");
  const made = at === -1 ? undefined : args[at + 1]!;
  const [path, start] = flagless(args.filter((_arg, index) => at === -1 || index !== at + 1));
  const tree = resolve(folder, path!);
  assertEmpty(state, tree, path!);
  const sha = () => commitAt(state, folder, start ?? "HEAD");
  if (args.includes("--detach")) return addDetached(state, tree, sha());
  if (made !== undefined) makeBranch(state, { name: made, sha: sha(), reset: args[at] === "-B" });
  const on = made ?? start!;
  return addOnBranch(state, tree, on);
}

function addOnBranch(state: State, tree: string, name: string): string {
  assertFree(state, name);
  checkOut(state, tree, { branch: name });
  return "";
}

function assertEmpty(state: State, tree: string, path: string): void {
  if (existsSync(tree) && readdirSync(tree).length > 0) throw failed(128, `fatal: '${path}' already exists`);
  if (!existsSync(tree) && state.trees.has(realLocation(tree))) throw failed(128, `fatal: '${path}' is a missing but already registered worktree`);
}

function addDetached(state: State, tree: string, sha: string): string {
  checkOut(state, tree, { sha });
  return "";
}

function makeBranch(state: State, { name, sha, reset: again }: { name: string; sha: string; reset: boolean }): void {
  if (!again && state.branches.has(name)) throw failed(255, `fatal: a branch named '${name}' already exists`);
  state.branches.set(name, sha);
}

function assertFree(state: State, name: string): void {
  if (!state.branches.has(name)) throw failed(128, `fatal: invalid reference: ${name}`);
  if ([...state.trees.values()].some((head) => "branch" in head && head.branch === name)) throw failed(128, `fatal: '${name}' is already used by worktree`);
}

function removeTree(state: State, folder: string, args: string[]): string {
  const [path] = flagless(args);
  const tree = realLocation(resolve(folder, path!));
  if (!state.trees.has(tree)) throw failed(128, `fatal: '${path}' is not a working tree`);
  const dirty = existsSync(tree) && status(state, tree) !== "";
  if (!args.includes("--force") && dirty) throw failed(128, `fatal: '${path}' contains modified or untracked files, use --force to delete it`);
  rmSync(tree, { recursive: true, force: true });
  state.trees.delete(tree);
  return "";
}

function status(state: State, folder: string): string {
  const had = filesAt(state, headSha(state, folder));
  const now = filesUnder(folder);
  const changed = Object.keys(had).filter((path) => now[path] !== had[path]).map((path) => ` ${path in now ? "M" : "D"} ${path}`);
  return lines([...changed, ...untracked(state, folder).map((path) => `?? ${path}`)]);
}

function untracked(state: State, folder: string): string[] {
  const had = filesAt(state, headSha(state, folder));
  const ignored = excluded(state);
  return Object.keys(filesUnder(folder)).filter((path) => !(path in had) && !ignored.includes(path));
}

/** The lines of the clone's `info/exclude`. Takes `state`. */
function excluded(state: State): string[] {
  const path = join(state.root, ".git", "info", "exclude");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

/** `clean -f[d][q]`: the untracked files go. Takes `state`, `folder`. */
function clean(state: State, folder: string): string {
  for (const path of untracked(state, folder)) rmSync(join(folder, path), { force: true });
  return "";
}

/** `check-ignore --quiet <path>`: exit 1 when git does not ignore it. Takes `state`, `args`. */
function checkIgnore(state: State, _folder: string, args: string[]): string {
  const [path] = flagless(args);
  if (!excluded(state).includes(path!)) throw failed(1, "");
  return "";
}

/** `ls-remote [--symref] [--exit-code] [--heads] origin [<ref>]`. Takes `state`, `args`. */
function lsRemote(state: State, _folder: string, args: string[]): string {
  if (state.lost) throw failed(128, `fatal: '${state.url}' does not appear to be a git repository`);
  const [, wanted] = flagless(args);
  if (args.includes("--symref")) return `ref: refs/heads/${state.defaultBranch}\tHEAD\n${state.origin.get(state.defaultBranch)}\tHEAD\n`;
  const name = wanted?.replace(/^refs\/heads\//, "");
  const found = [...state.origin].filter(([each]) => name === undefined || each === name);
  if (found.length === 0 && args.includes("--exit-code")) throw failed(2, "");
  return lines(found.map(([each, sha]) => `${sha}\trefs/heads/${each}`));
}

function revParse(state: State, folder: string, args: string[]): string {
  if (args.includes("--git-common-dir")) return `${join(realLocation(state.root), ".git")}\n`;
  const [ref] = flagless(args);
  if (args.includes("--abbrev-ref")) return `${branchOf(state, folder) ?? "HEAD"}\n`;
  if (args.includes("--quiet") && lookUp(state, folder, ref!) === undefined) throw failed(1, "");
  return `${commitAt(state, folder, ref!)}\n`;
}

/** `symbolic-ref [--quiet] [--short] HEAD|refs/remotes/origin/HEAD`. Takes `state`, `folder`, `args`. */
function symbolicRef(state: State, folder: string, args: string[]): string {
  const [ref] = flagless(args);
  const short = args.includes("--short");
  if (ref === "refs/remotes/origin/HEAD") return `${short ? "origin/" : "refs/remotes/origin/"}${state.clonedDefault}\n`;
  const name = branchOf(state, folder);
  if (name === undefined) throw failed(128, "fatal: ref HEAD is not a symbolic ref");
  return `${short ? "" : "refs/heads/"}${name}\n`;
}

function revList(state: State, folder: string, args: string[]): string {
  return `${between(state, folder, flagless(args)[0]!).length}\n`;
}

function mergeBase(state: State, folder: string, args: string[]): string {
  const [older, newer] = flagless(args);
  if (!history(state, commitAt(state, folder, newer!)).has(commitAt(state, folder, older!))) throw failed(1, "");
  return "";
}

/** `cat-file -e <ref>`: exit 128 when the repository has no such commit. Takes `state`, `folder`, `args`. */
function catFile(state: State, folder: string, args: string[]): string {
  commitAt(state, folder, flagless(args)[0]!);
  return "";
}

/** `for-each-ref <ref>`, and `for-each-ref [--merged <ref>] --format=<f> refs/heads` with `%(refname)`, `%(refname:short)` and `%(objectname)`. Takes `state`, `folder`, `args`. */
function forEachRef(state: State, folder: string, args: string[]): string {
  const format = args.find((arg) => arg.startsWith("--format="))?.slice("--format=".length);
  if (format === undefined) return lines([...state.refs].filter(([ref]) => ref === args[0]).map(([ref, sha]) => `${sha} commit\t${ref}`));
  const merged = args.includes("--merged") ? history(state, commitAt(state, folder, args[args.indexOf("--merged") + 1]!)) : undefined;
  const names = [...state.branches.keys()].sort().filter((name) => merged === undefined || merged.has(state.branches.get(name)!));
  return lines(names.map((name) => format.replace("%(refname:short)", name).replace("%(refname)", `refs/heads/${name}`).replace("%(objectname)", state.branches.get(name)!)));
}

