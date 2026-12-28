import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { LIMIT_UNREADABLE_HOLD_MS, limitResetAt } from "../../accounts/account-limit-message.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { sessionAllowance, unavailableReason } from "../../ticket-mode/seat-prompt/seat-allowance.ts";
import { agentGet, homeWith, HOUR, say, scratch } from "./wake-limited-session.test.support.ts";
import type { AllowanceOver } from "./wake-limited-session.types.ts";
const OTHER = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const WRITTEN = Date.parse("2026-09-23T21:58:11.993Z");
const SHORT = "You've hit your weekly limit · resets 8am (Europe/London)";
const RESETS = Date.parse("2026-09-24T07:00:00Z");
const at = (iso: string) => Date.parse(iso);

test("limitResetAt reads BOTH measured forms to the instant the allowance returns", () => {
  assert.equal(limitResetAt(SHORT, WRITTEN), RESETS, "short form, written at 22:58 London: the NEXT 8am");
  assert.equal(limitResetAt(SHORT, at("2026-09-24T02:00:00Z")), RESETS, "written before that day's 8am: the same day's");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Sep 17, 8am (Europe/London)", at("2026-09-13T20:00:00Z")),
    at("2026-09-17T07:00:00Z"), "the dated form, from the Sep 17 outage");
  assert.equal(limitResetAt(SHORT, at("2026-12-10T22:00:00Z")), at("2026-12-11T08:00:00Z"), "in winter London is UTC");
  assert.equal(limitResetAt("You've hit your weekly limit · resets 3:30pm (America/New_York)", at("2026-09-24T10:00:00Z")),
    at("2026-09-24T19:30:00Z"), "another zone, and minutes");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Jan 2, 8am (Europe/London)", at("2026-12-30T12:00:00Z")),
    at("2027-01-02T08:00:00Z"), "a month name that has already passed this year is next year's");
});

test("limitResetAt says null for what is not a reading, and never a wrong instant", () => {
  assert.equal(limitResetAt("resets 8am (Europe/London)", WRITTEN), null, "not the limit sentence");
  assert.equal(limitResetAt(`Here is the message: "${SHORT}" and then more`, WRITTEN), null, "a QUOTED sentence is not one");
  assert.equal(limitResetAt("You've hit your weekly limit · resets 13am (Europe/London)", WRITTEN), null, "an hour that is not one");
  assert.equal(limitResetAt("You've hit your weekly limit · resets Foo 17, 8am (Europe/London)", WRITTEN), null);
  assert.equal(limitResetAt("You've hit your weekly limit · resets 8am (Mars/Olympus)", WRITTEN), null, "a zone the host does not know");
});

function allowance(lines: string[], now: number, over: AllowanceOver = {}) {
  return scratch((directory) => {
    const home = homeWith(directory, lines, over.id);
    const get = over.get ?? agentGet("worker-capture");
    const run = () => { if (Error.isError(get)) throw get; return get; };
    return sessionAllowance("worker-capture", { run, home, now });
  });
}

test("a session whose LAST word is the limit message is limited, until the reset", () => {
  const lines = [say({ role: "user", text: "do the row", at: WRITTEN - 1000 }), say({ role: "assistant", text: SHORT, at: WRITTEN })];
  const during = allowance(lines, WRITTEN + 3 * HOUR);
  assert.deepEqual(during, { state: "limited", until: RESETS, text: SHORT }, "POSITIVE CONTROL for every `clear` below");
  assert.equal(allowance(lines, RESETS).state, "clear", "AT the reset it is no longer limited: the message on screen is stale");
  assert.equal(allowance(lines, RESETS + HOUR).state, "clear");
});

test("anything said AFTER the message means the session answered, with no clock needed", () => {
  const limited = [say({ role: "assistant", text: SHORT, at: WRITTEN })];
  assert.equal(allowance([...limited, say({ role: "assistant", text: "Row #2253 claimed.", at: WRITTEN + 1000 })], WRITTEN + 2000).state, "clear");
  assert.equal(allowance([...limited, say({ role: "user", text: "hello?", at: WRITTEN + 1000 })], WRITTEN + 2000).state, "clear",
    "a prompt in flight is a working session, which the status check already refuses");
  assert.equal(allowance([...limited, JSON.stringify({ type: "file-history-snapshot" }),
    say({ role: "assistant", text: "sub-agent chatter", at: WRITTEN + 5, extra: { isSidechain: true } })], WRITTEN + 2000).state, "limited",
    "bookkeeping and sub-agent lines are not the conversation");
});

test("a session QUOTING the sentence is not limited", () => {
  const quoted = say({ role: "assistant", text: `The overnight line was "${SHORT}" and I have fixed it.`, at: WRITTEN });
  assert.equal(allowance([quoted], WRITTEN + HOUR).state, "clear");
  const continued = say({ role: "assistant", text: `${SHORT} -- I will note that on the row and carry on.`, at: WRITTEN });
  assert.equal(allowance([continued], WRITTEN + HOUR).state, "clear", "the sentence with MORE after it is a paragraph, not the message");
  const led = say({ role: "assistant", text: `Note: ${SHORT}`, at: WRITTEN });
  assert.equal(allowance([led], WRITTEN + HOUR).state, "clear", "and with words BEFORE it");
  assert.equal(allowance([say({ role: "assistant", text: SHORT, at: WRITTEN })], WRITTEN + HOUR).state, "limited", "POSITIVE CONTROL: the bare sentence is");
});

test("the last entry is found in a transcript far longer than the tail that is read", () => {
  const filler = Array.from({ length: 400 }, (_, i) => say({ role: "assistant", text: `${"x".repeat(400)} ${i}`, at: WRITTEN - 10_000 + i }));
  assert.ok(filler.join("\n").length > 128 * 1024, "THE CONTROL: the file is bigger than the 64 KiB tail");
  assert.equal(allowance([...filler, say({ role: "assistant", text: SHORT, at: WRITTEN })], WRITTEN + HOUR).state, "limited");
});

test("a matched message with a reset that cannot be read holds the session for an hour, not for ever", () => {
  const odd = "You've hit your weekly limit · resets 8am (Mars/Olympus)";
  const lines = [say({ role: "assistant", text: odd, at: WRITTEN })];
  assert.equal(allowance(lines, WRITTEN + LIMIT_UNREADABLE_HOLD_MS - 1).state, "limited");
  assert.equal(allowance(lines, WRITTEN + LIMIT_UNREADABLE_HOLD_MS).state, "clear");
});

test("CANNOT TELL is never CLEAR: herdr, the id and the JSON that fail are `unknown`, a codex seat and a quiet one are clear", () => {
  const lines = [say({ role: "assistant", text: SHORT, at: WRITTEN })];
  const now = WRITTEN + HOUR;
  assert.equal(allowance(lines, now, { get: new Error("herdr: no such agent") }).state, "unknown");
  assert.equal(allowance(lines, now, { get: "not json" }).state, "unknown");
  assert.equal(allowance(lines, now, { get: agentGet("worker-capture", { agent_session: { value: "../../etc/passwd" } }) }).state, "unknown",
    "and nothing that is not a session id is let into a path");
  assert.equal(allowance(lines, now, { get: agentGet("reviewer-2", { agent: "codex" }) }).state, "clear",
    "a codex reviewer's allowance is another one");
  assert.equal(allowance(lines, now, { id: OTHER }).state, "clear", "no transcript for THIS session id: it has said nothing");
  assert.equal(unavailableReason("worker-capture", { run: () => { throw new Error("no"); }, home: "/nonexistent", now }), null,
    "and `unknown` reaches the deliverer as today's behaviour, not as a refusal");
});

afterEach(() => forgetActivation());
