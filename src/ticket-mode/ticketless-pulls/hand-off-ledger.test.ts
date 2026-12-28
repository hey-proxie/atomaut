import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { WINDOW_MS } from "../board-filing/ledger.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { filedOnDayOf, HAND_OFF_FILE, handOffId, isHandedOffTo, isQuiet, kept, loadHandOffs, saveHandOffs, seen, withKey, withQueued, withRefusal } from "./hand-off-ledger.ts";

const NOW = 1_764_950_000_000;
const URL = "https://github.com/a11ign/a11ign/pull/5782";
const ID = handOffId(URL, "abc1234");

test("HEY-157: a ledger is written beside its file and renamed over it, and read back whole", () => {
  const stateDirectory = temporaryDirectory("hand-offs-");
  assert.deepEqual(loadHandOffs(stateDirectory), {}, "no file is an empty ledger");
  const ledger = withQueued(withKey(seen({}, ID, { kind: "conflict", at: NOW }), ID, { key: "A11-700", at: NOW + 5 }), ID);
  saveHandOffs(stateDirectory, ledger);
  assert.deepEqual(readdirSync(stateDirectory), [HAND_OFF_FILE], "no temporary file is left");
  assert.deepEqual(loadHandOffs(stateDirectory), ledger);
  assert.deepEqual(ledger[ID], { case: "conflict", firstSeen: NOW, key: "A11-700", filedAt: NOW + 5, queued: true, refused: null, retryAt: null });
});

test("HEY-157: the first sighting is kept, a refusal holds the next try off, and a queue refusal holds nothing off", () => {
  const first = seen({}, ID, { kind: "conflict", at: NOW });
  assert.equal(seen(first, ID, { kind: "conflict", at: NOW + 99 })[ID]?.firstSeen, NOW);
  const refused = withRefusal(first, ID, { words: "usage limit exceeded", retryAt: NOW + 30 * 60_000 });
  assert.deepEqual([isQuiet(refused, ID, NOW + 1), isQuiet(refused, ID, NOW + 30 * 60_000)], [true, false]);
  assert.equal(isQuiet(withRefusal(first, ID, { words: "taken", retryAt: null }), ID, NOW), false);
});

test("HEY-157: a sweep drops an entry with no ticket once its case is gone, and keeps one with a ticket for 7 days after it was filed", () => {
  const other = handOffId(URL, "def5678");
  const ledger = withKey(seen(seen({}, ID, { kind: "conflict", at: NOW }), other, { kind: "changes-requested", at: NOW }), other, { key: "A11-701", at: NOW });
  const survivors = kept(ledger, new Set(), NOW + 1);
  assert.deepEqual(Object.keys(survivors), [other], "the entry with no ticket goes, the other stays");
  const survivorsOfID = kept(ledger, new Set([ID]), NOW + 1);
  assert.deepEqual(Object.keys(survivorsOfID).toSorted(compareCodeUnits), [ID, other].toSorted(compareCodeUnits));
  const survivorsLater = kept(ledger, new Set([ID]), NOW + WINDOW_MS);
  assert.deepEqual(Object.keys(survivorsLater), [ID], "the window has passed for the ticket");
});

test("HEY-157: the tickets filed in the UTC day of now are counted", () => {
  const day = Date.UTC(2026, 11, 17, 12);
  const both = seen(seen({}, ID, { kind: "conflict", at: day }), "b@1", { kind: "conflict", at: day });
  const ledger = withKey(withKey(both, ID, { key: "A11-1", at: day }), "b@1", { key: "A11-2", at: day - 24 * 3_600_000 });
  assert.equal(filedOnDayOf(ledger, day), 1);
});

test("HEY-157: a file that is not a ledger THROWS, so the sweep hands off nothing rather than file again", () => {
  const stateDirectory = temporaryDirectory("hand-offs-");
  writeFileSync(join(stateDirectory, HAND_OFF_FILE), "{ not json");
  assert.throws(() => loadHandOffs(stateDirectory));
  writeFileSync(join(stateDirectory, HAND_OFF_FILE), JSON.stringify({ [ID]: { case: "other" } }));
  assert.throws(() => loadHandOffs(stateDirectory), /is not the board's hand-off ledger/);
  assert.equal(existsSync(join(stateDirectory, HAND_OFF_FILE)), true);
});

test("HEY-157: a pull request is handed off to a ticket while it is on the queue at any head, and not once its run finished or the file cannot be read", () => {
  const stateDirectory = temporaryDirectory("hand-offs-");
  const entries = [{ ticket: { key: "A11-700" }, phase: "running" }];
  const context = { settings: { stateDir: stateDirectory }, store: { get: () => ({ entries }) } } as unknown as PoolContext;
  saveHandOffs(stateDirectory, withKey(seen({}, ID, { kind: "conflict", at: NOW }), ID, { key: "A11-700", at: NOW }));
  assert.equal(isHandedOffTo(context, URL), true);
  assert.equal(isHandedOffTo(context, "https://github.com/a11ign/a11ign/pull/1"), false, "another pull request");
  entries[0]!.phase = "finished";
  assert.equal(isHandedOffTo(context, URL), false, "the run is over");
  entries.length = 0;
  assert.equal(isHandedOffTo(context, URL), false, "the entry left the queue");
  writeFileSync(join(stateDirectory, HAND_OFF_FILE), "{ not json");
  assert.equal(isHandedOffTo(context, URL), false, "an unreadable ledger holds nothing");
});
