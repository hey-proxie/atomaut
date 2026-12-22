import { test } from "node:test";
import assert from "node:assert/strict";
import { heldMemory, loadBetween, loadReport, writtenIn, type Part } from "./load.ts";

const part = (name: string, written: number, memory = 10_000_000): Part => ({ name, written, memory });

test("a write on a stacked device is counted once, on the disk under it", () => {
  const ioStat = "252:0 rbytes=5 wbytes=1000 rios=1 wios=1\n259:0 rbytes=5 wbytes=1000 rios=1 wios=1\n";
  assert.equal(writtenIn(ioStat, (device) => device === "252:0"), 1000);
  assert.equal(writtenIn("", () => false), 0);
});

test("reclaimable file pages are not memory the stack holds", () => {
  assert.equal(heldMemory(1000, "anon 100\ninactive_file 400\n"), 600);
});

test("the report adds the parts' write rates and says whether they are under 0.1 MB/s", () => {
  const under = loadReport(loadBetween([part("a", 0), part("b", 0)], [part("a", 4_000_000), part("b", 1_000_000)], 100), "");
  assert.match(under, /wrote 0\.0500 MB\/s, under the 0\.1 MB\/s limit, and holds 20 MB/);
  const over = loadReport(loadBetween([part("a", 0)], [part("a", 20_000_000)], 100), "");
  assert.match(over, /wrote 0\.2000 MB\/s, NOT under/);
});

test("a part that restarted or is gone refuses the reading instead of counting as quiet", () => {
  assert.throws(() => loadBetween([part("a", 500)], [part("a", 100)], 60), /a was restarted/);
  assert.throws(() => loadBetween([part("a", 500)], [], 60), /a was restarted/);
});
