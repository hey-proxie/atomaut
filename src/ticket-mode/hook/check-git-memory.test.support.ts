/**
 * The gate's git in memory, held to the real one by `check-git.e2e.test.ts`. A repository is a real folder whose "commits" are remembered here: its tree is a hash of the files it held when it was committed.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CheckGit } from "./check-gate.types.ts";

export function memoryCheckGit() {
  const trees = new Map<string, string>();
  const rootOf = (directory: string): string => {
    for (let at = existsSync(directory) ? directory : "/"; at !== dirname(at); at = dirname(at)) if (trees.has(at)) return at;
    throw new Error("git rev-parse --show-toplevel failed: fatal: not a git repository (or any of the parent directories): .git");
  };
  const git: CheckGit = { rootOf, headTreeOf: (root) => trees.get(rootOf(root)) as string };
  return { git, commit: (root: string) => void trees.set(root, treeOf(root)) };
}

/** A hash of the files under `root`, `node_modules` left out as the fixtures' `.gitignore` leaves it out. */
function treeOf(root: string): string {
  const hash = createHash("sha1");
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  const paths = files.map((entry) => join(entry.parentPath, entry.name)).filter((file) => !file.includes("node_modules")).toSorted(compareCodeUnits);
  for (const path of paths) {
    hash.update(`${path}\0${readFileSync(path, "utf8")}\0`);
  }
  return hash.digest("hex");
}
