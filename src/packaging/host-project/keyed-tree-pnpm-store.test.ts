// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `wake.ts`, whose default readers spawn `gh`; `linkKeyedDependencies` runs against real temp directories and spawns nothing but the shim under test
/**
 * `wake.ts` reads the project it serves from `$ATOMAUT_HOST` at import, so this file sets it before `../../wake/reviewer-tokens-and-checkouts.ts` is imported below.
 * Nothing here reads a11ign's checkout.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "keyed-tree-pnpm-store-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/keyed-repo-review/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", clones: {},
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { linkKeyedDependencies } = await import("../../wake/reviewer-tokens-and-checkouts.ts");

/** pnpm's POSIX shim shape: `basedir` from `$0` as written, so a symlinked `.bin` resolves relative to the symlink's own directory. */
const SHIM = `#!/bin/sh
basedir=$(dirname "$0")
exec node "$basedir/../.pnpm/tool@1.0.0/node_modules/tool/cli.mjs" "$@"
`;

/**
 * A clone with one declared package `tool`, installed the way pnpm does: the store under `.pnpm`, a link to it, and a shim in `.bin`.
 *
 * @param root the clone's directory, which gets the store, the link and the shim
 */
function pnpmClone(root: string) {
  const store = join(root, "node_modules/.pnpm/tool@1.0.0/node_modules/tool");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "cli.mjs"), `console.log("tool ran");\n`);
  symlinkSync(store, join(root, "node_modules/tool"));
  mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(root, "node_modules/.bin/tool"), SHIM);
  chmodSync(join(root, "node_modules/.bin/tool"), 0o755);
}

function keyedTree(root: string) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: { tool: "1.0.0" } }));
}

test("a keyed tree's pnpm shim resolves its target through the linked store", () => {
  const clone = join(SCRATCH, "shim/clone");
  const tree = join(SCRATCH, "shim/tree");
  pnpmClone(clone);
  keyedTree(tree);
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone }), null);
  const out = execFileSync(join(tree, "node_modules/.bin/tool"), { encoding: "utf8" });
  assert.equal(out.trim(), "tool ran");
});

test("the store is linked, and the clone is never written", () => {
  const clone = join(SCRATCH, "link/clone");
  const tree = join(SCRATCH, "link/tree");
  pnpmClone(clone);
  keyedTree(tree);
  const before = readdirSync(join(clone, "node_modules"), { recursive: true }).toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone }), null);
  assert.ok(lstatSync(join(tree, "node_modules/.pnpm")).isSymbolicLink());
  assert.deepEqual(readdirSync(join(clone, "node_modules"), { recursive: true }).toSorted((a, b) => (a < b ? -1 : Number(a > b))), before);
});

test("other dot entries of the clone are still not linked", () => {
  const clone = join(SCRATCH, "dot/clone");
  const tree = join(SCRATCH, "dot/tree");
  pnpmClone(clone);
  writeFileSync(join(clone, "node_modules/.modules.yaml"), "");
  keyedTree(tree);
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone }), null);
  assert.equal(lstatSync(join(tree, "node_modules/.modules.yaml"), { throwIfNoEntry: false }), undefined);
});
