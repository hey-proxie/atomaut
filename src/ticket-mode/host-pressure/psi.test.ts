// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the parser is pure
/** HEY-143: `/proc/pressure/*` is read as its `some` and `full` lines, the CPU file of an older kernel having no `full` */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePsi } from "./psi.ts";

test("HEY-143: the figures of both lines are read", () => {
  const text = "some avg10=12.50 avg60=3.00 avg300=1.00 total=12345\nfull avg10=2.25 avg60=0.50 avg300=0.10 total=999\n";
  assert.deepEqual(parsePsi(text), { some: { avg10: 12.5, avg60: 3 }, full: { avg10: 2.25, avg60: 0.5 } });
});

test("HEY-143: a CPU file with no full line stalls nothing in full", () => {
  assert.deepEqual(parsePsi("some avg10=41.00 avg60=20.00 avg300=5.00 total=1\n"), { some: { avg10: 41, avg60: 20 }, full: { avg10: 0, avg60: 0 } });
});

test("HEY-143: a file with no readable some line is no figures", () => {
  assert.equal(parsePsi(""), null);
  assert.equal(parsePsi("full avg10=2.00 avg60=1.00 avg300=0.00 total=1\n"), null);
});
