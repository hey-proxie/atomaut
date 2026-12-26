// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every store here is a fixture in a temporary directory; nothing runs `gh`
import assert from "node:assert/strict";
import { appendFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { newestTurnAt } from "./freshness-program.ts";
import type { NoteRecord, ParseSeen, RestoreParse, RunWatched } from "./freshness-store-reads.types.ts";
import { readStore } from "../store.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { MINUTE, NOW, turn, other, writeStore, home } from "./freshness-fixture.ts";

afterEach(() => forgetActivation());

test("the newest turn is read from the tail: newest by `at` and not by position, past a long run of other events, ignoring a line being written", () => {
  const fakeHome = home();
  const filler = Array.from({ length: 12000 }, (_, i) => other(`g${i}`, NOW - 90 * MINUTE + i));
  writeStore(fakeHome.storePath, [turn("old", NOW - 40 * MINUTE), turn("new", NOW - 5 * MINUTE), turn("earlier-but-later-on-the-file", NOW - 30 * MINUTE), ...filler]);
  appendFileSync(fakeHome.storePath, other("pad", NOW).padEnd(1_200_000, " ") + "\n");
  assert.ok(statSync(fakeHome.storePath).size > 1024 * 1024 + Buffer.byteLength(filler.join("\n")), "POSITIVE CONTROL: the newest turn is beyond the first 1 MiB window, so the window grew to find it");
  assert.equal(newestTurnAt(fakeHome.storePath), NOW - 5 * MINUTE);
  appendFileSync(fakeHome.storePath, `{"id":"half","kind":"turn","at":${NOW}`);
  assert.equal(newestTurnAt(fakeHome.storePath), NOW - 5 * MINUTE, "an unparseable last line is not a turn");
});

const TWO_DAYS = 2 * 24 * 60 * MINUTE;
const FIRST_WINDOW = 1024 * 1024;
const oldTurns = () => Array.from({ length: 30000 }, (_, i) => turn(`old${i}`, NOW - TWO_DAYS + i));

test("COLD START (a11ign/agent-org#709): a turn one minute old on the FIRST line and more than a window of two-day-old turns last is NOT stale, and the one-minute-old turn is returned", () => {
  const fakeHome = home();
  fakeHome.touch(6 * MINUTE);
  writeStore(fakeHome.storePath, [turn("fresh", NOW - MINUTE), ...oldTurns()]);
  assert.ok(statSync(fakeHome.storePath).size > 1.2 * FIRST_WINDOW, "the cold-start shape: the old turns alone fill more than the first window");
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), NOW - MINUTE);
  const reading = fakeHome.read();
  assert.deepEqual([reading.newestTurnAt, reading.ageMs, reading.working, reading.stale], [NOW - MINUTE, MINUTE, true, false]);
});

test("COLD START: a recent turn early, a run of non-turn lines over several windows, and an OLD turn last (the first tail window holds only the old turn) is read to the recent turn", () => {
  const fakeHome = home();
  const gh = Array.from({ length: 70000 }, (_, i) => other(`g${i}`, NOW - TWO_DAYS + i));
  writeStore(fakeHome.storePath, [turn("fresh", NOW - 3 * MINUTE), ...gh, turn("last-and-old", NOW - TWO_DAYS)]);
  assert.ok(statSync(fakeHome.storePath).size > 3 * FIRST_WINDOW, "the recent turn is beyond the first three windows");
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), NOW - 3 * MINUTE);
});

test("COLD START: the window edge falls INSIDE the line that holds the recent turn, and a line spanning two chunks is read whole", () => {
  const fakeHome = home();
  const fresh = turn("fresh", NOW - MINUTE);
  const tail = turn("old", NOW - TWO_DAYS).padEnd(FIRST_WINDOW - 10 - 1, " ");
  writeStore(fakeHome.storePath, [turn("before", NOW - TWO_DAYS - MINUTE), fresh, tail]);
  const edge = statSync(fakeHome.storePath).size - FIRST_WINDOW;
  const freshStarts = Buffer.byteLength(`${turn("before", NOW - TWO_DAYS - MINUTE)}\n`);
  assert.ok(edge > freshStarts && edge < freshStarts + Buffer.byteLength(fresh), "the first window begins in the middle of the recent turn's line");
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), NOW - MINUTE);
});

test("POSITIVE CONTROL: a store whose every turn is two days old reads stale while a message is owed a turn, and returns the newest of them wherever on the file it is", () => {
  const fakeHome = home();
  fakeHome.touch(11 * MINUTE);
  writeStore(fakeHome.storePath, [turn("newest-of-old", NOW - TWO_DAYS + 60 * MINUTE), ...oldTurns()]);
  assert.ok(statSync(fakeHome.storePath).size > 1.2 * FIRST_WINDOW);
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), NOW - TWO_DAYS + 60 * MINUTE, "the whole file is read before an old reading is given as the answer");
  const reading = fakeHome.read();
  assert.deepEqual([reading.ageMs, reading.stale], [TWO_DAYS - 60 * MINUTE, true]);
  fakeHome.touch(60 * MINUTE);
  assert.equal(fakeHome.read().stale, false, "old with nothing owed is still not stale");
});

test("a store of more than a window with no `turn` at all still returns null, and is stale while a message is owed a turn", () => {
  const fakeHome = home();
  fakeHome.touch(11 * MINUTE);
  writeStore(fakeHome.storePath, Array.from({ length: 30000 }, (_, i) => other(`g${i}`, NOW - i)));
  assert.ok(statSync(fakeHome.storePath).size > 1.2 * FIRST_WINDOW);
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), null);
  const reading = fakeHome.read();
  assert.deepEqual([reading.newestTurnAt, reading.ageMs, reading.stale], [null, null, true]);
  writeFileSync(fakeHome.storePath, "");
  assert.equal(newestTurnAt(fakeHome.storePath, NOW), null, "an empty store holds no turn");
});

test("readStore streams in chunks: lines spanning chunk edges, multibyte text, the last copy of an id, and an unterminated last line read as the whole read does", () => {
  const fakeHome = home();
  const lines = [
    JSON.stringify({ id: "a", kind: "turn", at: 1, note: "日本語 — café" }),
    JSON.stringify({ id: "b", kind: "turn", at: 2 }),
    JSON.stringify({ id: "a", kind: "turn", at: 3, note: "the later copy of a" }),
    "",
    JSON.stringify({ id: "c", kind: "gh_call", at: 4, note: "x".repeat(300) }),
  ];
  writeFileSync(fakeHome.storePath, `${lines.join("\n")}\n${JSON.stringify({ id: "d", kind: "turn", at: 5 })}`);
  const whole = readStore(fakeHome.storePath);
  assert.deepEqual(whole.map((event) => event.id), ["b", "a", "c", "d"], "the last copy of an id wins, in the order the last copies sit");
  assert.equal((whole.find((event) => event.id === "a") as unknown as NoteRecord).note, "the later copy of a");
  for (const chunkBytes of [1, 2, 3, 7, 64, 301]) assert.deepEqual(readStore(fakeHome.storePath, chunkBytes), whole, `chunk of ${chunkBytes} bytes`);
  assert.deepEqual(readStore(join(fakeHome.dir, "absent.ndjson")), []);
});

/** Runs `run` with a `JSON.parse` that hands every text it is given to `seen`. */
function watchingParses(seen: ParseSeen, run: RunWatched): void {
  const restore = watchParses(seen);
  try {
    run();
  } finally {
    restore();
  }
}

function watchParses(seen: ParseSeen): RestoreParse {
  const { parse } = JSON;
  JSON.parse = (text, reviver) => {
    seen(text);
    return parse(text, reviver);
  };
  return () => void (JSON.parse = parse);
}

test("HEY-403: the newlines a correction leaves are not parsed, since each would cost a thrown exception", () => {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("new", NOW - 5 * MINUTE)]);
  appendFileSync(fakeHome.storePath, "\n".repeat(1000));
  const parsed: string[] = [];
  watchingParses((text) => { parsed.push(text); }, () => assert.equal(newestTurnAt(fakeHome.storePath, NOW), NOW - 5 * MINUTE));
  assert.equal(parsed.filter((text) => text === "").length, 0);
});
