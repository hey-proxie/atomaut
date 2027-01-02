/** `check_in`'s held pull requests (HEY-679), fed by the board's own route over its own record. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { writeHeld } from "../../ticket-mode/held-pulls/store.ts";
import { heldRoute } from "../../ticket-mode/pull-routes/held-route.ts";
import type { HeldPullsRead } from "../../ticket-mode/pull-routes/held-route.types.ts";
import { heldPart, heldPullsOf, longHeldPart } from "./held-pulls.ts";

const MINUTE = 60_000;
const NOW = Date.parse("2027-01-01T15:00:00Z");
const READ = { value: {}, failure: null };
const WAITS = "waits for a free place for its round (red checks), queued 14:03Z: 1st in line";

const pull = (number: number, heldMs: number, waits = WAITS) => ({ url: `https://github.com/hey-proxie/announcement-emulator/pull/${number}`, key: `A11-${number}`, since: NOW - heldMs, waits });
const rowsOf = (...pulls: HeldPullsRead["pulls"]) => heldPullsOf({ pulls }, NOW);

test("a pull request is named with its ticket, how long it is held and what it waits for, as the board's route serves it", async () => {
  const stateDirectory = temporaryDirectory("held-check-in-");
  const { url, key, since, waits } = pull(540, 50 * MINUTE);
  writeHeld(stateDirectory, { [url]: { key, since, waits, notice: "n" } });
  const [, answer] = await heldRoute(stateDirectory);
  assert.deepEqual(longHeldPart(heldPullsOf(answer as HeldPullsRead, NOW)), ["Held by the board for over 30 min (1):", `- announcement-emulator#540 (A11-540), 50 min: ${WAITS}`]);
});

test("only a hold of over 30 minutes stands at the top, and each is listed once", () => {
  const rows = rowsOf(pull(1, 29 * MINUTE), pull(2, 30 * MINUTE), pull(3, 30 * MINUTE + 1), pull(4, 31 * MINUTE));
  assert.deepEqual(longHeldPart(rows).map((line) => line.split(" (", 1)[0]), ["Held by the board for over 30 min", "- announcement-emulator#4", "- announcement-emulator#3"]);
  assert.deepEqual(heldPart(rows, READ).map((line) => line.split(" (", 1)[0]), ["Held by the board", "- announcement-emulator#2", "- announcement-emulator#1"]);
});

test("every held pull request is named, however many there are", () => {
  const many = Array.from({ length: 60 }, (_, at) => pull(at + 1, 40 * MINUTE));
  const lines = longHeldPart(rowsOf(...many));
  assert.equal(lines.length, 61);
});

test("none held says nothing", () => {
  assert.deepEqual([longHeldPart(rowsOf()), heldPart(rowsOf(), READ)], [[], []]);
});

test("a list that was not read says why, and never reads as none held", () => {
  const rows = heldPullsOf(null, NOW);
  assert.deepEqual(longHeldPart(rows), []);
  assert.deepEqual(heldPart(rows, { value: null, failure: "no route" }), ["Held pull requests: not read (no route)"]);
  assert.deepEqual(heldPart(rows, { value: null, failure: null }), ["Held pull requests: not read (not served)"]);
});

test("a long reason is cut on one line, at 400 characters, and a long failure at 160", () => {
  const reason = `${"x".repeat(900)}\nmore`;
  const [, line] = heldPart(rowsOf(pull(1, MINUTE, reason)), READ);
  assert.ok(line.endsWith(`: ${"x".repeat(399)}…`), line);
  const [unread] = heldPart(null, { value: null, failure: "y".repeat(900) });
  assert.equal(unread, `Held pull requests: not read (${"y".repeat(159)}…)`);
});

test("a hold whose time is ahead of this clock is held for no time, not less than none", () => {
  const ahead = pull(1, -MINUTE);
  assert.deepEqual(rowsOf(ahead)?.map(({ heldMs }) => heldMs), [0]);
});
