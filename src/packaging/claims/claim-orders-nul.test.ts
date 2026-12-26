// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- claimOrdersIn reads the file it is handed and never reaches `gh`; the import of wake.ts reaches `defaultGh`'s spawn, which this file never calls
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimOrdersIn } from "../../wake/merge-queue-wait.ts";

const continuation = (claim: string) => `${JSON.stringify({ kind: "continuation", claim })}\n`;

/**
 * Runs claimOrdersIn on a file holding `raw`, and returns its counts and what it warned. A power loss or filesystem
 * crash leaves NUL bytes in front of an entry, which is torn-write padding and not content: a complete entry behind
 * it is read, and padding warns about nothing.
 */
function record(raw: string) {
  const directory = mkdtempSync(join(tmpdir(), "claim-orders-nul-"));
  const path = join(directory, "claim-orders");
  try {
    return countsOfWritten(path, raw);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function countsOfWritten(path: string, raw: string) {
  writeFileSync(path, raw);
  const warned: string[] = [];
  const read = claimOrdersIn(path, { warn: (line) => { warned.push(line); } });
  return { counts: read.counts, warned };
}

test("a complete entry in front of a NUL run is read and counted, silently: the record is intact, only its padding is not", () => {
  const padded = `${"\0".repeat(353)}${JSON.stringify({ kind: "continuation", claim: "row-1" })}\n`;
  const got = record(`${continuation("row-1")}${padded}${continuation("row-2")}`);
  assert.equal(got.counts.get("row-1"), 2, "the entry inside the padded line is counted, not dropped");
  assert.equal(got.counts.get("row-2"), 1);
  assert.deepEqual(got.warned, [], "padding around a whole entry is not an unreadable line");
});

test("a line of only NULs and whitespace is padding: skipped silently, and the lines either side are still read", () => {
  const got = record(`${continuation("row-3")}${"\0".repeat(498)}\n\0\0 \r\n\t\0\n${continuation("row-3")}`);
  assert.equal(got.counts.get("row-3"), 2);
  assert.deepEqual(got.warned, [], "padding carries no claim, so it warns about nothing");
});

test("a torn JSON line still warns, with or without NUL padding in front of it, and is the only warning", () => {
  const torn = `{"kind":"continuation","cla\n`;
  const got = record(`${continuation("row-4")}${torn}${"\0".repeat(20)}${torn}${continuation("row-4")}`);
  assert.equal(got.counts.get("row-4"), 2, "the torn lines carry no count");
  assert.equal(got.warned.length, 2, "each torn line is still named");
  assert.match(got.warned[0], /skipped an unreadable line/);
});
