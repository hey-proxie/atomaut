import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readLastMerge } from "./last-merge.ts";
import { closedPulls, failingGithub, fakeGithub, PULLS, REPO } from "./readers-fixture.test.support.ts";

describe("readLastMerge", () => {
  test("is the newest merged_at, ignoring a closed-unmerged pull request that was updated more recently", async () => {
    const github = fakeGithub({ [PULLS]: closedPulls(null, "2026-10-02T09:00:00Z", "2026-10-02T11:30:00Z", "2026-10-01T08:00:00Z") });
    assert.equal(await readLastMerge({ github, repo: REPO }), Date.parse("2026-10-02T11:30:00Z"));
    assert.match(github.calls[0], /^repos\/example\/project\/pulls\?state=closed&base=main&sort=updated&direction=desc&per_page=30$/);
  });

  test("a failing call throws, and so does a window with no merge in it (no merge time is not 'a very old merge')", async () => {
    await assert.rejects(readLastMerge({ github: failingGithub(), repo: REPO }), /502/);
    const unmerged = fakeGithub({ [PULLS]: closedPulls(null, null) });
    await assert.rejects(readLastMerge({ github: unmerged, repo: REPO }), /no merge time is known/);
    await assert.rejects(readLastMerge({ github: fakeGithub({ [PULLS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });
});
