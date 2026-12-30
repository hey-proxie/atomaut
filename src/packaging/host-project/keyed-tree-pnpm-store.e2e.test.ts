/** The one case that runs the package's shim. The tool reads `$ATOMAUT_HOST` at import, so this file sets it before it is imported. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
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

const { linkKeyedDependencies } = await import("../../prompt-session/reviewer-repoint/tree-dependencies.ts");

test("a keyed tree's pnpm shim resolves its target through the linked store", () => {
  const clone = join(SCRATCH, "shim/clone");
  const tree = join(SCRATCH, "shim/tree");
  pnpmClone(clone);
  keyedTree(tree);
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone }), null);
  const out = execFileSync(join(tree, "node_modules/.bin/tool"), { encoding: "utf8" });
  assert.equal(out.trim(), "tool ran");
});
