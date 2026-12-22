/**
 * Split out of `plugins/linear/linear.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { logged, operationOf } from "./call-line.ts";
import { LINEAR_API, linearSource } from "./linear.ts";

import { HELD } from "./linear.test.support.ts";

test("HEY-272: a call's line says how long the event loop was held while it was out", async () => {
  const lines: string[] = [];
  const fetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    for (const until = performance.now() + 200; performance.now() < until;);
    return new Response(JSON.stringify({ data: { issues: { nodes: [] } } }), { status: 200 });
  }) as typeof globalThis.fetch;
  await linearSource({ key: "k", fetch, log: (line) => lines.push(line) }).read("NBF-1");
  const [, longest, total] = /\(loop held (\d+) ms at longest, (\d+) ms in all\)/.exec(lines[0])!;
  assert.ok(Number(longest) >= 150 && Number(total) >= Number(longest), lines[0]);
});

test("HEY-272: each call says its operation, time, sizes and Linear's limit headers, and never the key or a variable", async () => {
  const lines: string[] = [];
  const answer = JSON.stringify({ data: { issues: { nodes: [] } } });
  const headers = { "X-Complexity": "12", "X-RateLimit-Requests-Remaining": "2400", "X-RateLimit-Complexity-Remaining": "2900000", "Set-Cookie": "session=1" };
  const fetch = (async () => new Response(answer, { status: 200, headers })) as typeof globalThis.fetch;
  await linearSource({ key: "lin_api_secret", fetch, log: (line) => lines.push(line) }).read("NBF-1");
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(`^Linear: query issues: \\d+ ms \\(${HELD}\\), sent \\d+ B, status 200, received ${answer.length} B, complexity 12, ratelimit-complexity-remaining 2900000, ratelimit-requests-remaining 2400$`));
  assert.doesNotMatch(lines[0], /secret|NBF|session/);
});

test("HEY-272: a failed call's line never quotes the error, which may hold the key, and counts a body of bytes", async () => {
  const lines: string[] = [];
  const fetch = (async () => { throw new TypeError('Headers.append: "lin_api_secret" is an invalid header value.'); }) as typeof globalThis.fetch;
  await assert.rejects(logged({ url: "https://uploads.linear.app/x", init: { method: "PUT", body: new Uint8Array(6) }, request: fetch, log: (line) => lines.push(line) }));
  assert.match(lines[0], /, sent 6 B, no answer \(TypeError\)$/);
});

test("HEY-272: a call's operation is its kind and first field, a batch's count, or the method and host alone", () => {
  const graphql = (query: string): RequestInit => ({ method: "POST", body: JSON.stringify({ query }) });
  assert.equal(operationOf(LINEAR_API, graphql("query($t0: String!) { k0: issues(first: 1) { nodes { id } } k1: issues(first: 1) { nodes { id } } }")), "query issues x2");
  assert.equal(operationOf(LINEAR_API, graphql("query($after: String) { viewer { assignedIssues(first: 100) { nodes { id } } } }")), "query viewer.assignedIssues");
  assert.equal(operationOf(LINEAR_API, graphql("mutation($id: String!) { commentCreate(input: { id: $id }) { success } }")), "mutation commentCreate");
  assert.equal(operationOf("https://uploads.linear.app/a/b?signature=x", { method: "PUT", body: "# plan" }), "PUT uploads.linear.app");
});
