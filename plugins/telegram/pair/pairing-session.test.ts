import assert from "node:assert/strict";
import { test } from "node:test";

import type { MessageOptions } from "../pair.types.ts";
import { createPairingSession, generateCode, PAIRING_TTL_MS, REFUSAL } from "./pairing-session.ts";

const CODE = "K7M2QX9P4A";
const START = Date.parse("2026-10-02T10:00:00Z");

/** The update `updateId` carrying `text` from one person's private chat, as `getUpdates` returns it. */
function message({ text, updateId }: MessageOptions) {
  return { update_id: updateId, message: { message_id: updateId, from: { id: 11, is_bot: false }, chat: { id: 11, type: "private" }, text } };
}

test("an expired session refuses BEFORE comparing the code: a late guess learns 'expired', never 'wrong'", () => {
  let at = START;
  const session = createPairingSession({ code: CODE, now: () => at });
  at += PAIRING_TTL_MS;
  const verdict = session.attempt(message({ text: "/pair NOTTHECODE", updateId: 1 }));
  assert.deepEqual(verdict, { outcome: "refused", reason: REFUSAL.expired });
  const rightOne = createPairingSession({ code: CODE, now: () => at });
  at += PAIRING_TTL_MS - 1;
  assert.equal(rightOne.attempt(message({ text: `/pair ${CODE}`, updateId: 2 })).outcome, "paired", "the code was refused one millisecond before it expires");
});

test("the /pair@botname form works, a trailing space is allowed, and the code must match whole (a prefix or a longer string is wrong)", () => {
  const outcomeOf = (text: string) => {
    const session = createPairingSession({ code: CODE, now: () => START });
    return session.attempt(message({ text, updateId: 1 })).outcome;
  };
  assert.equal(outcomeOf(`/pair@my_bot ${CODE} `), "paired");
  assert.equal(outcomeOf(`/pair ${CODE.slice(0, -1)}`), "refused");
  assert.equal(outcomeOf(`/pair ${CODE}Z`), "refused");
  assert.equal(outcomeOf(`/pair ${CODE.toLowerCase()}`), "refused");
});

test("a code is ten characters from an alphabet without look-alikes, and two codes differ", () => {
  const codes = Array.from({ length: 50 }, () => generateCode());
  for (const code of codes) assert.match(code, /^[2-9A-HJKMNP-Z]{10}$/);
  assert.ok(new Set(codes).size > 45, "codes repeat");
  assert.ok(!/[01OIL]/.test(codes.join("")));
});

test("a session refuses an empty code, so 'every guess matches' cannot be configured", () => {
  assert.throws(() => createPairingSession({ code: "", now: () => START }), /non-empty/);
});
