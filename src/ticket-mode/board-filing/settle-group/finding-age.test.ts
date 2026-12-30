/**
 * HEY-609: only a worker's finding that is older than the limit says its age in its ticket
 */
import assert from "node:assert/strict";

import { testEach } from "../../../lib/test-each.ts";
import { withAge } from "./finding-age.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 30);
const FILING = { title: "t", description: "d", who: "w", decision: "x" };

testEach("HEY-609: the age line by the kind and age of what stands for the ticket, with no staleDays given", [
  { name: "a finding of 3 days", kind: "finding" as const, days: 3, description: "Found 3 days ago, on 2026-12-27: check first that it still happens.\n\nd" },
  { name: "a finding of exactly 2 days", kind: "finding" as const, days: 2, description: "d" },
  { name: "a detector's item of 9 days", kind: "detector" as const, days: 9, description: "d" },
], ({ kind, days, description }) => {
  assert.equal(withAge(FILING, { kind, since: NOW - days * DAY }, { now: NOW, staleDays: undefined }).description, description);
});
