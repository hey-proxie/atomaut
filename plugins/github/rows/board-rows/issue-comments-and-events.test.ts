/** The reads of comments and labelled events. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { after, recording, refusal, REPO, rows } from "./argument-recording.test.support.ts";

test("editionCommentCountOf: the comments since, by title, over REST with the title in the filter; the count is summed over the pages, and a page that prints a non-count adds nothing", () => {
  const title = "# Board report — 2026-10-16";
  const asked = recording("0\n0\n");
  assert.equal(rows().editionCommentCountOf({ repo: REPO, issue: "20", since: "2026-10-14T07:10:00.000Z", title, run: asked.run }), 0, "no comment of today's title on any page");
  assert.deepEqual(asked.calls[0].slice(0, 3), ["api", "--paginate", `repos/${REPO}/issues/20/comments?since=2026-10-14T07:10:00.000Z&per_page=100`]);
  assert.ok(after(asked.calls[0], "--jq").includes(`startswith(${JSON.stringify(title)})`), "the title is the one `render` writes");
  assert.equal(rows().editionCommentCountOf({ repo: REPO, issue: "20", since: "s", title, run: () => "0\n1\n" }), 1, "one on the second page");
  assert.equal(rows().editionCommentCountOf({ repo: REPO, issue: "20", since: "s", title, run: () => "2\n3\n0\n" }), 5, "summed over the pages");
  assert.equal(rows().editionCommentCountOf({ repo: REPO, issue: "20", since: "s", title, run: () => "x\n-1\n\n" }), 0, "a line that is not a count is not one");
  assert.throws(() => rows().editionCommentCountOf({ repo: REPO, issue: "20", since: "s", title, run: () => { throw refusal("HTTP 502"); } }), /Command failed/);
});

test("commentBodiesOfIssue: the bodies of the comments of a row, from `issue view --json comments`", () => {
  const { run, calls } = recording(JSON.stringify({ comments: [{ body: "one" }, { body: "no summary for 2026-10-16" }] }));
  assert.deepEqual(rows().commentBodiesOfIssue({ repo: REPO, number: "20", run }), ["one", "no summary for 2026-10-16"]);
  assert.deepEqual(calls[0], ["issue", "view", "20", "--repo", REPO, "--json", "comments"]);
  assert.throws(() => rows().commentBodiesOfIssue({ repo: REPO, number: 20, run: () => "not json" }), SyntaxError);
});

test("commentAuthorOf: the login that posted a comment, from the comment's own REST path, trimmed", () => {
  const { run, calls } = recording("DanBeckDev\n");
  assert.equal(rows().commentAuthorOf({ repo: "a/b", id: "9010", run }), "DanBeckDev");
  assert.deepEqual(calls[0], ["api", "repos/a/b/issues/comments/9010", "--jq", ".user.login"]);
  assert.throws(() => rows().commentAuthorOf({ repo: "a/b", id: "9010", run: () => { throw refusal("HTTP 404"); } }), /Command failed/);
});

test("headedCommentIdsText: the ids of the comments of a row since a time that open with a heading, one page of the day before, filtered by the day's own heading", () => {
  const { run, calls } = recording("4242\n");
  assert.equal(rows().headedCommentIdsText({ repo: "a/b", row: "928", since: "2026-10-07T00:00:00Z", heading: "### Board against reality, 2026-10-08", run }), "4242\n");
  assert.deepEqual(calls[0].slice(0, 3), ["api", "--paginate", "repos/a/b/issues/928/comments?per_page=100&since=2026-10-07T00:00:00Z"]);
  assert.match(after(calls[0], "--jq"), /startswith\("### Board against reality, 2026-10-08"\)/);
  assert.match(after(calls[0], "--jq"), /\| \.id$/);
  assert.throws(() => rows().headedCommentIdsText({ repo: "a/b", row: "928", since: "s", heading: "h", run: () => { throw refusal("HTTP 403"); } }), /403|Command failed/);
});

test("orgCommentsSinceOf, issuesSinceOf and labeledEventsOfRow page REST, filter with `--jq`, and parse one JSON object per line", () => {
  const comment = { number: 4090, author: { login: "a11ign-ai-leads" }, body: "a comment", createdAt: "2026-10-08T10:22:00Z", url: "https://github.com/a/b/issues/4090#issuecomment-1" };
  const comments = recording(`${JSON.stringify(comment)}\n${JSON.stringify({ ...comment, number: 4091 })}\n`);
  assert.deepEqual(rows().orgCommentsSinceOf({ repo: "a/b", since: "2026-10-07T12:00:00Z", loginPrefix: "a11ign-", run: comments.run }).map((c) => c.number), [4090, 4091]);
  assert.deepEqual(comments.calls[0].slice(0, 3), ["api", "--paginate", "repos/a/b/issues/comments?since=2026-10-07T12:00:00Z&per_page=100"]);
  assert.match(after(comments.calls[0], "--jq"), /select\(\.user\.login \| startswith\("a11ign-"\)\)/);
  assert.match(after(comments.calls[0], "--jq"), /number: \(\.issue_url \| split\("\/"\) \| last \| tonumber\)/);

  const issue = { number: 4090, state: "open", author: "a11ign-ai-workers", createdAt: "2026-10-08T09:00:00Z", text: "title\nbody" };
  const issues = recording(`${JSON.stringify(issue)}\n\n`);
  assert.deepEqual(rows().issuesSinceOf({ repo: "a/b", since: "2026-10-07T12:00:00Z", run: issues.run }), [issue], "a blank line is no object");
  assert.deepEqual(issues.calls[0].slice(0, 3), ["api", "--paginate", "repos/a/b/issues?state=all&since=2026-10-07T12:00:00Z&per_page=100"]);
  assert.match(after(issues.calls[0], "--jq"), /select\(\.pull_request \| not\)/, "pull requests are left out");

  const event = { number: 4090, label: "answer:ceo", actor: "a11ign-ai-leads", createdAt: "2026-10-08T10:27:00Z" };
  const events = recording(`${JSON.stringify(event)}\n`);
  assert.deepEqual(rows().labeledEventsOfRow({ repo: "a/b", number: 4090, run: events.run }), [event]);
  assert.deepEqual(events.calls[0].slice(0, 3), ["api", "--paginate", "repos/a/b/issues/4090/events?per_page=100"]);
  assert.match(after(events.calls[0], "--jq"), /select\(\.event == "labeled"\)/);
  assert.match(after(events.calls[0], "--jq"), /number: 4090, label: \.label\.name, actor: \.actor\.login, createdAt: \.created_at/);

  assert.throws(() => rows().labeledEventsOfRow({ repo: "a/b", number: 4090, run: () => "{ not json" }), SyntaxError, "a line that is not JSON is a read that failed, not an empty history");
  assert.throws(() => rows().issuesSinceOf({ repo: "a/b", since: "s", run: () => { throw refusal("HTTP 502"); } }), /Command failed/);
});
