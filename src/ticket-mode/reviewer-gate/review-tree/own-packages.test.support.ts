/**
 * What `own-packages.test.ts` and `own-packages.e2e.test.ts` both lay on disk and read back.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { linkReviewTreeAsync } from "../reviewer-start-async/tree-dependencies.ts";
import type { World } from "./own-packages.types.ts";
import type { TreeInstallAsync } from "./review-install.types.ts";

export const SESSION = "reviewer-7";
export const STORE = "node_modules/.cache/pnpm-store";

export const giveDependencies = (at: World, install: TreeInstallAsync) => linkReviewTreeAsync({ path: at.tree, repoRoot: at.clone, install });

/** An empty clone and review tree beside each other. */
export function emptyWorld(): World {
  const directory = temporaryDirectory("own-packages-");
  const at = { dir: directory, clone: join(directory, "clone"), tree: join(directory, "reviews", SESSION) };
  for (const made of [at.clone, at.tree]) mkdirSync(made, { recursive: true });
  return at;
}

export function write(file: string, text = ""): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * The content, link target and inode of every entry under `dir`.
 * @param directory the directory whose entries are described
 */
export const stateOf = (directory: string): string[] => entriesOf(directory).map((path) => {
  const stat = lstatSync(path);
  const content = stat.isSymbolicLink() ? readlinkSync(path) : (stat.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "directory");
  return `${path} ${stat.ino} ${content}`;
});

/**
 * Every entry under `dir`, no link followed.
 * @param directory the directory to list
 */
export function entriesOf(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? [path, ...entriesOf(path)] : [path];
  });
}

/**
 * An install that must not run: the test fails if one is asked for.
 * @param options the install that was asked for
 */
export const refuseInstall: TreeInstallAsync = async (options) => { throw new Error(`no install was expected: ${options.args.join(" ")}`); };
