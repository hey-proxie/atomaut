import assert from "node:assert/strict";
import { test } from "node:test";

import { claudePluginsOf } from "./read-page.ts";

test("A11-201: claudePluginsOf keeps a plugin without a readable contract, named by its entry", () => {
  const states = { readable: true, plugins: [{ plugin: "nbl-ui@applied-ai", installs: [], loads: false, why: "x", installPath: null }] };
  assert.deepEqual(claudePluginsOf({ states, unreachable: ["x"], rows: [], contracts: [] }), { readable: true, plugins: [{ entry: "nbl-ui@applied-ai", name: "nbl-ui", loads: false, why: "x", installs: [], contract: null, rows: [] }] });
});
