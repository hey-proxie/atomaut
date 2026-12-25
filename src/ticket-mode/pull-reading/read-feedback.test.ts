/**
 * Every read that reaches the board names the reviewer's accounts and the host file's review comments. A read that left the comments out would lose the card's clause for them without a word.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: a recording code host in, the arguments it was read with out
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost, fakePullUrl, type FakePull } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readFeedbackOf } from "./read-feedback.ts";

test("readFeedbackOf reads with the accounts to ignore and the review comments the host file names", async () => {
  const calls: unknown[][] = [];
  const reviewComments = [{ author: "ci-bot", startsWith: "Review finished" }];
  const ctx = {
    codeHost: { readPullFeedback: async (...args: unknown[]) => { calls.push(args); return null; } },
    feedbackIgnores: ["reviewer-bot"],
    settings: { reviewComments },
  } as unknown as Pick<PoolContext, "codeHost" | "feedbackIgnores" | "settings">;
  assert.equal(await readFeedbackOf(ctx, "https://github.com/example/app/pull/1", "worker-bot"), null);
  assert.deepEqual(calls, [["https://github.com/example/app/pull/1", "worker-bot", { alsoIgnore: ["reviewer-bot"], reviewComments }]]);
});

const PULL = fakePullUrl("example/app", 1);
const NOTICE = "**Mutation (non-blocking): 7 survivors.**";
const iso = (at: number): string => new Date(at).toISOString();
const reply = (author: string, at: number, text: string) => ({ author, at, text, url: `${PULL}#${at}` });
const reviewOf = (author: string, state: string, at: number) => ({ author, state, at: iso(at), commit: "head", body: "", url: `${PULL}#r${at}` });

/**
 * `feedbackAt` and `authors` as read from a pull request seeded with `seed`, whose newest feedback is at 3000 by ci and carol.
 * @param seed the pull request's fields to override in the fake code host
 */
async function filtered(seed: Partial<FakePull>): Promise<{ feedbackAt: number | null | undefined; authors: readonly string[] | undefined }> {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull("example/app", 1, { feedback: { feedbackAt: 3000, authors: ["ci", "carol"] }, ...seed });
  const read = await readFeedbackOf({ codeHost: host, feedbackIgnores: [], settings: {} } as unknown as Parameters<typeof readFeedbackOf>[0], PULL, "worker-bot");
  return { feedbackAt: read?.feedbackAt, authors: read?.authors };
}

test("HEY-327: a notice alone is no feedback", async () => {
  assert.deepEqual(await filtered({ replies: [reply("ci", 3000, NOTICE)] }), { feedbackAt: null, authors: [] });
});

test("HEY-327: a notice over a person's older comment gives that comment's time and author", async () => {
  assert.deepEqual(await filtered({ replies: [reply("carol", 1000, "Rename this."), reply("ci", 3000, NOTICE)] }), { feedbackAt: 1000, authors: ["carol"] });
});

test("HEY-327: a notice over an older review with no text, or one that requests changes, gives that review's time", async () => {
  for (const state of ["COMMENTED", "CHANGES_REQUESTED"]) {
    const record = { reviews: [reviewOf("carol", state, 2000)] };
    assert.deepEqual(await filtered({ replies: [reply("ci", 3000, NOTICE)], record }), { feedbackAt: 2000, authors: ["carol"] }, state);
  }
});

test("HEY-327: an inline comment counts unless it is a notice", async () => {
  const comment = (author: string, at: number, body: string) => ({ author, at: iso(at), body, path: "a.ts", line: 1, url: `${PULL}#c${at}`, resolved: false });
  const record = { inlineComments: [comment("carol", 2000, "Rename this."), comment("carol", 2500, "nit (non-blocking): spacing")] };
  assert.deepEqual(await filtered({ replies: [reply("ci", 3000, NOTICE)], record }), { feedbackAt: 2000, authors: ["carol"] });
});

test("HEY-327: a failed read, a record that cannot be read and a newest comment that asks for something change nothing", async () => {
  const unchanged = { feedbackAt: 3000, authors: ["ci", "carol"] };
  assert.deepEqual(await filtered({ replies: [reply("ci", 3000, NOTICE)], record: null }), unchanged);
  assert.deepEqual(await filtered({ replies: [reply("carol", 3000, "Rename this.")] }), unchanged);
  const host = createFakeCodeHost("worker-bot");
  host.seedPull("example/app", 1, { feedback: unchanged });
  host.readReplies = async () => { throw new Error("rate limited"); };
  const read = await readFeedbackOf({ codeHost: host, feedbackIgnores: [], settings: {} } as unknown as Parameters<typeof readFeedbackOf>[0], PULL, "worker-bot");
  assert.equal(read?.feedbackAt, 3000);
});
