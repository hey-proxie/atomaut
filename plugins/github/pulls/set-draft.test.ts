import assert from "node:assert/strict";
import { test } from "node:test";

import { GhFailureError } from "../gh.ts";
import { isNowDraftAsync, isNowUndraftedAsync } from "./set-draft.ts";
import type { DraftView } from "./set-draft.types.ts";

const URL = "https://github.com/a11ign/agent-org/pull/1851";
const NAMED = ["1851", "--repo", "a11ign/agent-org"];
const DRAFT = { isDraft: true };
const OPEN = { isDraft: false };

/** A `gh` that notes each call and answers the read back with `view`. */
function answering(view: DraftView) {
  const calls: string[][] = [];
  return { calls, gh: async (arguments_: string[]) => { calls.push(arguments_); return arguments_[1] === "view" ? JSON.stringify(view) : ""; } };
}

/** A `gh` that GitHub refuses, whatever `arguments_` it is given. */
async function refusing(arguments_: string[]): Promise<string> { throw new GhFailureError(arguments_, { status: 1, stdout: "", stderr: "\n gh: Resource not accessible (HTTP 403)\nmore\n" });
}

test("HEY-561: a pull request is made a draft with --undo, or marked without it, and read back", async () => {
  const drafting = answering(DRAFT);
  assert.equal(await isNowDraftAsync(URL, drafting.gh), true);
  assert.deepEqual(drafting.calls, [["pr", "ready", ...NAMED, "--undo"], ["pr", "view", ...NAMED, "--json", "isDraft"]]);
  const undrafting = answering(OPEN);
  assert.equal(await isNowUndraftedAsync(URL, undrafting.gh), true);
  assert.deepEqual(undrafting.calls[0], ["pr", "ready", ...NAMED]);
});

test("HEY-561: a read back that does not show the change answers false", async () => {
  assert.equal(await isNowDraftAsync(URL, answering(OPEN).gh), false);
  assert.equal(await isNowUndraftedAsync(URL, answering(DRAFT).gh), false);
});

test("HEY-561: a refusal throws GitHub's first line, and an address that is no pull request throws", async () => {
  await assert.rejects(isNowDraftAsync(URL, refusing), { message: "gh: Resource not accessible (HTTP 403)" });
  assert.throws(() => isNowDraftAsync("not a pull request", answering(DRAFT).gh), /not a GitHub pull request address/);
});

/** A `gh` whose runner fails with nothing printed. */
const failing = () => Promise.reject(new Error("the runner timed out"));

test("HEY-561: a failure that printed nothing is said by its own message", async () => {
  await assert.rejects(isNowDraftAsync(URL, failing), { message: "the runner timed out" });
});
