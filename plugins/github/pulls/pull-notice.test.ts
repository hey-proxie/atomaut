import assert from "node:assert/strict";
import { test } from "node:test";

import { setPullNoticeAsync } from "./pull-notice.ts";
import type { PullComment } from "./pull-notice.types.ts";

const URL = "https://github.com/a11ign/agent-org/pull/1851";
const NOTICE = { marker: "<!-- board-hold -->", body: "<!-- board-hold -->\nHeld by the board." };

/** The calls the notice makes on a pull request with `comments`. */
async function callsOver(comments: readonly PullComment[]): Promise<string[][]> {
  const calls: string[][] = [];
  await setPullNoticeAsync(URL, NOTICE, async (arguments_) => {
    calls.push(arguments_);
    return arguments_[0] === "pr" ? JSON.stringify({ comments }) : "";
  });
  return calls;
}

/** A comment of `id` that reads `body`, by the asking account unless `over` says another wrote it. */
const comment = (id: string, body: string, over: Partial<PullComment> = {}): PullComment => ({ id, body, viewerDidAuthor: true, ...over });

const noComments = async () => JSON.stringify({ comments: [] });

/** A `gh`, asked `arguments_`, that reads no comments and refuses every write. */
async function refusing(arguments_: string[]): Promise<string> {
  if (arguments_[0] === "pr") return noComments();
  throw new Error("gh: Forbidden (HTTP 403)");
}

test("HEY-679: with no notice of its own the account posts one, whatever others wrote", async () => {
  const calls = await callsOver([comment("a", "hello"), comment("b", NOTICE.marker, { viewerDidAuthor: false })]);
  assert.deepEqual(calls, [["pr", "view", URL, "--json", "comments"], ["api", "-X", "POST", "repos/a11ign/agent-org/issues/1851/comments", "-f", `body=${NOTICE.body}`]]);
});

test("HEY-679: its newest notice is edited in place, and one that reads the same is left alone", async () => {
  const calls = await callsOver([comment("old", `${NOTICE.marker}\nfirst`), comment("new", `${NOTICE.marker}\nsecond`)]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].slice(0, 3), ["api", "graphql", "-f"]);
  assert.match(calls[1][3], /updateIssueComment/);
  assert.deepEqual(calls[1].slice(4), ["-f", "id=new", "-f", `body=${NOTICE.body}`]);
  const same = await callsOver([comment("same", NOTICE.body)]);
  assert.equal(same.length, 1);
});

test("HEY-679: an address that is no pull request is refused, and a refused post says GitHub's words", async () => {
  await assert.rejects(() => setPullNoticeAsync(URL, NOTICE, refusing), { message: "gh: Forbidden (HTTP 403)" });
  await assert.rejects(() => setPullNoticeAsync("not a pull request", NOTICE, noComments), /is not a GitHub pull request address/);
});
