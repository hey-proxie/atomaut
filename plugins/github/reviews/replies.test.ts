// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `readReplies` is handed snapshots that answer from a table; nothing here spawns `gh` or needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotsHolding, snapshotsOf } from "../pulls/pull-snapshot-fixture.ts";
import { readReplies } from "./replies.ts";
import type { ReplyNodeOptions } from "./replies.types.ts";

const URL = "https://github.com/netboxlabs/nbl-ui-netbox/pull/806";
const at = (minute: number) => `2026-10-16T12:${String(minute).padStart(2, "0")}:00Z`;
const ms = (minute: number) => Date.parse(at(minute));
const WORKER = "worker-bot";
const BLANK_TEXT = " ".repeat(3);
const request = { since: ms(10), authors: [WORKER, "chairman"] };

/** Snapshots that hold `pull` as the pull request, as `run`, which the read is handed. */
function answering(pull: Record<string, unknown>) {
  return { run: snapshotsHolding(pull) };
}
const node = (login: string, minute: number, { body, extra = {} }: ReplyNodeOptions) =>
  ({ author: { login }, createdAt: at(minute), submittedAt: at(minute), body, url: `${URL}#note-${minute}`, ...extra });
const bot = (login: string, minute: number, body: string) => node(login, minute, { body, extra: { author: { login, __typename: "Bot" } } });
const person = (login: string, minute: number, body: string) => node(login, minute, { body, extra: { author: { login, __typename: "User" } } });
const pullOf = ({ reviews = [] as unknown[], comments = [] as unknown[], threads = [] as unknown[] } = {}) =>
  ({ reviews: { nodes: reviews }, comments: { nodes: comments }, reviewThreads: { nodes: threads.map((c) => ({ comments: { nodes: [c] } })) } });

test("a conversation comment, a review that is only a comment and a review-thread comment, each posted after the time by a named account, are the replies, oldest first", async () => {
  const { run } = answering(pullOf({
    reviews: [node(WORKER, 30, { body: "from a review", extra: { state: "COMMENTED" } })],
    comments: [node(WORKER, 20, { body: "from the conversation" }), node("chairman", 40, { body: "from the chairman" })],
    threads: [node(WORKER, 25, { body: "from a thread" })],
  }));
  assert.deepEqual(await readReplies(URL, request, run), [
    { author: WORKER, at: ms(20), url: `${URL}#note-20`, text: "from the conversation" },
    { author: WORKER, at: ms(25), url: `${URL}#note-25`, text: "from a thread" },
    { author: WORKER, at: ms(30), url: `${URL}#note-30`, text: "from a review" },
    { author: "chairman", at: ms(40), url: `${URL}#note-40`, text: "from the chairman" },
  ]);
  assert.deepEqual(run.reads.pulls, [["netboxlabs/nbl-ui-netbox", 806]], "the pull request is read once, from the snapshot of its repository");
});

test("a reply posted at or before the time, by an account not named, with no text, or a review that is a verdict is not a reply", async () => {
  const { run } = answering(pullOf({
    reviews: [node(WORKER, 30, { body: "an approval", extra: { state: "APPROVED" } }), node(WORKER, 31, { body: "a block", extra: { state: "CHANGES_REQUESTED" } }), node(WORKER, 32, { body: "", extra: { state: "COMMENTED" } })],
    comments: [node(WORKER, 10, { body: "at the time" }), node(WORKER, 5, { body: "before it" }), node("stranger", 20, { body: "from a stranger" }), node(WORKER, 21, { body: BLANK_TEXT })],
    threads: [node("a11ign-reviewer", 22, { body: "the reviewer's own inline comment" })],
  }));
  assert.deepEqual(await readReplies(URL, request, run), []);
});

test("a read GitHub does not answer is null, never no replies", async () => {
  assert.equal(await readReplies(URL, request, snapshotsOf({})), null, "a repository the snapshots cannot read");
  const notAPull = snapshotsHolding(pullOf());
  assert.equal(await readReplies("https://example.com/not-a-pull", request, notAPull), null, "an address that is not a pull request");
  assert.equal(await readReplies(URL, request, snapshotsOf({ "netboxlabs/nbl-ui-netbox": [] })), null, "a pull request the repository does not have");
});

test("A11-156: logins are compared as GitHub does, without regard to case", async () => {
  const { run } = answering(pullOf({ comments: [node("Worker-Bot", 20, { body: "mixed case" })] }));
  const replies = await readReplies(URL, request, run);
  assert.deepEqual(replies?.map(({ author }) => author), ["Worker-Bot"]);
});

test("A11-235: an app named as `gh api user` spells it, with `[bot]`, matches the Bot GraphQL answers without it; a person with the bare name, and a stranger's bot, do not", async () => {
  const { run } = answering(pullOf({ comments: [bot("a11ign-workers", 20, "from the workers' app"), person("a11ign-workers", 21, "from a person with the bare name"), bot("a-stranger", 22, "from another app")] }));
  const replies = await readReplies(URL, { since: ms(10), authors: ["a11ign-workers[bot]", "chairman"] }, run);
  assert.deepEqual(replies?.map(({ author, text }) => [author, text]), [["a11ign-workers", "from the workers' app"]]);
});

test("A11-235: the `[bot]` suffix is also removed from GraphQL's side and the case is ignored, and a plain named login still needs the exact login", async () => {
  const { run } = answering(pullOf({ comments: [node("A11ign-Workers[bot]", 20, { body: "spelled as REST does" }), node("worker-bot", 21, { body: "a plain login" })] }));
  const replies = await readReplies(URL, { since: ms(10), authors: ["a11ign-workers[BOT]", "worker-bot"] }, run);
  assert.deepEqual(replies?.map(({ text }) => text), ["spelled as REST does", "a plain login"]);
  const { run: other } = answering(pullOf({ comments: [node("worker-bot[bot]", 20, { body: "an app named like a person" })] }));
  assert.deepEqual(await readReplies(URL, { since: ms(10), authors: ["worker-bot"] }, other), [], "a plain login names a person, not an app");
});
