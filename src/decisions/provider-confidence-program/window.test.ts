import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, readingOf } from "./decision-lines.test.support.ts";
import { formatConfidenceReading } from "./reading-table.ts";
import { MAX_WINDOW_MS, parseWindow } from "./window.ts";


test("a window is a number and m, h or d, and anything else is refused rather than guessed", () => {
  assert.equal(parseWindow("30m"), 30 * 60_000);
  assert.equal(parseWindow("24h"), DAY);
  assert.equal(parseWindow("7d"), 7 * DAY);
  for (const bad of ["", "24", "h", "0h", "1.5h", "24 h", "-1h", "1w"]) assert.equal(parseWindow(bad), undefined, JSON.stringify(bad));
});

test("a window past what a Date can start is refused, and the widest one that can is accepted (#595)", () => {
  assert.equal(parseWindow("100000000d"), MAX_WINDOW_MS, "the boundary is inside");
  for (const over of ["100000001d", "2400000001h", `${"9".repeat(60)}d`, `${"9".repeat(400)}h`]) assert.equal(parseWindow(over), undefined, over.slice(0, 20));
  assert.equal(readingOf([], { windowMs: MAX_WINDOW_MS }).rows.length, 0, "the widest window still has a start to print");
  assert.match(formatConfidenceReading(readingOf([], { windowMs: MAX_WINDOW_MS })), /^Provider confidence, -\d+-/);
});

test("a window that is not a positive number is a programming error, not an empty reading", () => {
  for (const windowMs of [0, -1, NaN, Infinity, MAX_WINDOW_MS + 1e3]) assert.throws(() => readingOf([], { windowMs }), RangeError);
});
