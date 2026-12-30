import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HoldsOverrides } from "../publish.types.ts";
import { DEFAULT_MAX_AGE_MINUTES } from "./arguments.ts";
import { pageStillHolds, ROW_PAGE_MAX_AGE_MS, whyRun } from "./what-is-due.ts";

const MINUTE = 60 * 1000;
const T0 = Date.parse("2026-10-05T12:00:00Z");
const HOUR = 60 * MINUTE;

const scratch = () => temporaryDirectory("trace-publish-");

test("the pages are regenerated at least hourly even when no merge moved a head, and not a minute before (#3515)", async () => {
  const stamp = { at: T0, heads: { "a11ign/a11ign": "a", "a11ign/agent-org": "b" }, rows: {} };
  const same = { "a11ign/a11ign": "a", "a11ign/agent-org": "b" };
  assert.equal(whyRun({ heads: same, stamp, now: T0 + HOUR - 1, maxAgeMs: HOUR }), null);
  assert.match(whyRun({ heads: same, stamp, now: T0 + HOUR, maxAgeMs: HOUR }) ?? "", /60 minutes old \(at most 60\)/);
  assert.match(whyRun({ heads: { ...same, "a11ign/agent-org": "z" }, stamp, now: T0 + 1, maxAgeMs: HOUR, minGapMs: 0 }) ?? "", /main moved in a11ign\/agent-org/);
  assert.equal(whyRun({ heads: { ...same, "a11ign/agent-org": "z" }, stamp, now: T0 + HOUR - 1, maxAgeMs: 2 * HOUR }), null, "a moved head waits out the gap since the last publication (A11-514)");
  assert.match(whyRun({ heads: { ...same, "a11ign/agent-org": "z" }, stamp, now: T0 + HOUR, maxAgeMs: 2 * HOUR }) ?? "", /main moved in a11ign\/agent-org/);
  assert.match(whyRun({ heads: same, stamp: null, now: T0, maxAgeMs: HOUR }) ?? "", /no earlier publication/);
  assert.equal(DEFAULT_MAX_AGE_MINUTES, 60, "the default is the hour the row asks for");
});

test("pageStillHolds: the same input, a young page and a file on disk, and nothing less (#4077)", async () => {
  const out = join(scratch(), "pages");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "row-7.html"), "<title>7</title>");
  const stamp = { at: T0, heads: {}, rows: { 7: { input: "u1", at: T0 } } };
  const holds = (over: HoldsOverrides) => pageStillHolds({ wanted: { row: 7, input: "u1" }, stamp, out, now: T0 + HOUR, ...over });
  assert.equal(holds({}), true);
  assert.equal(holds({ wanted: { row: 7, input: "u2" } }), false, "a moved input");
  assert.equal(holds({ wanted: { row: 7, input: null } }), false, "an unknown input");
  assert.equal(holds({ now: T0 + ROW_PAGE_MAX_AGE_MS }), false, "a day old");
  assert.equal(pageStillHolds({ wanted: { row: 7, input: "u1" }, stamp: null, out, now: T0 + HOUR }), false, "no stamp");
  assert.equal(holds({ wanted: { row: 8, input: "u1" } }), false, "a row never drawn");
  writeFileSync(join(out, "row-7.html"), "");
  assert.equal(holds({}), false, "an empty file is not a page");
});
