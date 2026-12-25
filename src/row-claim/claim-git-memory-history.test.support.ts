/**
 * The in-memory git's commands that make, move and compare commits: commit, merge, fetch, push, reset, log and diff.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { realLocation } from "../lib/real-location.ts";
import {
  checkOut, commitAt, failed, filesAt, flagless, headOf, headSha, history, lines, moveHead, newCommit, writeFiles, type Commit, type Identity, type Merging, type State,
} from "./claim-git-memory-state.test.support.ts";
import { indexOf, stage } from "./claim-git-memory-index.test.support.ts";

/** A command of the in-memory git: `args` asked in `folder`. */
export type Command = (state: State, folder: string, args: string[]) => string;

/** `commit [-q] [--allow-empty] [--no-edit] [-m <message>]`: what is staged, which also ends a merge whose files are all resolved. Takes `state`, `folder`, `args`. */
export const commit: Command = (state, folder, args) => {
  const tree = realLocation(folder);
  const merging = state.merging.get(tree);
  const files = indexOf(state, folder);
  assertCommittable(state, { folder, files, empty: args.includes("--allow-empty") });
  const parents = [headSha(state, folder), ...(merging === undefined ? [] : [merging.other])];
  moveHead(state, folder, newCommit(state, { parents, message: messageOf(args, merging), files, by: identityOf(state) }));
  state.staged.delete(tree);
  state.merging.delete(tree);
  return "";
};

/** The message of a commit: the stopped merge's own, or what follows `-m` in `args`. Takes `merging`. */
function messageOf(args: string[], merging: Merging | undefined): string {
  return merging?.message ?? args[args.indexOf("-m") + 1]!;
}

/** Git refuses a commit with a file left unmerged, or with nothing staged and no merge to end. Takes `state`, `folder`, `files`, `empty`. */
function assertCommittable(state: State, { folder, files, empty }: { folder: string; files: Record<string, string>; empty: boolean }): void {
  const merging = state.merging.get(realLocation(folder));
  if (merging !== undefined && merging.unmerged.size > 0) throw failed(128, "error: Committing is not possible because you have unmerged files.");
  const had = filesAt(state, headSha(state, folder));
  const same = Object.keys({ ...had, ...files }).every((path) => had[path] === files[path]);
  if (merging === undefined && !empty && same) throw failed(1, "nothing to commit");
}

/** Who the commit is by, or git's refusal when neither `-c` nor the machine says. Takes `state`. */
function identityOf(state: State): Identity {
  const { name, email } = state.identity ?? {};
  if (name === undefined || email === undefined) throw failed(128, "fatal: unable to auto-detect email address");
  return { name, email };
}

/** `merge [--no-edit] [--quiet] [--ff-only] <ref>`, and `merge --abort`. Takes `state`, `folder`, `args`. */
export const merge: Command = (state, folder, args) => {
  if (args.includes("--abort")) return abort(state, folder);
  const [ref] = flagless(args);
  const [ours, theirs] = [headSha(state, folder), commitAt(state, folder, ref!)];
  if (history(state, ours).has(theirs)) return "Already up to date.\n";
  if (history(state, theirs).has(ours)) return fastForward(state, folder, theirs);
  if (args.includes("--ff-only")) throw failed(128, "fatal: Not possible to fast-forward, aborting.");
  return threeWay(state, folder, { theirs, by: identityOf(state), message: mergeMessage(state, ref!) });
};

/** What git calls the merge of `ref` when no `-m` does. Takes `state`. */
function mergeMessage(state: State, ref: string): string {
  if (ref.startsWith("origin/")) return `Merge remote-tracking branch '${ref}'`;
  return state.branches.has(ref) ? `Merge branch '${ref}'` : `Merge commit '${ref}'`;
}

function abort(state: State, folder: string): string {
  if (!state.merging.delete(realLocation(folder))) throw failed(128, "fatal: There is no merge to abort (MERGE_HEAD missing).");
  state.staged.delete(realLocation(folder));
  checkOut(state, folder, headOf(state, folder));
  return "";
}

function fastForward(state: State, folder: string, sha: string): string {
  const before = filesAt(state, headSha(state, folder));
  moveHead(state, folder, sha);
  for (const path of Object.keys(before)) rmSync(join(folder, path), { force: true });
  writeFiles(folder, filesAt(state, sha));
  return "";
}

/** A merge of two lines that each moved, file by file: a file both changed differently is a conflict, and the merge stops there. Takes `state`, `folder`, `theirs`, `by`, `message`. */
function threeWay(state: State, folder: string, { theirs, by, message }: { theirs: string; by: Identity; message: string }): string {
  const ours = headSha(state, folder);
  const base = [...history(state, theirs)].find((sha) => history(state, ours).has(sha))!;
  const { files, unmerged } = mergedFiles(filesAt(state, base), filesAt(state, ours), filesAt(state, theirs));
  for (const path of Object.keys(filesAt(state, ours))) rmSync(join(folder, path), { force: true });
  writeFiles(folder, files);
  if (unmerged.length > 0) stop(state, folder, { files, merging: { other: theirs, message, unmerged: new Set(unmerged) } });
  moveHead(state, folder, newCommit(state, { parents: [ours, theirs], files, message, by }));
  return "";
}

/** A merge of `folder` stops on its conflict: what merged cleanly is staged. Takes `state`, `files`, `merging`. */
function stop(state: State, folder: string, { files, merging }: { files: Record<string, string>; merging: Merging }): never {
  const had = filesAt(state, headSha(state, folder));
  const clean = Object.keys({ ...had, ...files }).filter((path) => !merging.unmerged.has(path) && had[path] !== files[path]);
  for (const path of clean) stage(state, folder, { path, text: files[path] });
  state.merging.set(realLocation(folder), merging);
  throw failed(1, `CONFLICT (content): Merge conflict in ${[...merging.unmerged].join(", ")}`);
}

type Files = Record<string, string>;

function mergedFiles(base: Files, ours: Files, theirs: Files): { files: Files; unmerged: string[] } {
  const paths = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])];
  const sidesOf = (path: string): Sides => ({ was: base[path], mine: ours[path], other: theirs[path] });
  const files: Files = Object.assign({}, ...paths.map((path) => keptFile(path, sidesOf(path))));
  return { files, unmerged: paths.filter((path) => conflicting(sidesOf(path))) };
}

/** A file at the merge's base and on each of its two sides. */
type Sides = { was?: string; mine?: string; other?: string };

/** Whether both of the `sides` moved, each its own way. Takes `was`, `mine`, `other`. */
const conflicting = ({ was, mine, other }: Sides): boolean => mine !== other && mine !== was && other !== was;

/** What a merge leaves at `path`: the side that moved, both marked when both did, and nothing where it is deleted. Takes `sides`. */
function keptFile(path: string, sides: Sides): Files {
  const { was, mine, other } = sides;
  const kept = conflicting(sides) ? `<<<<<<<\n${mine}=======\n${other}>>>>>>>\n` : mine === was ? other : mine;
  return kept === undefined ? {} : { [path]: kept };
}

/** `fetch [--quiet] origin [<branch>]`. Takes `state`, `folder`, `args`. */
export const fetch: Command = (state, folder, args) => {
  reachable(state);
  const [, branch] = flagless(args);
  if (branch === undefined) for (const [name, sha] of state.origin) state.tracking.set(name, sha);
  else fetchOne(state, folder, branch);
  return "";
};

function reachable(state: State): void {
  if (state.lost) throw failed(128, `fatal: '${state.url}' does not appear to be a git repository`);
}

function fetchOne(state: State, folder: string, branch: string): void {
  const sha = state.origin.get(branch);
  if (sha === undefined) throw failed(128, `fatal: couldn't find remote ref ${branch}`);
  state.tracking.set(branch, sha);
  state.fetched.set(realLocation(folder), sha);
}

/** `push [--quiet] [--force] origin <from>[:<to>]`: refused when `origin`'s branch holds commits the pushed one lacks. Takes `state`, `folder`, `args`. */
export const push: Command = (state, folder, args) => {
  reachable(state);
  const [, refspec] = flagless(args);
  const [from, to = from] = refspec!.split(":");
  const name = to!.replace(/^refs\/heads\//, "");
  const sha = commitAt(state, folder, from!);
  const forced = args.includes("-f") || args.includes("--force");
  assertAccepted(state, { name, lost: !forced && leavesBehind(state, name, sha) });
  state.origin.set(name, sha);
  state.tracking.set(name, sha);
  return "";
};

/** `origin` takes the push to `name` unless it refuses every one, or the push would leave commits of it behind (`lost`). Takes `state`. */
function assertAccepted(state: State, { name, lost }: { name: string; lost: boolean }): void {
  if (state.refusal !== null) throw failed(1, `remote: ${state.refusal}`);
  if (lost) throw failed(1, ` ! [rejected] ${name} -> ${name} (non-fast-forward)`);
}

/** Whether the branch `name` of `origin` holds commits that `sha` does not, as `state` has it. */
function leavesBehind(state: State, name: string, sha: string): boolean {
  const held = state.origin.get(name);
  return held !== undefined && !history(state, sha).has(held);
}

/** `reset [-q] --hard <ref>`. Takes `state`, `folder`, `args`. */
export const reset: Command = (state, folder, args) => {
  if (!args.includes("--hard")) throw new Error(`the in-memory git does not know \`git reset ${args.join(" ")}\``);
  const [ref] = flagless(args);
  state.merging.delete(realLocation(folder));
  state.staged.delete(realLocation(folder));
  return fastForward(state, folder, commitAt(state, folder, ref ?? "HEAD"));
};

const FIELDS: Record<string, (commit: Commit) => string> = {
  "%s": (made) => made.message, "%ct": (made) => String(made.time), "%cn": (made) => made.by.name!, "%ce": (made) => made.by.email!, "%n": () => "\n",
};

/** `log -1 --format=<f> [<ref>]`, and `log [--first-parent] [--reverse] --format=<f> <a>..<b>`. Takes `state`, `folder`, `args`. */
export const log: Command = (state, folder, args) => {
  const format = args.find((arg) => arg.startsWith("--format="))!.slice("--format=".length);
  const [range = "HEAD"] = flagless(args);
  const shas = args.includes("-1") ? [commitAt(state, folder, range)] : between(state, folder, range);
  const ordered = args.includes("--reverse") ? [...shas].reverse() : shas;
  return lines(ordered.map((sha) => format.replace(/%(?:ct|cn|ce|s|n)/g, (field) => FIELDS[field]!(state.commits.get(sha)!))));
};

/** The commits of `<a>..<b>`, newest first. Takes `state`, `folder`, `range`. */
export function between(state: State, folder: string, range: string): string[] {
  const [from, to] = range.split("..");
  const had = history(state, commitAt(state, folder, from!));
  return [...history(state, commitAt(state, folder, to!))].filter((sha) => !had.has(sha));
}

/** `diff --name-only --diff-filter=U`, and `diff --stat <a>..<b>`. Takes `state`, `folder`, `args`. */
export const diff: Command = (state, folder, args) => {
  if (args.includes("--diff-filter=U")) return lines([...(state.merging.get(realLocation(folder))?.unmerged ?? [])]);
  if (!args.includes("--stat")) throw new Error(`the in-memory git does not know \`git diff ${args.join(" ")}\``);
  const [from, to] = flagless(args)[0]!.split("..").map((ref) => filesAt(state, commitAt(state, folder, ref)));
  const changed = [...new Set([...Object.keys(from!), ...Object.keys(to!)])].filter((path) => from![path] !== to![path]);
  return lines(changed.map((path) => ` ${path} | 1 +`));
};
