/**
 * Test support: the five git calls the eval makes (`cloneAt` and `workerDiff`), answered from files held as plain data. `git-memory.e2e.test.ts` runs one list of cases against this and git.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { FetchRequest, Files, FileTexts, State } from "./git-memory.types.ts";
import type { Git } from "./sandbox.types.ts";

/**
 * The stand-in over `commits`, by sha. A sha it does not hold fails the fetch, as git fails for a commit the source has not got.
 * @param commits the commits the source holds
 */
export function memoryGit(commits: Readonly<Record<string, Files>>): Git {
  const state: State = { commits, origins: new Map(), staged: new Map() };
  return (commandArguments, cwd) => answer(state, commandArguments, cwd);
}

function answer({ commits, origins, staged }: State, commandArguments: readonly string[], cwd: string): string {
  const [command] = commandArguments;
  if (command === "init") return "";
  if (command === "add") return stage(staged, cwd);
  const last = commandArguments.at(-1) ?? "";
  if (command === "fetch") return fetch({ origins, commits, cwd, refspec: last });
  if (command === "clone") return checkout(origins.get(commandArguments.at(-2) ?? "") as Files, last);
  if (command === "diff") return diffCached(commits[last], staged.get(cwd));
  throw new Error(`the stand-in git does not answer ${commandArguments.join(" ")}`);
}

function stage(staged: Map<string, Files>, directory: string): string {
  staged.set(directory, filesUnder(directory));
  return "";
}

/**
 * A tree nothing was staged in has nothing to diff.
 * @param base the base commit's files
 * @param index what the tree has staged
 */
const diffCached = (base: Files, index: Files | undefined): string => (index === undefined ? "" : diffText(base, index));

function fetch({ origins, commits, cwd, refspec }: FetchRequest): string {
  const sha = refspec.slice(1, refspec.indexOf(":"));
  if (!Object.hasOwn(commits, sha)) throw new Error(`fatal: couldn't find remote ref ${sha}`);
  origins.set(cwd, commits[sha]);
  return "";
}

function checkout(files: Files, directory: string): string {
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  return "";
}

/**
 * The files at the top of a tree: the eval's stand-in worlds have no folders of their own.
 * @param directory the tree
 */
function filesUnder(directory: string): Files {
  const files = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(files.map(({ name }) => [name, readFileSync(join(directory, name), "utf8")]));
}

/**
 * A unified diff of two sets of files, as far as the eval reads one: a header per changed file, then the lines only one side has.
 * @param before the files of the base commit
 * @param after the files of the worker's tree
 */
export function diffText(before: Files, after: Files): string {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted(compareCodeUnits);
  return names.filter((name) => before[name] !== after[name]).map((name) => fileDiff(name, { before: before[name] ?? "", after: after[name] ?? "" })).join("");
}

function fileDiff(name: string, { before, after }: FileTexts): string {
  const [old, now] = [before, after].map((text) => text.split("\n").filter((line) => line !== ""));
  const changed = [...old.filter((line) => !now.includes(line)).map((line) => `-${line}`), ...now.filter((line) => !old.includes(line)).map((line) => `+${line}`)];
  return `diff --git a/${name} b/${name}\n@@ -1 +1 @@\n${changed.join("\n")}\n`;
}
