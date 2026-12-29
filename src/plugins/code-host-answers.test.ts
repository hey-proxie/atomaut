import assert from "node:assert/strict";
import { test } from "node:test";

import { receivingCodeHost } from "./code-host-answers.ts";
import type { CodeHost } from "./contracts/code-host.ts";
import { hasFeatures } from "./has-features.ts";

const PULL = "https://github.com/o/r/pull/1";

/** A host of code host contract 5.11, which answers `null` where 5.12 names a word or leaves the field out. */
const olderHost = (): CodeHost => ({
  readPullFeedback: async () => ({ head: null, reviewDecision: null, failedAt: null, verdictAtHead: null, commentReviewAtHead: null, bodyEditedAt: null }),
  readPullRecord: async () => ({ mergedAt: null, queueRemoval: null, holdEvents: [{ __typename: "ConvertToDraftEvent", actor: null, commit: null }] }),
  readCiRun: async () => ({ conclusion: null, startedAt: null, jobList: [{ name: "lint", conclusion: null, queuedAt: null, completedAt: null, createdAt: null }] }),
}) as unknown as CodeHost;

test("5.12: a 5.11 host's null verdict and edit time are the words `none` and `never`, a review comment it has none of is left out, and every other null stays", async () => {
  const feedback = await receivingCodeHost(olderHost()).readPullFeedback(PULL, "me");
  assert.deepEqual(feedback, { head: null, reviewDecision: null, failedAt: null, verdictAtHead: "none", bodyEditedAt: "never" });
});

test("5.12: a host that does not say the verdict or the edit time still does not say them", async () => {
  const silent = { readPullFeedback: async () => ({ head: "h" }) } as unknown as CodeHost;
  assert.deepEqual(await receivingCodeHost(silent).readPullFeedback(PULL, "me"), { head: "h" });
});

test("5.12: a 5.11 host's record and CI run are read with the fields it gave as null left out", async () => {
  const host = receivingCodeHost(olderHost());
  assert.ok(hasFeatures(host, "readPullRecord", "readCiRun"));
  assert.deepEqual(await host.readPullRecord(PULL), { mergedAt: null, holdEvents: [{ __typename: "ConvertToDraftEvent" }] });
  assert.deepEqual(await host.readCiRun("o/r", 1), { conclusion: null, jobList: [{ name: "lint", conclusion: null, queuedAt: null }] });
});

test("5.12: a read that could not ask is null still, an operation a host lacks stays absent, and one host is received as one object", async () => {
  const refusing = { readPullFeedback: async () => null } as unknown as CodeHost;
  const received = receivingCodeHost(refusing);
  assert.equal(await received.readPullFeedback(PULL, "me"), null);
  assert.deepEqual([received.readPullRecord, received.readCiRun], [undefined, undefined]);
  assert.equal(receivingCodeHost(refusing), received);
});

test("5.12: a host built from a class is received with its methods still its own", async () => {
  const host = receivingCodeHost(new ClassHost() as unknown as CodeHost);
  assert.ok(hasFeatures(host, "readPullMerge"));
  assert.deepEqual([await host.readPullFeedback(PULL, "me"), await host.readPullMerge(PULL)], [{ verdictAtHead: "none" }, "kept"]);
});

/** A host whose methods are a class's and reach a private field. */
class ClassHost {
  readonly #kept = "kept";

  async readPullFeedback() {
    return this.#kept.length === 0 ? null : { verdictAtHead: null };
  }

  async readPullMerge() {
    return this.#kept;
  }
}
