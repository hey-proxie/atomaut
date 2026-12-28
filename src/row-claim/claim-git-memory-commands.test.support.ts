/**
 * One repository of the in-memory git (`claim-git-memory.test.support.ts`): the answer to each command that reads a name or holds a tree.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { realLocation } from "../lib/git/real-location.ts";
import { present } from "../lib/present.ts";
import type { NewBranch, Repository } from "./claim-git-memory-commands.test.support.types.ts";
import { between, commit, diff, fetch, log, merge, push, reset } from "./claim-git-memory-history.test.support.ts";
import type { Command } from "./claim-git-memory-history.test.support.types.ts";
import { add, clean, excluded, status } from "./claim-git-memory-index.test.support.ts";
import { branchOf, checkOut, commitAt, failed, flagless, headSha, history, lines, lookUp, newState } from "./claim-git-memory-state.test.support.ts";
import type { Head, State } from "./claim-git-memory-state.test.support.types.ts";

const COMMANDS: Record<string, Command> = {
  add, commit, merge, fetch, push, reset, log, diff, clean, config, worktree, status, branch, remote,
  checkout, switch: switchBranch, "ls-remote": lsRemote, "rev-parse": revParse, "rev-list": revList, "merge-base": mergeBase,
  "symbolic-ref": symbolicRef, "for-each-ref": forEachRef, "update-ref": updateRef, "cat-file": catFile, "check-ignore": checkIgnore, tag,
};

/** The options each command is known with: the ones a contract case asks real git. Any other is refused by name, never passed over. */
const OPTIONS: Record<string, string> = {
  add: "-A", branch: "--list -D", "cat-file": "-e", "check-ignore": "--quiet", checkout: "--quiet -q --detach -b", switch: "--quiet --detach -c", clean: "-fdq",
  commit: "--quiet -q --allow-empty --no-edit -m", config: "--get", diff: "--name-only --diff-filter=U --stat", fetch: "--quiet -q",
  "for-each-ref": "--format --merged", log: "--first-parent --reverse --format -1", "ls-remote": "--exit-code --heads --symref",
  merge: "--abort --ff-only --quiet --no-edit", "merge-base": "--is-ancestor", push: "--quiet -q -u -f --force", "rev-list": "--count",
  "rev-parse": "--abbrev-ref --path-format --git-common-dir --verify --quiet", reset: "--hard -q", status: "--porcelain -z", "symbolic-ref": "--quiet --short",
  "update-ref": "-d", worktree: "--porcelain --detach --quiet -q -b -B --force",
};

export function gitRepository(root: string, files: Record<string, string>): Repository {
  return repositoryOver(newState(root, files));
}

export function repositoryOver(state: State): Repository {
  return { holds: (folder) => state.trees.has(realLocation(folder)), answer: (folder, commandArguments) => answer(state, folder, commandArguments), state };
}

function answer(state: State, folder: string, commandArguments: string[]): string {
  let settled = state;
  let rest = commandArguments;
  while (rest[0] === "-c") {
    settled = withSetting(settled, rest[1]);
    rest = rest.slice(2);
  }
  const command = COMMANDS[rest[0]];
  if (command === undefined || !hasKnownOptions(rest)) throw new Error(`the in-memory git does not know \`git ${rest.join(" ")}\``);
  return command(settled, folder, rest.slice(1));
}

/** Whether every option of `commandArguments` is one the command is known with; what follows `-m` is its message. The first of them is the `name` of the command. */
function hasKnownOptions([name, ...commandArguments]: string[]): boolean {
  const known = new Set(OPTIONS[name]?.split(" "));
  return commandArguments.every((argument, at) => !argument.startsWith("-") || commandArguments[at - 1] === "-m" || known.has(argument.split("=", 1)[0]) || known.has(argument));
}

/** `state` as one command with `-c <setting>` sees it: a copy that shares everything the command changes, with the identity `setting` gives. */
function withSetting(state: State, setting: string): State {
  const [name, value] = setting.split(/=(.*)/s, 2);
  return { ...state, identity: { ...state.identity, [name.replace("user.", "")]: value } };
}

/** `config --get remote.origin.url`. Takes `state`, `commandArguments`. */
function config(state: State, _folder: string, commandArguments: string[]): string {
  if (commandArguments[0] !== "--get" || commandArguments[1] !== "remote.origin.url") throw new Error(`the in-memory git does not know \`git config ${commandArguments.join(" ")}\``);
  return `${state.url}\n`;
}

/** `remote set-url origin <url>`, where an address that is not the one the repository had cannot be reached, and `remote add`. Takes `state`, `action`, `url`. */
function remote(state: State, _folder: string, [action, , url]: string[]): string {
  if (action === "set-url") Object.assign(state, { lost: url !== state.url });
  if (action !== "add" && action !== "set-url") throw new Error(`the in-memory git does not know \`git remote ${action}\``);
  Object.assign(state, { url });
  return "";
}

/** `switch`: unlike `checkout`, it does not detach at a name that is no branch unless told to. Takes `state`, `folder`, `commandArguments`. */
function switchBranch(state: State, folder: string, commandArguments: string[]): string {
  const [name] = flagless(commandArguments);
  if (!commandArguments.includes("--detach") && !commandArguments.includes("-c") && !state.branches.has(name)) throw failed(128, `fatal: a branch is expected, got '${name}'`);
  return checkout(state, folder, commandArguments);
}

/** `checkout`: `-b` or `-c` makes the branch first, and a name that is no branch detaches at it. Takes `state`, `folder`, `commandArguments`. */
function checkout(state: State, folder: string, commandArguments: string[]): string {
  const [name, start = "HEAD"] = flagless(commandArguments);
  if (commandArguments.includes("--detach")) return detach(state, folder, name);
  if (commandArguments.includes("-b") || commandArguments.includes("-c")) makeBranch(state, { name: name, sha: commitAt(state, folder, start), reset: false });
  if (!state.branches.has(name)) return detach(state, folder, name);
  assertNotElsewhere(state, folder, name);
  checkOut(state, folder, { branch: name });
  return "";
}

/** Git keeps a branch to one tree: refuses `name` in `folder` when another tree of `state` is on it. */
function assertNotElsewhere(state: State, folder: string, name: string): void {
  const here = realLocation(folder);
  if ([...state.trees].some(([path, head]) => path !== here && "branch" in head && head.branch === name)) throw failed(128, `fatal: '${name}' is already used by worktree`);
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

/** `update-ref <ref> <sha>`, and `update-ref -d <ref>`. Takes `state`, `folder`, `commandArguments`. */
function updateRef(state: State, folder: string, commandArguments: string[]): string {
  const [ref, sha] = flagless(commandArguments);
  if (commandArguments.includes("-d")) state.refs.delete(ref);
  else state.refs.set(ref, commitAt(state, folder, sha));
  return "";
}

function branch(state: State, folder: string, commandArguments: string[]): string {
  const [name, start = "HEAD"] = flagless(commandArguments);
  if (commandArguments.includes("--list")) return state.branches.has(name) ? `  ${name}\n` : "";
  if (commandArguments.includes("-D")) return deleteBranch(state, name);
  if (state.branches.has(name)) throw failed(128, `fatal: a branch named '${name}' already exists`);
  state.branches.set(name, commitAt(state, folder, start));
  return "";
}

function deleteBranch(state: State, name: string): string {
  const isHeld = state.trees.values().some((head) => "branch" in head && head.branch === name);
  if (isHeld || !state.branches.delete(name)) throw failed(1, `error: cannot delete branch '${name}'`);
  return "";
}

function worktree(state: State, folder: string, [action, ...commandArguments]: string[]): string {
  if (action === "list") return [...state.trees].map(([path, head]) => listed(state, path, head)).join("\n");
  if (action === "add") return addTree(state, folder, commandArguments);
  if (action === "remove") return removeTree(state, folder, commandArguments);
  if (action === "prune") return prune(state);
  throw new Error(`the in-memory git does not know \`git worktree ${action}\``);
}

function prune(state: State): string {
  for (const path of state.trees.keys()) if (!existsSync(path)) state.trees.delete(path);
  return "";
}

function listed(state: State, path: string, head: Head): string {
  const on = "sha" in head ? "detached" : `branch refs/heads/${head.branch}`;
  const prunable = existsSync(path) ? "" : "prunable gitdir file points to non-existent location\n";
  return `worktree ${path}\nHEAD ${"sha" in head ? head.sha : state.branches.get(head.branch)}\n${on}\n${prunable}`;
}

/** `worktree add [--quiet] [--detach] [-b|-B <name>] <path> [<start>]`: `commandArguments`, asked in `folder` of the repository `state`. */
function addTree(state: State, folder: string, commandArguments: string[]): string {
  const at = commandArguments.findIndex((argument) => argument === "-b" || argument === "-B");
  const made = at === -1 ? undefined : commandArguments[at + 1];
  const [path, start] = flagless(commandArguments.filter((_argument, index) => at === -1 || index !== at + 1));
  const tree = resolve(folder, path);
  assertEmpty(state, tree, path);
  const sha = () => commitAt(state, folder, start ?? "HEAD");
  if (commandArguments.includes("--detach")) return addDetached(state, tree, sha());
  if (made !== undefined) makeBranch(state, { name: made, sha: sha(), reset: commandArguments[at] === "-B" });
  const on = made ?? start;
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

function makeBranch(state: State, { name, sha, reset: again }: NewBranch): void {
  if (!again && state.branches.has(name)) throw failed(255, `fatal: a branch named '${name}' already exists`);
  state.branches.set(name, sha);
}

function assertFree(state: State, name: string): void {
  if (!state.branches.has(name)) throw failed(128, `fatal: invalid reference: ${name}`);
  if (state.trees.values().some((head) => "branch" in head && head.branch === name)) throw failed(128, `fatal: '${name}' is already used by worktree`);
}

function removeTree(state: State, folder: string, commandArguments: string[]): string {
  const [path] = flagless(commandArguments);
  const tree = realLocation(resolve(folder, path));
  if (!state.trees.has(tree)) throw failed(128, `fatal: '${path}' is not a working tree`);
  const dirty = existsSync(tree) && status(state, tree) !== "";
  if (dirty && !commandArguments.includes("--force")) throw failed(128, `fatal: '${path}' contains modified or untracked files, use --force to delete it`);
  rmSync(tree, { recursive: true, force: true });
  state.trees.delete(tree);
  return "";
}

/** `check-ignore --quiet <path>`: exit 1 when git does not ignore it. Takes `state`, `commandArguments`. */
function checkIgnore(state: State, _folder: string, commandArguments: string[]): string {
  const [path] = flagless(commandArguments);
  if (!excluded(state).includes(path)) throw failed(1, "");
  return "";
}

/** `ls-remote [--symref] [--exit-code] [--heads] origin [<ref>]`. Takes `state`, `commandArguments`. */
function lsRemote(state: State, _folder: string, commandArguments: string[]): string {
  if (state.lost) throw failed(128, `fatal: '${state.url}' does not appear to be a git repository`);
  const [, wanted] = flagless(commandArguments);
  if (commandArguments.includes("--symref")) return symrefOf(state);
  const name = wanted?.replace(/^refs\/heads\//, "");
  const found = [...state.origin].filter(([each]) => name === undefined || each === name);
  if (found.length === 0 && commandArguments.includes("--exit-code")) throw failed(2, "");
  return lines(found.map(([each, sha]) => `${sha}\trefs/heads/${each}`));
}

/** What `ls-remote --symref` says of `origin`'s HEAD: nothing while it names a branch that is not there. Takes `state`. */
function symrefOf(state: State): string {
  const sha = state.origin.get(state.defaultBranch);
  return sha === undefined ? "" : `ref: refs/heads/${state.defaultBranch}\tHEAD\n${sha}\tHEAD\n`;
}

function revParse(state: State, folder: string, commandArguments: string[]): string {
  if (commandArguments.includes("--git-common-dir")) return `${join(realLocation(state.root), ".git")}\n`;
  const [ref] = flagless(commandArguments);
  if (commandArguments.includes("--abbrev-ref")) return `${branchOf(state, folder) ?? "HEAD"}\n`;
  if (commandArguments.includes("--quiet") && lookUp(state, folder, ref) === undefined) throw failed(1, "");
  return `${commitAt(state, folder, ref)}\n`;
}

/** `symbolic-ref [--quiet] [--short] HEAD|refs/remotes/origin/HEAD`. Takes `state`, `folder`, `commandArguments`. */
function symbolicRef(state: State, folder: string, commandArguments: string[]): string {
  const [ref] = flagless(commandArguments);
  const isShort = commandArguments.includes("--short");
  if (ref === "refs/remotes/origin/HEAD") return `${isShort ? "origin/" : "refs/remotes/origin/"}${state.clonedDefault}\n`;
  const name = branchOf(state, folder);
  if (name === undefined) throw failed(128, "fatal: ref HEAD is not a symbolic ref");
  return `${isShort ? "" : "refs/heads/"}${name}\n`;
}

function revList(state: State, folder: string, commandArguments: string[]): string {
  return `${between(state, folder, flagless(commandArguments)[0]).length}\n`;
}

function mergeBase(state: State, folder: string, commandArguments: string[]): string {
  const [older, newer] = flagless(commandArguments);
  if (!history(state, commitAt(state, folder, newer)).has(commitAt(state, folder, older))) throw failed(1, "");
  return "";
}

/** `cat-file -e <ref>`: exit 128 when the repository has no such commit. Takes `state`, `folder`, `commandArguments`. */
function catFile(state: State, folder: string, commandArguments: string[]): string {
  commitAt(state, folder, flagless(commandArguments)[0]);
  return "";
}

/** `for-each-ref <ref>`, and `for-each-ref [--merged <ref>] --format=<f> refs/heads` with `%(refname)`, `%(refname:short)` and `%(objectname)`. Takes `state`, `folder`, `commandArguments`. */
function forEachRef(state: State, folder: string, commandArguments: string[]): string {
  const format = commandArguments.find((argument) => argument.startsWith("--format="))?.slice("--format=".length);
  if (format === undefined) return lines([...state.refs].filter(([ref]) => ref === commandArguments[0]).map(([ref, sha]) => `${sha} commit\t${ref}`));
  const merged = commandArguments.includes("--merged") ? history(state, commitAt(state, folder, commandArguments[commandArguments.indexOf("--merged") + 1])) : undefined;
  const names = state.branches.keys().toArray().toSorted(compareCodeUnits).filter((name) => merged === undefined || merged.has(present(state.branches.get(name), "the sha of the named branch")));
  return lines(names.map((name) => format.replace("%(refname:short)", () => name).replace("%(refname)", () => `refs/heads/${name}`).replace("%(objectname)", () => present(state.branches.get(name), "the sha of the named branch"))));
}

