/** The argument lists and `--jq` filters of the listing reads. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { after, queryOf, recording, refusal, REPO, rows, variables } from "./argument-recording.test.support.ts";

test("issuePageOf: the first page sends no `after`, a later one sends the cursor as `after`, and the owner and name are the repository's two halves", () => {
  const page = { data: { repository: { issues: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } };
  const { run, calls } = recording(JSON.stringify(page));
  assert.deepEqual(rows().issuePageOf({ repo: "x/y", after: null, run }), page);
  assert.deepEqual(calls[0].slice(0, 2), ["api", "graphql"]);
  assert.deepEqual(variables(calls[0]), { owner: "x", name: "y" }, "no `after` variable on the first page");
  rows().issuePageOf({ repo: "x/y", after: "Y3Vyc29yOjEwMA==", run });
  assert.deepEqual(variables(calls[1]), { owner: "x", name: "y", after: "Y3Vyc29yOjEwMA==" });
});

test("issuePageOf: the document asks for the page the board reads (100 issues, the count, the cursor, each issue's labels and milestone), and an answer that is not JSON throws", () => {
  const { run, calls } = recording("{}");
  rows().issuePageOf({ repo: "x/y", after: null, run });
  const query = queryOf(calls[0]);
  assert.match(query, /issues\(first:100,after:\$after\)/);
  assert.match(query, /totalCount pageInfo\{hasNextPage endCursor\}/);
  assert.match(query, /nodes\{number title state createdAt closedAt url /);
  assert.match(query, /labels\(first:100\)\{totalCount nodes\{name\}\} milestone\{number title description dueOn\}/);
  assert.throws(() => rows().issuePageOf({ repo: "x/y", after: null, run: () => "not json" }), SyntaxError);
  assert.throws(() => rows().issuePageOf({ repo: "x/y", after: null, run: () => { throw refusal("HTTP 502"); } }), /Command failed/);
});

test("allMilestonesOf: every milestone, open and closed, over REST", () => {
  const { run, calls } = recording(JSON.stringify([{ number: 1, title: "v0.1.0 — first publish" }]));
  assert.deepEqual(rows().allMilestonesOf({ repo: REPO, run }), [{ number: 1, title: "v0.1.0 — first publish" }]);
  assert.deepEqual(calls, [["api", `repos/${REPO}/milestones?state=all`]]);
});

test("rowsListedIn and pullsListedIn list the newest `limit` in the state with the JSON fields named, and parse the list", () => {
  const { run, calls } = recording(JSON.stringify([{ number: 7 }]));
  assert.deepEqual(rows().rowsListedIn({ repo: REPO, state: "open", limit: 1000, fields: "number,title,body,labels,state,comments,subIssuesSummary,createdAt,blockedBy", run }), [{ number: 7 }]);
  assert.deepEqual(calls[0], ["issue", "list", "--repo", REPO, "--state", "open", "--limit", "1000", "--json", "number,title,body,labels,state,comments,subIssuesSummary,createdAt,blockedBy"],
    "the standalone read asks for blockedBy, so the seventh question is read there too");
  rows().pullsListedIn({ repo: REPO, state: "merged", limit: 200, fields: "number,body,mergedAt", run });
  assert.deepEqual(calls[1], ["pr", "list", "--repo", REPO, "--state", "merged", "--limit", "200", "--json", "number,body,mergedAt"]);
  assert.ok(/(^|,)mergedAt(,|$)/.test(after(calls[1], "--json")), "every merged-PR read asks for mergedAt");
  assert.throws(() => rows().rowsListedIn({ repo: REPO, state: "closed", limit: 500, fields: "number", run: () => "not json" }), SyntaxError);
  assert.throws(() => rows().pullsListedIn({ repo: REPO, state: "merged", limit: 200, fields: "number", run: () => { throw refusal("HTTP 502"); } }), /Command failed/);
});

test("windowRowsTextOf pages REST for the issues updated since, drops pull requests, and prints one object per line in the listing shape", () => {
  const { run, calls } = recording("{\"number\":1}\n");
  assert.equal(rows().windowRowsTextOf({ repo: REPO, since: "2026-10-07T12:00:00.000Z", run }), "{\"number\":1}\n");
  assert.deepEqual(calls[0].slice(0, 3), ["api", "--paginate", `repos/${REPO}/issues?state=all&since=2026-10-07T12:00:00.000Z&per_page=100`]);
  const jq = after(calls[0], "--jq");
  assert.match(jq, /select\(\.pull_request == null\)/, "a pull request carries a pull_request key and is left out");
  assert.match(jq, /state: \(\.state \| ascii_upcase\)/);
  assert.match(jq, /createdAt: \.created_at, closedAt: \.closed_at, labels: \[\.labels\[\] \| \{ name \}\]/);
});
