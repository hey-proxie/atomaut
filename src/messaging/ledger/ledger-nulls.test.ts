import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { asWritten, createLedger } from "./ledger.ts";

const scratch = mkdtempSync(join(tmpdir(), "ledger-nulls-"));
const NOW = Date.parse("2026-01-02T03:04:05.000Z");
const ENTRY = { key: "row:1", status: "invalid", providerMessageId: null, error: null, attempt: 0 };
const STORED = `${JSON.stringify({ ...ENTRY, ts: new Date(NOW).toISOString() })}\n`;

describe("a line written with nulls", () => {
  after(() => rmSync(scratch, { recursive: true, force: true }));

  test("is stored unchanged, and read without them", () => {
    const ledger = createLedger({ path: join(scratch, "ledger.jsonl"), now: () => NOW });
    const appended = ledger.append(ENTRY);
    const [read] = ledger.read();
    assert.equal(readFileSync(ledger.path, "utf8"), STORED);
    for (const line of [appended, read]) {
      assert.deepEqual(line, { key: "row:1", status: "invalid", attempt: 0, ts: new Date(NOW).toISOString() });
      assert.equal(`${JSON.stringify(asWritten(line))}\n`, STORED, "what was written can still be had");
    }
  });
});
