import assert from "node:assert/strict";
import { test } from "node:test";

import { everyItemShaped, NotAnObjectError, onlyShapedItems, requireShaped } from "./shaped.ts";

test("a list that feeds a figure is read whole: an item that is no object is refused by the list's name and its position", () => {
  assert.deepEqual(everyItemShaped([{ number: 1 }, { number: 2 }], "the merged pull requests of o/r"), [{ number: 1 }, { number: 2 }]);
  for (const item of [null, undefined, 3, "text", []]) {
    assert.throws(() => everyItemShaped([{ number: 1 }, item], "the merged pull requests of o/r"),
      (error: unknown) => error instanceof NotAnObjectError && error.name === "NotAnObjectError" && error.message.startsWith("position 1 of the merged pull requests of o/r holds no object"), String(item));
  }
});

test("a single value that is no object is refused by name, and a list searched for one item skips it", () => {
  assert.throws(() => requireShaped(null, "the reply of gh api repos/o/r/issues/1"), /^NotAnObjectError: the reply of gh api repos\/o\/r\/issues\/1 holds no object \(null\)/);
  assert.deepEqual(onlyShapedItems([null, { name: "a" }, 1]), [{ name: "a" }]);
});
