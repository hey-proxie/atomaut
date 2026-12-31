import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { type CanaryState, emptyCanaryState } from "../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../org-health/org-health.ts";
import { accountLimitFlag, pausedNow, pauseRefusal } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG, accountLimitLogPath, nextLimit, readAccountLimits, tickAccountLimit, UNREADABLE_RECORD, writeAccountLimits } from "./account-limit.ts";
import type { StateDirectoryBody } from "./account-limit.types.ts";
import type { AccountLimit } from "./account-limit-record.types.ts";

/** The account the seats share in these tests; the production key is the home directory, which a test does not depend on. */
const ACCOUNT = "account-a";
const NOW = Date.parse("2026-10-13T09:00:00Z");
const RESET = Date.parse("2026-10-13T11:00:00Z");
const LIMIT: AccountLimit = { limitedUntil: RESET, seenOn: "ceo", text: "You've hit your session limit · resets 11am (UTC)" };

test("entering: a limit seen with no pause holding is said once, and the record holds until its reset", () => {
  const { next, events } = nextLimit(undefined, LIMIT, { now: NOW, account: ACCOUNT });
  assert.deepEqual(next, LIMIT);
  assert.deepEqual(events.map((event) => event.kind), ["enter"]);
  assert.match(events[0].line, /^Claude allowance spent on "ceo" until 2026-10-13T11:00:00\.000Z: Claude work is paused account-wide/);
});

function assertHeldAt(previous: AccountLimit | undefined, at: number): AccountLimit | undefined {
  const step = nextLimit(previous, LIMIT, { now: at, account: ACCOUNT });
  assert.deepEqual(step.events, [], `no line at ${new Date(at).toISOString()}`);
  return step.next;
}

test("holding: the next ticks with the same limit say nothing, and the pause is still there", () => {
  let previous: AccountLimit | undefined = LIMIT;
  for (const at of [NOW + 60_000, NOW + 120_000, RESET - 1]) previous = assertHeldAt(previous, at);
  assert.deepEqual(previous, LIMIT);
});

test("leaving: at its reset, with no limit seen, the pause is said once as ended and its record is dropped", () => {
  const { next, events } = nextLimit(LIMIT, null, { now: RESET, account: ACCOUNT });
  assert.equal(next, undefined);
  assert.deepEqual(events.map((event) => event.kind), ["leave"]);
  assert.deepEqual(nextLimit(undefined, null, { now: RESET + 60_000, account: ACCOUNT }), { next: undefined, events: [] }, "and not said again");
});

test("a session still showing the old message after its reset is not a new limit: the pause is left once", () => {
  const { next, events } = nextLimit(LIMIT, LIMIT, { now: RESET, account: ACCOUNT });
  assert.equal(next, undefined);
  assert.deepEqual(events.map((event) => event.kind), ["leave"]);
});

test("refused again after the reset: the old pause is left and the new one entered, with the new reset time", () => {
  const again: AccountLimit = { limitedUntil: RESET + 3_600_000, seenOn: "worker-7", text: "You've hit your session limit · resets 12pm (UTC)" };
  const { next, events } = nextLimit(LIMIT, again, { now: RESET + 60_000, account: ACCOUNT });
  assert.deepEqual(next, again);
  assert.deepEqual(events.map((event) => event.kind), ["leave", "enter"]);
  assert.match(events[1].line, /until 2026-10-13T12:00:00\.000Z/);
});

test("a newer reset while holding extends the pause silently", () => {
  const later: AccountLimit = { ...LIMIT, limitedUntil: RESET + 1_800_000 };
  const { next, events } = nextLimit(LIMIT, later, { now: NOW, account: ACCOUNT });
  assert.deepEqual(next, later);
  assert.deepEqual(events, []);
});

function withStateDirectory(body: StateDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), "account-limit-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const flagOn = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: true });
const flagOff = (): CanaryState => withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: false });

test("the record is written whole and read back by account; no file is no record, and a file that is not a record is unreadable", () => {
  withStateDirectory((directory) => {
    const path = join(directory, ACCOUNT_LIMIT_FILE);
    assert.deepEqual(readAccountLimits(path), {}, "absent: no record");
    writeAccountLimits(path, { [ACCOUNT]: LIMIT });
    assert.deepEqual(readAccountLimits(path), { [ACCOUNT]: LIMIT });
    assert.equal(readFileSync(path, "utf8").split("\n", 1)[0], "{");
    writeFileSync(path, "not json");
    assert.equal(readAccountLimits(path), null, "malformed: unreadable, which is not the same as no record");
    writeFileSync(path, "[]");
    assert.equal(readAccountLimits(path), null, "an array is not a record");
    writeFileSync(path, JSON.stringify({ [ACCOUNT]: { limitedUntil: "soon" } }));
    assert.equal(readAccountLimits(path), null, "an entry without a numeric reset is not a record");
  });
});

test("the flag is default off: a limited record holds nothing until `gate.accountLimitPause` is on", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "flag off");
    assert.equal(pausedNow(NOW, { dir: directory, state: { flags: {}, samples: [], memo: {} }, account: ACCOUNT }), null, "flag absent");
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), LIMIT, "flag on");
    assert.equal(pausedNow(RESET, { dir: directory, state: flagOn(), account: ACCOUNT }), null, "and it ends by itself at the reset");
  });
});

test("the record is kept per account: another account's pause holds nothing for this one", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { "account-b": LIMIT });
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), null);
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: flagOn(), account: "account-b" }), LIMIT);
  });
});

test("an unreadable record holds Claude work with no end, until the file is repaired or the flag is off", () => {
  withStateDirectory((directory) => {
    const path = join(directory, ACCOUNT_LIMIT_FILE);
    writeFileSync(path, "{ not json");
    const held = pausedNow(RESET + 86_400_000, { dir: directory, state: flagOn(), account: ACCOUNT });
    assert.ok(held !== null, "held, whatever the time");
    assert.equal(held?.seenOn, UNREADABLE_RECORD);
    assert.match(pauseRefusal(held), /account-limit\.json cannot be read/);
    writeFileSync(path, JSON.stringify({ [ACCOUNT]: { limitedUntil: "soon" } }));
    assert.ok(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }) !== null, "a file that is not a record holds too");
    writeAccountLimits(path, {});
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOn(), account: ACCOUNT }), null, "repaired: no limit recorded, so no pause");
    writeFileSync(path, "{ not json");
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "flag off releases it");
  });
});

test("an unknown flag (its canary state cannot be read) is not off: a recorded pause still holds, and a flag read OFF releases it", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    writeFileSync(join(directory, CANARY_STATE_FILE), "{ not json");
    assert.equal(accountLimitFlag(directory), "unknown");
    assert.deepEqual(pausedNow(NOW, { dir: directory, state: undefined, account: ACCOUNT }), LIMIT, "unknown: the recorded pause holds");
    assert.equal(accountLimitFlag(directory, flagOff()), "off");
    assert.equal(pausedNow(NOW, { dir: directory, state: flagOff(), account: ACCOUNT }), null, "read OFF: released");
  });
});

test("the tick says a limit once, writes its record under the account, and an unreadable record holds without being rewritten", () => {
  withStateDirectory((directory) => {
    const said: string[] = [];
    const say = (line: string) => { said.push(line); };
    assert.equal(tickAccountLimit(null, NOW, { say, dir: directory, account: ACCOUNT }), null, "nothing seen, nothing held");
    assert.equal(tickAccountLimit(LIMIT, NOW, { say, dir: directory, account: ACCOUNT })?.limitedUntil, RESET);
    assert.equal(tickAccountLimit(LIMIT, NOW + 60_000, { say, dir: directory, account: ACCOUNT })?.limitedUntil, RESET);
    assert.equal(said.length, 1, "said once, on entering");
    assert.deepEqual(readAccountLimits(join(directory, ACCOUNT_LIMIT_FILE)), { [ACCOUNT]: LIMIT });
    assert.equal(readFileSync(accountLimitLogPath(directory), "utf8").trim().split("\n").length, 1, "logged once");
    writeFileSync(join(directory, ACCOUNT_LIMIT_FILE), "{ not json");
    assert.equal(tickAccountLimit(null, NOW, { say, dir: directory, account: ACCOUNT })?.seenOn, UNREADABLE_RECORD);
    assert.equal(readFileSync(join(directory, ACCOUNT_LIMIT_FILE), "utf8"), "{ not json", "the unreadable file is left as it is");
    assert.equal(said.length, 1, "no line for the unreadable record");
  });
});

test("the pause in the record on disk holds until `limitedUntil`, and is gone at it", () => {
  withStateDirectory((directory) => {
    writeAccountLimits(join(directory, ACCOUNT_LIMIT_FILE), { [ACCOUNT]: LIMIT });
    const pausedAt = (now: number) => pausedNow(now, { dir: directory, state: flagOn(), account: ACCOUNT });
    assert.equal(pausedAt(RESET - 1)?.limitedUntil, LIMIT.limitedUntil, "one millisecond before the reset the account is still paused");
    assert.equal(pausedAt(RESET), null, "at the reset the pause is gone, though the record is still there");
  });
});

/** Every directory the menu tests make, removed when the file is done: the run checks that nothing is left in TMPDIR. */
const madeDirectories: string[] = [];
after(() => { for (const directory of madeDirectories) rmSync(directory, { recursive: true, force: true }); });
