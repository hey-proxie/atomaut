/** HEY-474: the host tests are a named group of their own, and a new file cannot be left out of it. */
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { GROUPS, HOST_ONLY, isGroupName } from "../../../scripts/host-tests/groups.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

test("every *.host.test.ts and *.host.e2e.test.ts file is in exactly one group or in HOST_ONLY", () => {
  const onDisk = globSync(["src/**/*.host.test.ts", "src/**/*.host.e2e.test.ts"], { cwd: ROOT }).toSorted(compareCodeUnits);
  assert.ok(onDisk.length > 0);
  assert.deepEqual([...Object.values(GROUPS).flat(), ...Object.keys(HOST_ONLY)].toSorted(compareCodeUnits), onDisk);
});

test("only a group's name is one", () => {
  assert.equal(isGroupName("memory"), true);
  assert.equal(isGroupName("toString"), false);
});
