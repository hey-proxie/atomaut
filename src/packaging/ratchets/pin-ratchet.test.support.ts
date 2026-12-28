/**
 * The population the pin ratchet's tests judge, and its files. `pin-ratchet.test.ts` holds it in a repository in memory and `pin-ratchet.e2e.test.ts` in a real one.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Declaration } from "../../lib/test-runs/pin-ratchet.ts";

export const QUEUE = { GITHUB_EVENT_NAME: "merge_group" };
export const SEED = ["b", "m", "y"];

export const scan = (root: string): string[] => readdirSync(join(root, "pop")).toSorted(compareCodeUnits);

/**
 * The OLD form, kept so a pair of changes can be shown red under it: the population must EQUAL the shared total.
 * @param directory the repository whose population and `count.txt` are compared
 */
export const LEGACY_EXACT = (directory: string): string[] =>
  scan(directory).length === Number(readFileSync(join(directory, "count.txt"), "utf8")) ? [] : [`${scan(directory).length} entries, ${readFileSync(join(directory, "count.txt"), "utf8").trim()} recorded`];

const declare = (directory: string, lines: string[]): void => write(directory, "declared.txt", `${[...lines].toSorted(compareCodeUnits).join("\n")}\n`);

export function write(directory: string, path: string, text: string): void {
  mkdirSync(join(directory, path, ".."), { recursive: true });
  writeFileSync(join(directory, path), text);
}

/** Write into `directory` the files of `main`: `SEED`, each declared with a reason, and a total of 3. */
export function writeSeed(directory: string): void {
  for (const name of SEED) write(directory, `pop/${name}`, "");
  declare(directory, SEED.map((name) => `${name}: reason for ${name}`));
  write(directory, "count.txt", "3\n");
}

/**
 * The files of a change adding ONE entry, declared unless `reason` is null, and bumping the shared total as its author honestly would.
 * @param directory the working tree
 * @param name the entry to add to the population
 * @param reason the declared reason for the entry, or null to leave it undeclared; by default a reason that names the entry
 */
export function writeEntry(directory: string, name: string, reason: string | null = `reason for ${name}`): void {
  write(directory, `pop/${name}`, "");
  declare(directory, [...declarationsIn(directory).map((d) => `${d.name}: ${d.reason}`), ...(reason === null ? [] : [`${name}: ${reason}`])]);
  write(directory, "count.txt", `${scan(directory).length}\n`);
}

export function declarationsIn(directory: string): Declaration[] {
  return readFileSync(join(directory, "declared.txt"), "utf8").split("\n").filter(Boolean).map((line) => {
    const [name, ...reason] = line.split(": ");
    return { name, reason: reason.join(": ") };
  });
}
