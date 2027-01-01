import assert from "node:assert/strict";
import { test } from "node:test";

import { requestOf } from "./stage-request.ts";

const REQUEST = {
  version: 1, ticket: { key: "W-1", title: "t", description: "d", branch: "b" }, step: null, repository: "widgets", clone: "/clone", base: "main",
  folder: "/folder", attachments: ["/file"], model: "opus", effort: "high",
};

test("HEY-641: a stage request is read field by field, and a wrong one is refused by its name", () => {
  assert.deepEqual(requestOf(REQUEST, "r"), REQUEST);
  const wrong: readonly (readonly [object, RegExp])[] = [
    [{ version: 2 }, /version/], [{ step: 0 }, /step/], [{ repository: ".." }, /repository/], [{ repository: "a/b" }, /repository/], [{ clone: "clone" }, /clone/],
    [{ folder: "" }, /folder/], [{ attachments: ["file"] }, /attachments/], [{ extra: 1 }, /unknown field, extra/], [{ ticket: { ...REQUEST.ticket, key: "../x" } }, /key/],
  ];
  for (const [change, refusal] of wrong) assert.throws(() => requestOf({ ...REQUEST, ...change }, "r"), refusal, JSON.stringify(change));
});
