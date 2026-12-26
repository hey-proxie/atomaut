// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `wake.ts`, whose default readers spawn `gh`; `linkKeyedDependencies` runs against real temp directories and nothing is spawned; the shim itself is run by `keyed-tree-pnpm-store.e2e.test.ts`
/**
 * `wake.ts` reads the project it serves from `$ATOMAUT_HOST` at import, so this file sets it before `../../wake/reviewer-tokens-and-checkouts.ts` is imported below.
 * Nothing here reads a11ign's checkout.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { keyedTree, pnpmClone } from "./keyed-tree-pnpm-store.test.support.ts";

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

/** Resolves `path` as the kernel does for the shim: `..` after a link leaves the link's target, where `join` would collapse it as text. */
const resolvedAsTheShellDoes = (path: string): string => realpathSync.native(path);

test("a keyed tree's pnpm shim finds its target in the linked store", () => {
  const clone = join(SCRATCH, "target/clone");
  const tree = join(SCRATCH, "target/tree");
  pnpmClone(clone);
  keyedTree(tree);
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone }), null);
  const fromShim = `${tree}/node_modules/.bin/../.pnpm/tool@1.0.0/node_modules/tool/cli.mjs`;
  assert.ok(existsSync(join(tree, "node_modules/.bin/tool")), "the shim is in the tree");
  assert.equal(resolvedAsTheShellDoes(fromShim), resolvedAsTheShellDoes(join(clone, "node_modules/.pnpm/tool@1.0.0/node_modules/tool/cli.mjs")));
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
