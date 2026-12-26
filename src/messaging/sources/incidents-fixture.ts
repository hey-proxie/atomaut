/**
 * The shared readings of the incident tests: a messenger on a scratch ledger, and the trunk, drift and reader values the test files read.
 */

import { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createMessenger } from "../core.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createLedger } from "../ledger/ledger.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const NOW = Date.parse("2026-10-02T12:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();

import type { NextNumber } from "./incidents-fixture.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "messaging-incidents-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
/** Counts up from one, for the file name of each scratch ledger. */
function countingFromOne(): NextNumber {
  let count = 0;
  return () => { count += 1; return count; };
}
const nextLedgerNumber = countingFromOne();

export function messenger() {
  let at = NOW;
  const provider = createFakeProvider();
  const ledger = createLedger({ path: join(scratch, `ledger-${nextLedgerNumber()}.jsonl`), now: () => at });
  const core = createMessenger({ provider, ledger, now: () => at });
  return { provider, set: (ms: number) => { at = ms; }, tick: (events: unknown[]) => core.tick(events) };
}

/**
 * A `trunk.yml` run on `main`, concluded at the given time.
 * @param conclusion the run's conclusion, such as `success` or `failure`
 * @param concluded when the run concluded, in ms
 * @param more fields to add to the run
 */
export const trunkRun = (conclusion: string, concluded: number, more: Record<string, unknown> = {}) => ({
  status: "completed", conclusion, head_sha: "abcdef0123456789", html_url: `https://example.test/runs/${concluded}`,
  created_at: iso(concluded - 20 * MINUTE), updated_at: iso(concluded), ...more,
});

/**
 * A mirrored hourly drift record as `readFleetDrift` hands it over.
 * @param differences the differences, each a list of [box, field, has, wants]
 * @param more fields that replace the defaults
 */
export const driftReading = (differences: [string, string, string | null, string][], more: Record<string, unknown> = {}) => ({
  readAt: NOW - 5 * MINUTE, checkedAt: NOW - 10 * MINUTE, firstSeenAt: differences.length === 0 ? null : NOW - 3 * HOUR, unreadable: false, reachable: 14, total: 15, carryLost: [],
  differences: differences.map(([box, field, has, wants]) => ({ box, field, has, wants, carried: false })), ...more,
});

export const unresolved = {
  readTrunkRuns: () => [trunkRun("failure", NOW - HOUR)],
  readGateUnit: () => ({ failed: true, failedAt: NOW - HOUR, lastRunAt: NOW - MINUTE, lastRecordAt: NOW - MINUTE }),
  readFleetState: () => ({ state: { "worker-a": NOW - HOUR } }),
  readCiRuns: () => [{ name: "pr-labels", status: "completed", created_at: iso(NOW - HOUR), updated_at: iso(NOW - HOUR), annotations: [{ message: "Resource not accessible by integration" }] }],
  readFleetDrift: () => driftReading([["a11y-worker-5", "Windows", "22631.6199", "26300.9711"]]),
};
export const green = { readTrunkRuns: () => [trunkRun("success", NOW)], readGateUnit: () => ({ failed: false, lastRunAt: NOW, lastRecordAt: NOW }),
  readFleetState: () => ({ state: {} }), readCiRuns: () => [{ name: "pr-labels", status: "completed", created_at: iso(NOW), updated_at: iso(NOW), annotations: [] }],
  readFleetDrift: () => driftReading([]) };
