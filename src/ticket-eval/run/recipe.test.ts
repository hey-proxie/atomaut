/**
 * How a captured recipe is read for a sandbox with no registry: its install is left out, and the package store is the case's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { withoutInstall } from "../capture/code-host.ts";
import { storeEnvironment } from "./prepare.ts";

test("only the install a recipe starts with is left out of it", () => {
  assert.equal(withoutInstall("pnpm install --frozen-lockfile && pnpm run check"), "pnpm run check");
  assert.equal(withoutInstall("npm ci && node --test"), "node --test");
  assert.equal(withoutInstall("node --test"), "node --test");
  assert.equal(withoutInstall("make && npm ci && node --test"), "make && npm ci && node --test");
});

test("both package managers are told the store of the case", () => {
  assert.deepEqual(storeEnvironment("/cases/ABC-1"), { npm_config_store_dir: "/cases/ABC-1/store", pnpm_config_store_dir: "/cases/ABC-1/store" });
});
