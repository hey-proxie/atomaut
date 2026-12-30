/** What a number is about: the rows and pull requests it names. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { FakeGhTables } from "../github-reads/trace-github-budget.types.ts";
import { ROW_REPO } from "../trace-fixture.ts";
import { resolveSubject } from "./subject.ts";

/**
 * A `gh api` that answers from a table and fails like gh does for anything else: a pull request, or the timeline of a row (the cross-references a pull request naming it leaves there).
 * @param tables the answers to serve
 * @param tables.pulls pull requests by number, each returned as the API returns it
 * @param tables.timelines timeline events by issue number
 */
const fakeGh = ({ pulls, timelines }: FakeGhTables) => (arguments_: string[]) => {
  const path = arguments_[0] === "-X" ? arguments_[2] : arguments_[0];
  const pull = /pulls\/(\d+)$/.exec(path);
  if (pull) {
    if (Object.hasOwn(pulls, pull[1])) return pulls[pull[1]];
    throw Object.assign(new Error("gh: Not Found (HTTP 404)"), { stderr: "gh: Not Found (HTTP 404)" });
  }
  const timeline = /issues\/(\d+)\/timeline$/.exec(path);
  if (timeline) return timelines[timeline[1]] ?? [];
  throw new Error(`unexpected gh call ${arguments_.join(" ")}`);
};

const mention = (number: number, body: string, { repo: repository = ROW_REPO, pull = true } = {}) => ({ event: "cross-referenced", source: { type: "issue", issue: { number, body, repository_url: `https://api.github.com/repos/${repository}`, ...(pull && { pull_request: {} }) } } });

/**
 * A rate-limited `gh api`: every pull request read is refused with a 403.
 * @param arguments_ the arguments of the call
 */
const rateLimitedGh = (arguments_: string[]) => { if (/pulls\//.test(arguments_[0])) throw Object.assign(new Error("HTTP 403 rate limit"), { stderr: "HTTP 403 rate limit" }); return []; };

test("SUBJECT OF A NUMBER: a pull request resolves to the rows it closes, a row to the pull requests that close it", () => {
  const timelines = { 9001: [mention(9100, "Closes #9001\n"), mention(9200, "Closes: none -- 9001 mentioned"), mention(9300, "Closes a11ign/other#9001"), mention(9400, "Closes #9001", { repo: "a11ign/agent-org" }), mention(9500, "Closes #9001", { pull: false }), { event: "labeled" }] };
  const gh = fakeGh({ pulls: { 9100: { body: "Closes #9001\n" } }, timelines });
  assert.deepEqual(resolveSubject(9100, ROW_REPO, gh), { rows: [9001], prs: [9100] }, "asked as a pull request");
  assert.deepEqual(resolveSubject(9001, ROW_REPO, gh), { rows: [9001], prs: [9100] }, "asked as a row: a mention that closes nothing, closes another repository's row, is another repository's pull request, or is an issue, is not a link");
});

test("SUBJECT OF A NUMBER (#3644): a row's pull requests are read from its timeline, page by page, and no call is a search", () => {
  const seen: string[] = [];
  const full = Array.from({ length: 100 }, () => ({ event: "labeled" }));
  const timeline = (arguments_: string[]) => {
    seen.push(arguments_.join(" "));
    return arguments_.join(" ").endsWith('page=1') ? full : [mention(9100, "Closes #9001")];
  };
  const found = resolveSubject(9001, ROW_REPO, (arguments_) => (/pulls\//.test(arguments_[0]) ? (() => { throw Object.assign(new Error("Not Found"), { stderr: "HTTP 404" }); })() : timeline(arguments_)));
  assert.deepEqual(found, { rows: [9001], prs: [9100] }, "the pull request is on page 2 of the timeline");
  assert.equal(seen.length, 2);
  assert.ok(seen.every((call) => !/search/.test(call)), seen.join("\n"));
});

test("SUBJECT OF A NUMBER: only a 404 means 'this is a row'; any other failure throws rather than printing a trace without the leads' turns", () => {
  assert.throws(() => resolveSubject(9001, ROW_REPO, rateLimitedGh), /403/);
});
