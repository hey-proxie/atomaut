/**
 * The population the pin ratchet's tests judge, and its files. `pin-ratchet.test.ts` holds it in a repository in memory and `pin-ratchet.e2e.test.ts` in a real one.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Declaration } from "../lib/pin-ratchet.ts";

export const QUEUE = { GITHUB_EVENT_NAME: "merge_group" };
export const SEED = ["b", "m", "y"];

export const scan = (root: string): string[] => readdirSync(join(root, "pop")).sort();

/**
 * The OLD form, kept so a pair of changes can be shown red under it: the population must EQUAL the shared total.
 * @param dir the repository whose population and `count.txt` are compared
 */
export const LEGACY_EXACT = (dir: string): string[] =>
  scan(dir).length === Number(readFileSync(join(dir, "count.txt"), "utf8")) ? [] : [`${scan(dir).length} entries, ${readFileSync(join(dir, "count.txt"), "utf8").trim()} recorded`];

const declare = (dir: string, lines: string[]): void => write(dir, "declared.txt", `${[...lines].sort().join("\n")}\n`);

export function write(dir: string, path: string, text: string): void {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** Write into `dir` the files of `main`: `SEED`, each declared with a reason, and a total of 3. */
export function writeSeed(dir: string): void {
  for (const name of SEED) write(dir, `pop/${name}`, "");
  declare(dir, SEED.map((name) => `${name}: reason for ${name}`));
  write(dir, "count.txt", "3\n");
}

/**
 * The files of a change adding ONE entry, declared unless `reason` is null, and bumping the shared total as its author honestly would.
 * @param dir the working tree
 * @param name the entry to add to the population
 * @param reason the declared reason for the entry, or null to leave it undeclared; by default a reason that names the entry
 */
export function writeEntry(dir: string, name: string, reason: string | null = `reason for ${name}`): void {
  write(dir, `pop/${name}`, "");
  declare(dir, [...declarationsIn(dir).map((d) => `${d.name}: ${d.reason}`), ...(reason === null ? [] : [`${name}: ${reason}`])]);
  write(dir, "count.txt", `${scan(dir).length}\n`);
}

export function declarationsIn(dir: string): Declaration[] {
  return readFileSync(join(dir, "declared.txt"), "utf8").split("\n").filter(Boolean).map((line) => {
    const [name, ...reason] = line.split(": ");
    return { name, reason: reason.join(": ") };
  });
}
