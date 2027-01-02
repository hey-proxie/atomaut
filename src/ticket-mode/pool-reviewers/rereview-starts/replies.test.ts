import assert from "node:assert/strict";
import { test } from "node:test";

import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { repliesToQuote } from "./replies.ts";

const URL = "https://github.com/o/r/pull/1";

test("HEY-679: a re-review quotes the worker's replies, never a comment the board posted by itself", async () => {
  await loadReviewerGate();
  const said = ["Fixed the guard.", "<!-- board-hold -->\nHeld by the board since 14:04Z.", "rereview: still not convinced at `abc`"];
  const readReplies = async () => said.map((text, index) => ({ author: "bot", at: index + 1, url: `${URL}#c${index}`, text }));
  const context = { codeHost: { readReplies }, ownLogin: { value: "bot" }, repliesUnread: new Set<string>(), missedReads: new Map(), answeredReads: new Map() };
  const quoted = await repliesToQuote({ ctx: context, url: URL, state: { head: "h" } } as unknown as ReviewedHead, 0);
  assert.deepEqual(quoted?.map(({ text }) => text), ["Fixed the guard."]);
});
