/** The renamed tools a manifest's tooling declares. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { catalogOf, manifest, pluginOf, refusalOf } from "./manifest-catalog.test.support.ts";

test("HEY-285: renamed tools are a tracker's, and a malformed table refuses the plugin", () => {
  const renamedTools = { mcp__example__New: { as: "mcp__example__get" } };
  const whyOf = (over: Record<string, unknown>) => {
    const refusal = refusalOf(catalogOf({ example: manifest(over) }), "example");
    return String(refusal);
  };
  assert.deepEqual(pluginOf({ example: manifest({ tooling: { renamedTools } }) }, "example")?.tooling.renamedTools, renamedTools);
  assert.match(whyOf({ concern: "publisher", tooling: { renamedTools } }), /renamedTools is a tracker's/);
  assert.match(whyOf({ tooling: { renamedTools: { mcp__example__New: {} } } }), /renamedTools\.mcp__example__New must be/);
});
