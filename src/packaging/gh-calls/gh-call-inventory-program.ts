/**
 * Prints every GitHub call the tool's source makes, so a tracker port is cut against a list that cannot go stale.
 * Run it with `node --import tsx src/packaging/gh-calls/gh-call-inventory.ts`.
 * The detector that files a row when a new direct call appears outside the adapter is not here, since "outside the adapter" needs the adapter (D1b).
 * The files read are `scanned-files.ts`'s, what one holds is `file-calls.ts`'s, and the causes are `named-causes.ts`'s; this file adds them up and writes the result.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_REPO_ENV } from "../../lib/test-runs/pin-ratchet.ts";
import { readFile, shellEntry } from "./file-calls.ts";
import type { FileEntry, Inventory, InventoryTotals } from "./gh-call-inventory.types.ts";
import { causesOf } from "./named-causes.ts";
import { shellFiles, sourceFiles } from "./scanned-files.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The tree this file sits in: a checkout, or the gate's laid-out copy of one. */
export const REPO_ROOT = join(HERE, "..", "..", "..");
export const INVENTORY_PATH = "docs/gh-call-inventory.json";

/**
 * The tree the inventory describes: the checkout `env[TOOL_REPO_ENV]` names where the gate set it, else the tree this file sits in.
 * A walk of the gate's laid-out copy would count helpers that are not this repository's, so the scan reads the checkout the copy came from.
 *
 * @param environment the environment the gate sets, `process.env` by default
 */
export function judgedRoot(environment: NodeJS.ProcessEnv = process.env): string {
  return environment[TOOL_REPO_ENV] || REPO_ROOT;
}

/**
 * A file makes `gh` calls when a spawn site names `gh`, or when it holds a shape: a runner injected from another file does the spawning there.
 * A search for the literal command alone would leave out calls the port must cover.
 *
 * @param entry what the scan found in the file
 */
const isGhCallingEntry = (entry: FileEntry): boolean => entry.spawns > 0 || Object.keys(entry.calls).length > 0;

/**
 * Writes the (ignored, uncommitted) file from the tree this file sits in: a developer's action, in a checkout, so `ATOMAUT_TOOL_REPO` is not read.
 * It is not committed: a committed copy is rewritten by every pull request that adds or changes a `gh` call, so concurrent pull requests conflict on it, and an uncommitted scan cannot be stale.
 */
export function main(): void {
  const inventory = buildInventory(REPO_ROOT);
  writeFileSync(join(REPO_ROOT, INVENTORY_PATH), render(inventory));
  console.log(`${INVENTORY_PATH}: ${inventory.summary.files} files, ${inventory.summary.spawns} spawn sites, ${inventory.summary.calls} shapes counted`);
}

/**
 * The file's text for an inventory: two-space JSON and a final newline, so two runs over one tree are byte-identical and a diff of two trees reads.
 *
 * @param inventory the inventory to write
 */
export function render(inventory: Inventory): string {
  return `${JSON.stringify(inventory, null, 2)}\n`;
}

/**
 * The inventory of the tree at `root`, built in memory. Pure in `root`: it reads files and writes none.
 *
 * @param root the tree to describe, the checkout by default
 */
export function buildInventory(root: string = REPO_ROOT): Inventory {
  const files = ghCallingFiles(root);
  const { spawns, calls, shapes } = totalsOf(files);
  return {
    generatedBy: "src/packaging/gh-calls/gh-call-inventory.ts",
    summary: { files: Object.keys(files).length, spawns, calls, shapes },
    files,
    causes: causesOf(root, files),
  };
}

function ghCallingFiles(root: string): Record<string, FileEntry> {
  const files: Record<string, FileEntry> = {};
  for (const file of sourceFiles(root)) {
    const entry = readFile(root, file);
    if (isGhCallingEntry(entry)) files[file] = entry;
  }
  for (const file of shellFiles(root)) {
    const entry = shellEntry(root, file);
    if (isGhCallingEntry(entry)) files[file] = entry;
  }
  return files;
}

function totalsOf(files: Record<string, FileEntry>): InventoryTotals {
  const shapes: Record<string, number> = {};
  let spawns = 0, calls = 0;
  for (const entry of Object.values(files)) {
    spawns += entry.spawns;
    for (const [shape, count] of Object.entries(entry.calls)) {
      shapes[shape] = (shapes[shape] ?? 0) + count;
      calls += count;
    }
  }
  return { spawns, calls, shapes: byCountThenName(shapes) };
}

function byCountThenName(shapes: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(shapes).toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b)));
}
