import assert from "node:assert/strict";
import { test } from "node:test";

import { resultOf } from "../auto-answer.ts";

test("A11-438: the result of a headless claude run is its result text; other output is taken as it is", () => {
  assert.equal(resultOf(String.raw`{"type":"result","result":"{\"answer\":1}"}`), "{\"answer\":1}");
  assert.equal(resultOf("plain words"), "plain words");
});
