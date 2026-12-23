/**
 * no-token: none -- the ledger is a file in a temporary directory; nothing is run and no network is reached
 * A11-555: the operator's ledger counts the UTC day's runs, and its reader of the old file refuses one it cannot read.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { EMPTY_LEDGER, lastRunAt, ledgerPath, loadLedger, type RunRecord, runsOnDay } from "./ledger.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const stateDir = (): string => { const dir = mkdtempSync(join(tmpdir(), "operator-ledger-")); dirs.push(dir); return dir; };

const NOW = Date.UTC(2026, 11, 6, 12);
const run = (at: number, over: Partial<RunRecord> = {}): RunRecord => ({ at, model: "haiku", offered: [], routed: [], actions: [], refused: [], state: "ok", costUsd: 0.01, ...over });

test("an absent file is an empty ledger, and a written one reads back", () => {
  const dir = stateDir();
  assert.deepEqual(loadLedger(dir), EMPTY_LEDGER);
  writeFileSync(ledgerPath(dir), JSON.stringify({ runs: [run(NOW)] }));
  assert.deepEqual(loadLedger(dir), { runs: [run(NOW)] });
});

test("a file that cannot be read throws, rather than reading as empty and losing the day's count", () => {
  const dir = stateDir();
  writeFileSync(ledgerPath(dir), "{ not json");
  assert.throws(() => loadLedger(dir));
  writeFileSync(ledgerPath(dir), JSON.stringify({ runs: "none" }));
  assert.throws(() => loadLedger(dir), /is not the operator's ledger/);
});

test("the day's runs are those that started on the UTC day, and the newest start is the last run", () => {
  const ledger = { runs: [run(Date.UTC(2026, 11, 5, 23, 59)), run(Date.UTC(2026, 11, 6, 0, 1)), run(Date.UTC(2026, 11, 6, 9))] };
  assert.equal(runsOnDay(ledger, NOW), 2);
  assert.equal(lastRunAt(ledger), Date.UTC(2026, 11, 6, 9));
  assert.equal(lastRunAt(EMPTY_LEDGER), null);
});
