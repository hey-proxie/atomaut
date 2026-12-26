// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a recorded stand-in; nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelRunsAsync } from "./cancel-runs.ts";
import { GhFailure } from "../gh.ts";

const JOB = "https://github.com/hey-proxie/atomaut/actions/runs/51093527407/job/157769522727";
const OTHER_JOB_SAME_RUN = "https://github.com/hey-proxie/atomaut/actions/runs/51093527407/job/157769522002";
const OTHER_RUN = "https://github.com/hey-proxie/other/actions/runs/7/job/8";

test("HEY-278: each run is cancelled once however many of its jobs are named, and an address that names no run is left out", async () => {
  const calls: string[][] = [];
  const gh = async (arguments_: string[]) => { calls.push(arguments_); return ""; };
  assert.equal(await cancelRunsAsync([JOB, OTHER_JOB_SAME_RUN, OTHER_RUN, "https://github.com/hey-proxie/atomaut/pull/1"], gh), null);
  assert.deepEqual(calls, [["run", "cancel", "51093527407", "-R", "hey-proxie/atomaut"], ["run", "cancel", "7", "-R", "hey-proxie/other"]]);
});

test("HEY-278: a refused cancel answers GitHub's own reason, not the command, and the runs after it are still asked", async () => {
  const calls: string[][] = [];
  const refusing = async (arguments_: string[]): Promise<string> => { calls.push(arguments_); throw new GhFailure(arguments_, { status: 1, stdout: "", stderr: "\nCannot cancel a workflow run that is completed\nmore\n" }); };
  assert.equal(await cancelRunsAsync([JOB, OTHER_RUN], refusing), "Cannot cancel a workflow run that is completed");
  assert.equal(calls.length, 2);
  assert.equal(await cancelRunsAsync([JOB], async () => { throw new Error("spawn gh ENOENT\nmore"); }), "spawn gh ENOENT", "a failure that printed nothing answers its own first line");
});
