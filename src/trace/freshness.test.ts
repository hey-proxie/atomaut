// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every reading here is of a fixture store and transcript in a temporary directory; nothing runs `gh`
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { freshnessLine, newestMessageAt, areSessionsWorking, STALE_AFTER_MS, storeFreshness, transcriptRoots } from "./freshness/freshness-program.ts";
import { forgetActivation } from "../plugins/active.ts";
import { MINUTE, NOW, turn, writeStore, message, attachment, bookkeeping, setMtime, readingAfter, home } from "./freshness/freshness-fixture.ts";

afterEach(() => forgetActivation());

test("FRESH: the newest turn is 3 minutes old and a message was written 6 minutes ago -- not stale", () => {
  const reading = readingAfter(3 * MINUTE, 6 * MINUTE);
  assert.equal(reading.working, true, "POSITIVE CONTROL: a session is working, so this reading could have been stale");
  assert.equal(reading.ageMs, 3 * MINUTE);
  assert.deepEqual(reading.unmet, [], "the message is not yet ten minutes old, so the ingest is not owed a turn for it");
  assert.equal(reading.stale, false);
});

test("STALE: a message written 11 minutes ago is owed a turn, and the store has none for its transcript", () => {
  const reading = readingAfter(11 * MINUTE, 11 * MINUTE);
  assert.equal(reading.ageMs, 11 * MINUTE);
  assert.deepEqual(reading.unmet, [{ transcript: "session", at: NOW - 11 * MINUTE }]);
  assert.equal(reading.stale, true);
  assert.match(freshnessLine(reading), /STALE \(1 message owed a turn has none/);
});

test("HELD BACK: the 2026-10-11 timeline is NOT stale: a session that went quiet and spoke again has its messages inside the hold-back, which no turn exists for yet", () => {
  const fakeHome = home();
  const newestAt = NOW;
  writeStore(fakeHome.storePath, [turn("t1", newestAt, "session")]);
  const at = newestAt + 10 * MINUTE + 10 * 1000;
  writeFileSync(fakeHome.transcript, `${[message("assistant", newestAt - 6 * MINUTE), message("user", newestAt + 6 * MINUTE), message("assistant", newestAt + 9 * MINUTE + 50 * 1000)].join("\n")}\n`);
  setMtime(fakeHome.transcript, newestAt + 9 * MINUTE + 50 * 1000);
  const reading = fakeHome.read(at);
  assert.equal(reading.ageMs, 10 * MINUTE + 10 * 1000, "the store is over ten minutes old");
  assert.equal(reading.working, false, "NEGATIVE CONTROL: both messages inside the window are younger than the hold-back, so the ingest is not owed a turn for either");
  assert.deepEqual(reading.unmet, [], "the one message past the ten-minute mark has its turn");
  assert.equal(reading.stale, false);
  assert.match(freshnessLine(reading), /no session is working.*not stale/);

  writeStore(fakeHome.storePath, [turn("t1", newestAt)]);
  const stale = fakeHome.read(at);
  assert.deepEqual(stale.unmet, [{ transcript: "session", at: newestAt - 6 * MINUTE }], "so the held-back case is not passing by the check going blind");
  assert.equal(stale.stale, true);
});

test("the edges: the hold-back decides what is working (a message exactly five minutes old is past it), and the ten-minute mark decides what is owed (exactly ten minutes is owed, a millisecond younger is not)", () => {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - 5 * MINUTE + 1)}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.working(), false, "a message one millisecond inside the hold-back is held back");
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - 5 * MINUTE)}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.working(), true, "a message exactly five minutes old is past it");
  assert.equal(fakeHome.read().stale, false, "five minutes old is not yet owed");
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - STALE_AFTER_MS + 1)}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.read().stale, false, "a millisecond inside the ten-minute mark is not owed yet");
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - STALE_AFTER_MS)}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.read().stale, true, "exactly ten minutes old is owed a turn, and the store has none for it");
});

test("NEGATIVE CONTROL: an 11-minute-old store is NOT stale when every transcript has been untouched for an hour", () => {
  const reading = readingAfter(11 * MINUTE, 60 * MINUTE);
  assert.equal(reading.ageMs, 11 * MINUTE, "the store is as old as in the stale case: only the owed message differs");
  assert.equal(reading.working, false);
  assert.deepEqual(reading.unmet, []);
  assert.equal(reading.stale, false);
  assert.match(freshnessLine(reading), /no session is working.*not stale/);
});

test("the store's age is not a test of its own: an old store is stale only while a message is owed a turn it lacks, and a store with no turn at all is stale only then too", () => {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 60 * MINUTE)]);
  fakeHome.touch(60 * MINUTE);
  assert.equal(fakeHome.read().stale, false, "an hour-old store with nothing owed");
  const absent = join(fakeHome.dir, "no-such.ndjson");
  fakeHome.touch(11 * MINUTE);
  const owed = storeFreshness({ storePath: absent, now: NOW, roots: transcriptRoots(fakeHome.dir) });
  assert.deepEqual([owed.newestTurnAt, owed.ageMs, owed.stale], [null, null, true]);
  fakeHome.touch(60 * MINUTE);
  assert.equal(storeFreshness({ storePath: absent, now: NOW, roots: transcriptRoots(fakeHome.dir) }).stale, false);
});

test("a TOUCHED transcript is not a message: mtime inside the window, newest message older than it, only bookkeeping lines after it (the shape of a11ign/a11ign#928's three false incidents)", () => {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  writeFileSync(fakeHome.transcript, `${[message("user", NOW - 40 * MINUTE), message("assistant", NOW - 30 * MINUTE), attachment(NOW - 29 * MINUTE), ...bookkeeping()].join("\n")}\n`);
  setMtime(fakeHome.transcript, NOW - MINUTE);
  assert.ok(NOW - statSync(fakeHome.transcript).mtimeMs < STALE_AFTER_MS, "the file's mtime is inside the window");
  assert.equal(fakeHome.working(), false, "NEGATIVE CONTROL: nothing was written inside the window");
  const reading = fakeHome.read();
  assert.equal(reading.stale, false, "an 11-minute-old store is not stale when no message of this transcript is owed a turn");
  assert.match(freshnessLine(reading), /no session is working/);

  writeFileSync(fakeHome.transcript, `${[message("user", NOW - 40 * MINUTE), message("assistant", NOW - 11 * MINUTE), ...bookkeeping()].join("\n")}\n`);
  setMtime(fakeHome.transcript, NOW - MINUTE);
  const stale = fakeHome.read();
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.unmet, [{ transcript: "session", at: NOW - 11 * MINUTE }]);
  assert.match(freshnessLine(stale), /STALE \(1 message owed a turn has none/);
  assert.doesNotMatch(freshnessLine(stale), /transcript changed/);

  writeFileSync(fakeHome.transcript, `${[message("assistant", NOW - STALE_AFTER_MS - 1), attachment(NOW - MINUTE)].join("\n")}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.working(), false);
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - STALE_AFTER_MS)}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.equal(fakeHome.working(), true);
});

test("a transcript untouched for the window is not opened: a message line inside the window in a file whose mtime is older is not read", () => {
  const fakeHome = home();
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - MINUTE)}\n`);
  setMtime(fakeHome.transcript, NOW - 60 * MINUTE);
  assert.equal(fakeHome.working(), false, "the mtime is the filter in front of the read (a file not modified since before the window cannot hold a message in it)");
});

test("the message is found from the tail: past one huge line, in a file longer than the first window, and with a half-written last line", () => {
  const fakeHome = home();
  const big = JSON.stringify({ type: "user", timestamp: new Date(NOW - 60 * MINUTE).toISOString(), message: { content: "y".repeat(600_000) } });
  const lines = [message("user", NOW - 90 * MINUTE), message("assistant", NOW - 7 * MINUTE), big, ...bookkeeping()];
  writeFileSync(fakeHome.transcript, `${lines.join("\n")}\n`);
  setMtime(fakeHome.transcript, NOW);
  assert.ok(statSync(fakeHome.transcript).size > 512 * 1024, "POSITIVE CONTROL: the huge line is longer than the first tail window");
  assert.equal(newestMessageAt(fakeHome.transcript), NOW - 7 * MINUTE, "the first window ends inside the huge line and holds only bookkeeping, so the window grew to the message behind it");
  assert.equal(fakeHome.working(), true);
  appendFileSync(fakeHome.transcript, `${message("assistant", NOW - MINUTE)}\n{"type":"assistant","timestamp":"${new Date(NOW).toISOString()}","mess`);
  assert.equal(newestMessageAt(fakeHome.transcript), NOW - MINUTE, "an unparseable last line is not a message");
  assert.equal(fakeHome.working(), true);
});

/**
 * One Codex rollout line: its type, its payload, and when it was written.
 * @param type the record type
 * @param payload the record payload
 * @param at when the record was written, in milliseconds
 */
const rolloutLine = (type: string, payload: object, at: number) => JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload });

test("a Codex rollout counts by its `response_item` lines, and its `token_count` events are not messages", () => {
  const directory = temporaryDirectory("freshness-codex-");
  const day = join(directory, ".codex", "sessions", "2026", "10", "10");
  mkdirSync(day, { recursive: true });
  mkdirSync(join(directory, ".claude", "projects"), { recursive: true });
  const rollout = join(day, "rollout-2026-10-10T11-00-00-01a1083e-a702-7921-b986-5102f84a4453.jsonl");
  const working = () => areSessionsWorking({ roots: transcriptRoots(directory), now: NOW });
  writeFileSync(rollout, `${[rolloutLine("response_item", { type: "message", role: "assistant" }, NOW - 30 * MINUTE), rolloutLine("event_msg", { type: "token_count" }, NOW - MINUTE)].join("\n")}\n`);
  setMtime(rollout, NOW - MINUTE);
  assert.equal(working(), false, "NEGATIVE CONTROL: only a token_count event is inside the window");
  appendFileSync(rollout, `${rolloutLine("response_item", { type: "function_call_output" }, NOW - 7 * MINUTE)}\n`);
  assert.equal(working(), true);
});

test("a transcript root that cannot be read throws: not knowing whether anyone works is never 'nobody works'", () => {
  const fakeHome = home();
  assert.throws(() => areSessionsWorking({ roots: [{ dir: join(fakeHome.dir, "no-such-root"), depth: 1 }], now: NOW }));
  assert.equal(areSessionsWorking({ roots: [{ dir: join(fakeHome.dir, "no-such-root"), depth: 1, optional: true }], now: NOW }), false);
});
