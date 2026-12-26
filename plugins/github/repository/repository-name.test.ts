// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table and records each call: no network
/**
 * HEY-109: the name a repository is known by now, as the code host reads it, so the board can tell a transferred repository from one that has not moved
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { currentRepositoryName, repositoryNameArguments } from "./repository-name.ts";
import type { AsyncGh } from "../index.types.ts";

const recording = (answer: string | Error) => {
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push(arguments_);
    if (Error.isError(answer)) throw answer;
    return answer;
  };
  return { gh, calls };
};

test("HEY-109: it asks `gh api repos/<repository> --jq .full_name`, which follows GitHub's redirect for a moved repository, and answers the name it prints", async () => {
  const { gh, calls } = recording("hey-proxie/atomaut\n");
  assert.equal(await currentRepositoryName("a11ign/agent-org", gh), "hey-proxie/atomaut");
  assert.deepEqual(calls, [["api", "repos/a11ign/agent-org", "--jq", ".full_name"]]);
  assert.deepEqual(repositoryNameArguments("a11ign/agent-org"), calls[0]);
});

test("HEY-109: a failed call is null, never 'it has not moved'", async () => {
  const failing = recording(new Error("gh: Not Found (HTTP 404)"));
  assert.equal(await currentRepositoryName("a11ign/agent-org", failing.gh), null);
});

test("HEY-109: an answer that is no owner/name is null", async () => {
  assert.equal(await currentRepositoryName("a11ign/agent-org", recording("").gh), null);
  assert.equal(await currentRepositoryName("a11ign/agent-org", recording("null\n").gh), null);
  assert.equal(await currentRepositoryName("a11ign/agent-org", recording("a/b/c").gh), null);
});

test("HEY-109: a repository that is no owner/name is not asked about", async () => {
  const { gh, calls } = recording("x/y");
  assert.equal(await currentRepositoryName("agent-org", gh), null);
  assert.equal(await currentRepositoryName("a11ign/agent-org; rm -rf", gh), null);
  assert.deepEqual(calls, []);
});
