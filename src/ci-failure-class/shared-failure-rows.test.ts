import assert from "node:assert/strict";
import { test } from "node:test";
import { markerOf } from "./shared-failure-rows.ts";

test("the marker of a key stays the one that rows on the tracker carry, for an emoji in the key too", () => {
  assert.match(markerOf("check\u{1F600}step"), /:c3107881 -->$/);
  assert.match(markerOf("check step"), /:[0-9a-f]{8} -->$/);
  assert.notEqual(markerOf("check step"), markerOf("check stop"));
});
