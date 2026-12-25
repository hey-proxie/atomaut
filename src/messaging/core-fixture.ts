// @ts-check

/**
 * The messenger harness the core tests share: a clock the test owns, a real ledger file in a temp directory, and the in-memory fake provider.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { createLedger, readLedgerLines } from "./ledger/ledger.ts";
import { createMessenger, resolveConfig } from "./core.ts";
import type { MessagingCapabilities } from "./providers/provider-contract.types.ts";
import { createFakeProvider } from "./providers/fake-provider.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const START = Date.parse("2026-10-02T09:00:00Z");

export const scratch = mkdtempSync(join(tmpdir(), "messaging-core-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextLedger = 0;

/**
 * @param number the row number the request is for
 * @param more fields that override the defaults
 */
export function request(number: number, more: Record<string, unknown> = {}) {
  return { key: `request:a11ign/a11ign#${number}`, kind: "request", severity: "warning", firstSeenAt: START, text: `row ${number} needs the chairman`, links: [`https://example.test/${number}`], ...more };
}

/**
 * Sets the clock to `at`, then ticks `events`: one observation as a live run makes it.
 * @param run the harness to tick
 * @param at the time to set the clock to, in epoch milliseconds
 * @param events the events to observe
 */
export function tickAt(run: ReturnType<typeof harness>, at: number, events: unknown[]) {
  run.clock.set(at);
  return run.tick(events);
}

/**
 * A messenger on a clock the test owns. `restart()` is a NEW process over the SAME ledger file. The clock, a real ledger file in a temp directory and the in-memory provider mean nothing waits or reaches a network.
 * @param options the messenger's settings for this test
 * @param options.config overrides for the messenger's config
 * @param options.capabilities overrides for the fake provider's capabilities
 * @param options.refuses whether the audience guard is on
 */
export function harness({ config, capabilities, refuses = false }: { config?: Parameters<typeof resolveConfig>[0]; capabilities?: MessagingCapabilities; refuses?: boolean } = {}) {
  const clock = manualClock();
  const path = nextLedgerPath();
  const provider = createFakeProvider({ capabilities: { edit: false, pin: false, ...capabilities } });
  const misuses: any[] = [];
  const build = () => createMessenger({
    provider, ledger: createLedger({ path, now: clock.now }), now: clock.now, config,
    refusesAskingAnnouncements: refuses, onMisuse: (event) => misuses.push(event),
  });
  let messenger = build();
  return { clock, provider, lines: () => readLedgerLines(path), path, misuses, tick: (events: unknown[]) => messenger.tick(events), restart() { messenger = build(); } };
}

function manualClock() {
  let at = START;
  return { now: () => at, advance: (ms: number) => { at += ms; }, set: (ms: number) => { at = ms; } };
}

function nextLedgerPath() {
  nextLedger += 1;
  return join(scratch, `ledger-${nextLedger}.jsonl`);
}

/**
 * @param more fields that override the defaults
 */
export function incident(more: Record<string, unknown> = {}) {
  return { key: "incident:trunk-red", kind: "incident", severity: "critical", firstSeenAt: START, text: "trunk is red", links: [], ...more };
}
