/**
 * Split out of `src/messaging/sources/incidents.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: HOUR, IMPACTS, KINDS_OF_DIFFERENCE, MINUTE, NOW, assertLastedNotKnown, comment, config, driftReading, fresh, green, iso, ledgers, lineOf, messenger, observeWith, reading, scratch, trunkRun, unresolved.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMessenger } from "../core.ts";
import { createFakeProvider } from "../fake-provider.ts";
import { createLedger } from "../ledger.ts";
import { DEFAULT_INCIDENT_CONFIG, observeIncidents } from "./incidents.ts";

export const MINUTE = 60_000;

export const HOUR = 60 * MINUTE;

export const NOW = Date.parse("2026-10-02T12:00:00Z");

export const iso = (/** @type {number} */ ms: number) => new Date(ms).toISOString();

export const scratch = mkdtempSync(join(tmpdir(), "messaging-incidents-"));

export let ledgers = 0;

export function messenger() {
  let at = NOW;
  const provider = createFakeProvider();
  const ledger = createLedger({ path: join(scratch, `ledger-${ledgers += 1}.jsonl`), now: () => at });
  const core = createMessenger({ provider, ledger, now: () => at });
  return { provider, set: (/** @type {number} */ ms: number) => { at = ms; }, tick: (/** @type {unknown[]} */ events: unknown[]) => core.tick(events) };
}

export /** @param conclusion @param {number} concluded @param {Record<string, unknown>} [more] */
const trunkRun = (conclusion: string, concluded: number, more: Record<string, unknown> = {}) => ({
  status: "completed", conclusion, head_sha: "abcdef0123456789", html_url: `https://example.test/runs/${concluded}`,
  created_at: iso(concluded - 20 * MINUTE), updated_at: iso(concluded), ...more,
});

export const config = DEFAULT_INCIDENT_CONFIG;

export const fresh = NOW - MINUTE;

export const reading = (/** @type {Record<string, unknown>} */ more: Record<string, unknown>) => /** @type {any} */ ({ failed: false, lastRunAt: fresh, lastRecordAt: fresh, ...more });

export /** A mirrored hourly drift record as `readFleetDrift` hands it over: `differences` is a list of [box, field, has, wants]. */
const driftReading = (differences: [string, string, string | null, string][], more: Record<string, unknown> = {}) => ({
  readAt: NOW - 5 * MINUTE, checkedAt: NOW - 10 * MINUTE, firstSeenAt: differences.length === 0 ? null : NOW - 3 * HOUR, unreadable: false, reachable: 14, total: 15, carryLost: [],
  differences: differences.map(([box, field, has, wants]) => ({ box, field, has, wants, carried: false })), ...more,
});

export const KINDS_OF_DIFFERENCE: [string, string | null, string][] = [
  ["Windows", "22631.6199", "26300.9711"], ["Edge", "155.0.1.1", "156.0.4314.42"], ["NVDA", "2025.3", "2026.1.1"],
  ["Worker code", "25bb45d9b38d7a62", "47dcd71db00697b3"], ["Worker code", null, "47dcd71db00697b3"],
];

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

export const IMPACTS = {
  "incident:trunk-red": "Impact: Nothing can merge.",
  "incident:gate-crash": "Impact: No worker can be woken.",
  "incident:fleet-down": "Impact: Captures are paused.",
  "incident:ci-permission": "Impact: Pull requests waiting on the named workflows cannot get a passing check.",
  "incident:fleet-drift": "Impact: A box off the pins manifest is out of capture until it reads as the manifest again.",
};

export const comment = (/** @type {string} */ text: string, /** @type {number} */ at: number = NOW - 25 * MINUTE) => ({ author: "a11ign-ai-workers", at, text });

export const observeWith = (/** @type {Record<string, unknown>} */ more: Record<string, unknown>) => observeIncidents({ now: () => NOW, log: () => {}, readers: { ...unresolved, ...more } });

export const lineOf = (/** @type {Record<string, unknown>} */ event: Record<string, unknown>, /** @type {string} */ name: string) => String(event.text).split("\n").find((line) => line.startsWith(`${name}:`));

export async function assertLastedNotKnown(readers: Record<string, unknown>, lines: string[]) {
  const { events } = await observeIncidents({ now: () => NOW, log: (line) => lines.push(line), readers: { ...green, ...readers } });
  assert.equal(events.length, 5);
  for (const event of events) assert.match(String(event.text), /\nLasted: not known\.$/);
}
