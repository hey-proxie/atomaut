/** What `verdict-door.test.ts` and `verdict-door.e2e.test.ts` both use. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import { create } from "./index.ts";

export const PRE_3030 = readFileSync(fileURLToPath(new URL("../../src/packaging/fixtures/reviewer-door/pr-review-verdict.pre-3030.sh", import.meta.url)), "utf8");

export const door = () => {
  const shipped = create({}, fakePluginDeps()).verdictDoor;
  assert.ok(shipped !== undefined, "the GitHub plugin ships a verdict door");
  return shipped;
};
