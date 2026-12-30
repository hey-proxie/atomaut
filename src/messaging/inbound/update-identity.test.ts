import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CHAIRMAN, FIVE, message, update } from "../inbound-fixture.ts";
import { DROP_REASON } from "./drop-reason.ts";
import { acceptUpdate } from "./update-identity.ts";

/** Asserts that `input`, the case called `name`, is refused for `expected`, and returns the reason given. */
function assertDroppedFor(name: string, input: unknown, expected: string) {
  const result = acceptUpdate(input, { chairman: CHAIRMAN });
  assert.equal(result.ok, false, `${name} was accepted`);
  assert.equal(!result.ok && result.reason, expected, name);
  return !result.ok && result.reason;
}

describe("identity (done-when 1)", () => {
  test("the five cases each DROP, and each with a reason of its own", () => {
    const reasons = new Set();
    for (const [name, input, expected] of FIVE) reasons.add(assertDroppedFor(name, input, expected));
    assert.equal(reasons.size, FIVE.length, "five distinct reasons");
  });

  test("the rest of the update types, and the odd shapes, are dropped with a reason and never throw", () => {
    const cases = ([
      [{ update_id: 40, inline_query: { id: "q", from: { id: CHAIRMAN.userId }, query: "x" } }, DROP_REASON.unsupportedType],
      [{ update_id: 41, my_chat_member: {} }, DROP_REASON.unsupportedType],
      [{ update_id: 42, message: message(), edited_message: message() }, DROP_REASON.malformed],
      [{ update_id: 43 }, DROP_REASON.malformed],
      [{ update_id: 44, message: "text" }, DROP_REASON.malformed],
      [null, DROP_REASON.malformed],
      ["a string", DROP_REASON.malformed],
      [update(45, { from: undefined }), DROP_REASON.noSender],
      [update(46, { from: { id: "4242" } }), DROP_REASON.noSender],
      [update(47, { chat: { id: 77, type: "private" } }), DROP_REASON.wrongChat],
      [update(48, { text: undefined, photo: [{}] }), DROP_REASON.notText],
      [update(49, { text: "" }), DROP_REASON.notText],
    ]);
    for (const [input, expected] of cases) {
      const result = acceptUpdate(input, { chairman: CHAIRMAN });
      assert.equal(!result.ok && result.reason, expected, JSON.stringify(input)?.slice(0, 60));
    }
  });
});
