import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import defaultPlan from "./default-plan.json" with { type: "json" };
import type { PilotEntry } from "./pilot.types.ts";

const pilot = JSON.parse(readFileSync(new URL("../../evals/sets/pilot.json", import.meta.url), "utf8")) as PilotEntry[];

test("the pilot names as many merged tickets as the default plan asks for, each once, with its base commit and pull request", () => {
  assert.equal(pilot.length, defaultPlan.minimumCases);
  assert.equal(new Set(pilot.map(({ ticket }) => ticket)).size, pilot.length);
  assert.equal(new Set(pilot.map(({ mergedPr }) => mergedPr)).size, pilot.length);
  for (const entry of pilot) assertEntry(entry);
});

function assertEntry({ repo, ticket, baseSha, mergedPr }: PilotEntry): void {
  assert.equal(repo, "hey-proxie/atomaut", ticket);
  assert.match(ticket, /^HEY-\d+$/);
  assert.match(baseSha, /^[0-9a-f]{40}$/, ticket);
  assert.ok(mergedPr > 0, ticket);
}
