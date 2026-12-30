/** The workflow run reads. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { recording, REPO, rows } from "./argument-recording.test.support.ts";

test("workflowRunListOf names the workflow with `--workflow` (the file, as given), the fields and the limit; workflowCreatedAtOf reads `created_at` of the workflow", () => {
  const { run, calls } = recording(JSON.stringify([{ createdAt: "2026-09-09T17:59:00Z" }]));
  assert.deepEqual(rows().workflowRunListOf({ repo: REPO, workflow: "trunk.yml", fields: "createdAt", limit: 2, run }), [{ createdAt: "2026-09-09T17:59:00Z" }]);
  assert.deepEqual(calls[0], ["run", "list", "--repo", REPO, "--workflow", "trunk.yml", "--json", "createdAt", "--limit", "2"]);
  assert.equal(calls[0].includes("board-liveness.yml"), false, "a name that is not the one given is never asked");
  const created = recording(JSON.stringify({ created_at: "2026-09-06T16:23:01.000+01:00" }));
  assert.equal(rows().workflowCreatedAtOf({ repo: REPO, workflow: "board-report.yml", run: created.run }), "2026-09-06T16:23:01.000+01:00");
  assert.deepEqual(created.calls[0], ["api", `repos/${REPO}/actions/workflows/board-report.yml`]);
  assert.equal(rows().workflowCreatedAtOf({ repo: REPO, workflow: "w", run: () => "{}" }), null, "no date from GitHub is null, not undefined");
});
