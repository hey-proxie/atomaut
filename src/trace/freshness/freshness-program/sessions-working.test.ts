import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { bookkeeping, home, message, MINUTE, NOW, setMtime } from "../freshness-fixture.ts";
import { areSessionsWorking, newestMessageAt } from "./sessions-working.ts";
import { transcriptRoots } from "./transcript-roots.ts";

afterEach(() => forgetActivation());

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
