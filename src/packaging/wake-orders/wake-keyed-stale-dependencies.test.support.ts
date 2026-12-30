/**
 * Test support: the keyed clone that has gone stale, which the two `wake-keyed-stale-dependencies` test files link from. `ATOMAUT_HOST` is set before the tool is imported.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

export const scratchDirectory = (prefix: string): string => temporaryDirectory(prefix, SCRATCH);

const SCRATCH = temporaryDirectoryForFile("wake-keyed-stale-deps-");
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/keyed-repo-review/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
export const { linkKeyedDependencies } = await import("../../prompt-session/reviewer-repoint/tree-dependencies.ts");

export const DECLARED = { eslint: "9.0.0", tsx: "4.0.0" };

/**
 * A tree declaring `eslint` and `tsx`, and a clone whose `node_modules` holds `tsx` only (with a file in it, so a clobbered clone is visible) and no manifest.
 * @param options what the tree and the clone hold
 * @param options.lockfile whether the tree has a pnpm lockfile, which makes its install frozen
 * @param options.cloneManifest whether the clone has a package.json of its own
 */
export function stale({ lockfile = false, cloneManifest = false } = {}) {
  const root = temporaryDirectory("case-", SCRATCH);
  const tree = join(root, "tree");
  const clone = join(root, "clone");
  mkdirSync(tree, { recursive: true });
  mkdirSync(join(clone, "node_modules", "tsx"), { recursive: true });
  writeFileSync(join(clone, "node_modules", "tsx", "kept"), "the clone's own file");
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "x", private: true, devDependencies: DECLARED }));
  if (lockfile) writeFileSync(join(tree, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  if (cloneManifest) writeFileSync(join(clone, "package.json"), "{}");
  return { root, tree, clone };
}

/**
 * What `pnpm install` leaves: every package the cwd's manifest declares at `node_modules/<name>`, in pnpm's real shape (a store entry and a link to it).
 * @param cwd the directory whose package.json is installed into
 */
export function installDeclared(cwd: string) {
  const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const names = Object.keys({ ...manifest.devDependencies, ...manifest.dependencies });
  for (const name of names) installPackage(cwd, name);
}

function installPackage(cwd: string, name: string): void {
  mkdirSync(join(cwd, "node_modules", ".pnpm", `${name}@1`, "node_modules", name), { recursive: true });
  writeFileSync(join(cwd, "node_modules", ".pnpm", `${name}@1`, "node_modules", name, "index.js"), "");
  rmSync(join(cwd, "node_modules", name), { recursive: true, force: true });
  symlinkSync(`.pnpm/${name}@1/node_modules/${name}`, join(cwd, "node_modules", name));
}

/**
 * The commands a refusal prints: its backticked spans that begin a shell line (`cd ...`, `rm ...`), in order.
 * @param reason the refusal text the install step produced
 */
export const printedCommands = (reason: string) => reason.matchAll(/`([^`]+)`/g).map((m) => m[1]).filter((c) => /^(cd|rm) /.test(c)).toArray();
