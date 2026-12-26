// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the rule over checks handed to it: nothing is read or started
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Checked } from "../../plugins/health-read.types.ts";
import { holdLate, lateStateOf, unreadByPlugin, unreadSecretWords } from "./late-checks.ts";
import type { Held } from "./plugins-api.types.ts";

const FAILURE = { why: "its checks did not finish within 10 seconds", fix: "run atomaut doctor to see them" };
const LATE_MESSAGING: Checked = { checks: {}, messagingFailure: FAILURE, late: [{ name: "messaging", row: null }] };
const TELEGRAM_ON = { provider: "telegram", enabled: true, settings: {} } as const;
const TELEGRAM_OFF = { ...TELEGRAM_ON, enabled: false } as const;

test("HEY-442: the board's late messaging check, a failure and no row, is taken off at the first miss and kept at the second", () => {
  const state = lateStateOf();
  const rules = { limitMs: 10_000, rerunMs: 60_000, reads: { missed: () => {}, answered: () => {} } };
  const first = holdLate(state, LATE_MESSAGING, rules);
  assert.deepEqual([first.checked.messagingFailure, first.unread], [null, ["messaging"]]);
  const second = holdLate(state, LATE_MESSAGING, rules);
  assert.deepEqual([second.checked.messagingFailure, second.unread], [FAILURE, []]);
});

test("HEY-442: a late messaging check is the unread mark of the messaging plugin the project enables, and of none when it enables none", () => {
  const sentence = "Not read yet: its checks did not finish within 10 seconds. They run again within a minute.";
  assert.deepEqual(unreadByPlugin(["messaging", "linear"], TELEGRAM_ON, 10_000), { telegram: sentence, linear: sentence });
  assert.deepEqual(unreadByPlugin(["messaging"], TELEGRAM_OFF, 10_000), {});
});

test("HEY-442: a saved secret's banner speaks of its own plugin only", () => {
  const held: Held = { checked: LATE_MESSAGING, unread: ["messaging"], at: 0, text: null, asks: 0 };
  const read = { messaging: TELEGRAM_ON, limitMs: 10_000 };
  assert.equal(unreadSecretWords(held, { ...read, plugin: "telegram" }), "telegram's check is not read yet: it did not finish within 10 seconds, and runs again within a minute.");
  assert.equal(unreadSecretWords(held, { ...read, plugin: "linear" }), null);
});
