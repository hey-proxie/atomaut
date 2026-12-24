/**
 * Test support: the five git calls the eval makes (`cloneAt` and `workerDiff`), answered from files held as plain data. `git-memory.e2e.test.ts` runs one list of cases against this and git.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Git } from "./sandbox.ts";

/** A commit's files, name to text. */
export type Files = Readonly<Record<string, string>>;

/**
 * The stand-in over `commits`, by sha. A sha it does not hold fails the fetch, as git fails for a commit the source has not got.
 * @param commits the commits the source holds
 */
export function memoryGit(commits: Readonly<Record<string, Files>>): Git {
  const state: State = { commits, origins: new Map(), staged: new Map() };
  return (args, cwd) => answer(state, args, cwd);
}

/** The source's commits, the bare origins fetched into, and what each tree has staged. */
type State = { commits: Readonly<Record<string, Files>>; origins: Map<string, Files>; staged: Map<string, Files> };

function answer({ commits, origins, staged }: State, args: readonly string[], cwd: string): string {
  const [command] = args;
  const last = args[args.length - 1];
  if (command === "init") return "";
  if (command === "add") return stage(staged, cwd);
  if (command === "fetch") return fetch({ origins, commits, cwd, refspec: last });
  if (command === "clone") return checkout(origins.get(args[args.length - 2]) as Files, last);
  if (command === "diff") return diffCached(commits[last], staged.get(cwd));
  throw new Error(`the stand-in git does not answer ${args.join(" ")}`);
}

function stage(staged: Map<string, Files>, dir: string): string {
  staged.set(dir, filesUnder(dir));
  return "";
}

/**
 * A tree nothing was staged in has nothing to diff.
 * @param base the base commit's files
 * @param index what the tree has staged
 */
const diffCached = (base: Files, index: Files | undefined): string => (index === undefined ? "" : diffText(base, index));

function fetch({ origins, commits, cwd, refspec }: { origins: Map<string, Files>; commits: Readonly<Record<string, Files>>; cwd: string; refspec: string }): string {
  const sha = refspec.slice(1, refspec.indexOf(":"));
  if (!Object.hasOwn(commits, sha)) throw new Error(`fatal: couldn't find remote ref ${sha}`);
  origins.set(cwd, commits[sha]);
  return "";
}

function checkout(files: Files, dir: string): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return "";
}

/**
 * The files at the top of a tree: the eval's stand-in worlds have no folders of their own.
 * @param dir the tree
 */
function filesUnder(dir: string): Files {
  const files = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(files.map(({ name }) => [name, readFileSync(join(dir, name), "utf8")]));
}

/**
 * A unified diff of two sets of files, as far as the eval reads one: a header per changed file, then the lines only one side has.
 * @param before the files of the base commit
 * @param after the files of the worker's tree
 */
export function diffText(before: Files, after: Files): string {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.filter((name) => before[name] !== after[name]).map((name) => fileDiff(name, { before: before[name] ?? "", after: after[name] ?? "" })).join("");
}

function fileDiff(name: string, { before, after }: { before: string; after: string }): string {
  const [old, now] = [before, after].map((text) => text.split("\n").filter((line) => line !== ""));
  const changed = [...old.filter((line) => !now.includes(line)).map((line) => `-${line}`), ...now.filter((line) => !old.includes(line)).map((line) => `+${line}`)];
  return `diff --git a/${name} b/${name}\n@@ -1 +1 @@\n${changed.join("\n")}\n`;
}
