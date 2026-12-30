import assert from "node:assert/strict";
import { test } from "node:test";

import { standingBlockCommit } from "./standing-block.ts";

const isReviewer = (login: string): boolean => login === "a11ign-reviewer";

const review = (state: string, commit: string, at: number) => ({ author: "a11ign-reviewer", state, commit, at });
const opening = (commit: string) => ({ body: `**Review of #7 at \`${commit}\`**` });
const block = (author: string, commit: string, at: number) => ({ author, state: "CHANGES_REQUESTED", commit, at, body: `**Review of #7 at \`${commit}\`**` });
const isBareAppLogin = (login: string): boolean => login.replace(/\[bot\]$/, "") === "a11ign-reviewer";

test("HEY-146: the block a re-review names is the newest of the reviewer's own verdict-shaped blocks, and none when there is none", () => {
  assert.equal(standingBlockCommit([{ ...review("CHANGES_REQUESTED", "old", 1), ...opening("old") }, { ...review("CHANGES_REQUESTED", "new", 2), ...opening("new") }], isReviewer), "new");
  assert.equal(standingBlockCommit([{ ...review("CHANGES_REQUESTED", "hand", 3), body: "please change this" }, { ...review("APPROVED", "ok", 4), ...opening("ok") }], isReviewer), undefined, "a hand-written block and an approval are no verdict block");
  assert.equal(standingBlockCommit([review("CHANGES_REQUESTED", "bare", 1)], isReviewer), undefined, "a review with no body read is not known to be a verdict");
  assert.equal(standingBlockCommit([], isReviewer), undefined);
});

test("HEY-146: another account's newer verdict-shaped block is not the standing block, in either spelling of the App's account", () => {
  assert.equal(standingBlockCommit([block("a11ign-reviewer", "mine", 1), block("someone-else", "theirs", 9)], isReviewer), "mine", "the foreign block is newer and is passed over");
  assert.equal(standingBlockCommit([block("someone-else", "theirs", 9)], isReviewer), undefined);
  assert.equal(standingBlockCommit([block("a11ign-reviewer[bot]", "mine", 1), block("someone-else", "theirs", 9)], isBareAppLogin), "mine");
});
