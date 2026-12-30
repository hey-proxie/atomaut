/**
 * Test support: the git calls a laid test host makes (`layFixtureProject` and `cloneProjectTree`), answered from checkouts held as plain data.
 * `tree-git.e2e.test.ts` runs one list of cases against this and git.
 */
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

import { present } from "../../lib/present.ts";
import type { Git } from "../test-host/test-host-project-tree.types.ts";
import type { Checkout } from "./tree-git-memory.test.support.types.ts";

/**
 * The stand-in over `checkouts`, each by its folder, which must exist. A folder with a `.git` inside one is no work tree, as git says.
 * @param checkouts the checkouts it knows, by folder
 */
export function memoryTreeGit(checkouts: Readonly<Record<string, Checkout>> = {}): Git {
  const known = new Map(Object.entries(checkouts).map(([folder, checkout]) => [realpathSync(folder), checkout]));
  return (cwd, commandArguments) => answer(known, cwd, commandArguments);
}

function answer(known: Map<string, Checkout>, cwd: string, commandArguments: readonly string[]): string {
  const command = commandArguments.find((argument, index) => !argument.startsWith("-") && commandArguments[index - 1] !== "-c");
  if (command === "rev-parse") return topAndHead(known, cwd);
  if (command === "ls-files") return stage(at(known, cwd));
  if (command === "clone") return clone(known, present(commandArguments.at(-2), "the source of the git clone"), present(commandArguments.at(-1), "the target folder of the git clone"));
  if (["init", "config", "add", "commit", "checkout", "remote"].includes(command as string)) return "";
  throw new Error(`the stand-in git does not answer ${commandArguments.join(" ")}`);
}

function at(known: Map<string, Checkout>, folder: string): Checkout {
  const found = known.get(realpathSync(folder));
  if (found === undefined) throw new Error(`fatal: not a git repository: ${folder}`);
  return found;
}

function topAndHead(known: Map<string, Checkout>, cwd: string): string {
  const real = realpathSync(cwd);
  const top = known.keys().find((folder) => real === folder || real.startsWith(`${folder}${sep}`));
  if (top === undefined || real.split(sep).includes(".git")) throw new Error("fatal: this operation must be run in a work tree");
  const { head } = at(known, top);
  if (head === null) throw new Error("fatal: ambiguous argument 'HEAD': unknown revision");
  return `${top}\n${head}\n`;
}

function clone(known: Map<string, Checkout>, named: string, into: string): string {
  const source = at(known, named);
  mkdirSync(into, { recursive: true });
  const files = Object.entries(source.files ?? {});
  const links = Object.entries(source.links ?? {});
  for (const [path, text] of files) writeFileSync(placed(into, path), text);
  for (const [path, target] of links) symlinkSync(target, placed(into, path));
  known.set(realpathSync(into), source);
  return "";
}

/** `path` under `root`, its folder made. */
function placed(root: string, path: string): string {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  return join(root, path);
}

/** The `ls-files --stage -z` line of a path at `mode`, with no object name. */
const stageEntry = (mode: string) => (path: string) => `${mode} ${"0".repeat(40)} 0\t${path}\0`;

/** What `ls-files --stage -z` prints for a checkout's `files` and `links`: a mode, an object, a stage and the path. */
function stage({ files = {}, links = {} }: Checkout): string {
  return [...Object.keys(files).map(stageEntry("100644")), ...Object.keys(links).map(stageEntry("120000"))].join("");
}
