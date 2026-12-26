/**
 * no-token: none -- the ledger is a file in a temporary directory; nothing is run and no network is reached
 * A11-555: the operator's ledger counts the UTC day's runs, and its reader of the old file refuses one it cannot read.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { EMPTY_LEDGER, lastRunAt, ledgerPath, loadLedger, runsOnDay } from "./ledger.ts";
import type { RunRecord } from "./index.types.ts";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
const stateDirectory = (): string => { const directory = mkdtempSync(join(tmpdir(), "operator-ledger-")); directories.push(directory); return directory; };

const NOW = Date.UTC(2026, 11, 6, 12);
const run = (at: number): RunRecord => ({ at, model: "haiku", offered: [], routed: [], actions: [], refused: [], state: "ok", costUsd: 0.01 });

test("an absent file is an empty ledger, and a written one reads back", () => {
  const directory = stateDirectory();
  assert.deepEqual(loadLedger(directory), EMPTY_LEDGER);
  writeFileSync(ledgerPath(directory), JSON.stringify({ runs: [run(NOW)] }));
  assert.deepEqual(loadLedger(directory), { runs: [run(NOW)] });
});

test("a file that cannot be read throws, rather than reading as empty and losing the day's count", () => {
  const directory = stateDirectory();
  writeFileSync(ledgerPath(directory), "{ not json");
  assert.throws(() => loadLedger(directory));
  writeFileSync(ledgerPath(directory), JSON.stringify({ runs: "none" }));
  assert.throws(() => loadLedger(directory), /is not the operator's ledger/);
});

test("the day's runs are those that started on the UTC day, and the newest start is the last run", () => {
  const ledger = { runs: [run(Date.UTC(2026, 11, 5, 23, 59)), run(Date.UTC(2026, 11, 6, 0, 1)), run(Date.UTC(2026, 11, 6, 9))] };
  assert.equal(runsOnDay(ledger, NOW), 2);
  assert.equal(lastRunAt(ledger), Date.UTC(2026, 11, 6, 9));
  assert.equal(lastRunAt(EMPTY_LEDGER), null);
});
