import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { presentScopes } from "../worktree/worktree-scopes.ts";

const scratch: string[] = [];
afterEach(() => {
  for (const base of scratch.splice(0)) rmSync(base, { recursive: true, force: true });
});

/**
 * HEY-212: plain directories with real symlinks, as a11ign's own failing test builds them. `base/primary/packages/agent-org` and an empty tree `base/wt`.
 *
 * @returns the paths; `afterEach` removes the base
 */
function consumerTrees() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "owner-scope-")));
  scratch.push(base);
  const primary = join(base, "primary", "packages", "agent-org");
  const tree = join(base, "wt");
  mkdirSync(primary, { recursive: true });
  mkdirSync(tree);
  return { base, tree, primary, checkout: join(base, "primary") };
}

test("HEY-212 presentScopes: every @ dir without a root scope, .pnpm skipped, @hey-proxie when none", () => {
  const { tree } = consumerTrees();
  assert.deepEqual(presentScopes(tree), ["@hey-proxie"]);
  for (const dir of [".pnpm", ".bin", "left-pad", "@b", "@a"]) mkdirSync(join(tree, "node_modules", dir), { recursive: true });
  assert.deepEqual(presentScopes(tree), ["@a", "@b"]);
});

test("HEY-212 presentScopes: the root scope wins; unparsable and unscoped package.json count as none", () => {
  const { tree } = consumerTrees();
  mkdirSync(join(tree, "node_modules", "@a"), { recursive: true });
  writeFileSync(join(tree, "package.json"), "{ not json");
  assert.deepEqual(presentScopes(tree), ["@a"]);
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "unscoped" }));
  assert.deepEqual(presentScopes(tree), ["@a"]);
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "@root/pkg" }));
  assert.deepEqual(presentScopes(tree), ["@root"]);
});
