// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The Linear source as the board builds it, over the outside client: its retries, its call ledger, the lines each call logs and its refusals.
 */
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { freshFetchWith } from "../../../src/checkout/fresh-fetch.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { Ticket } from "../../../src/plugins/contracts/tracker.ts";
import { dependenciesFor } from "../../../src/plugins/loader.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { createCallLedger } from "../../../src/ticket-mode/outside-calls/call-outcomes.ts";
import { ATTEMPT_MS, RETRY_WAITS_MS, createOutsideClient } from "../../../src/ticket-mode/outside-calls/outside-client.ts";
import { logged, operationOf } from "../call-line.ts";
import { LINEAR_API, linearSource } from "../linear.ts";
import { node, attached, linear } from "./linear-fixture.ts";
import type { BoardSeams, CallCountFile, QueryBody, SilentServerCheck } from "./board-client.types.ts";
import assert from "node:assert/strict";

/** What a call's line says of the event loop. */
const HELD = String.raw`loop held \d+ ms at longest, \d+ ms in all`;

test("A11-173: comment() is refused when Linear matches no ticket by that key, or answers success false", async () => {
  const none = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: none.fetch }).comment!("NBF-9", "c"), /Linear matched no ticket for NBF-9 \(filter: team key NBF, number 9, archived tickets included\)/);
  const refused = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, { data: { commentCreate: { success: false } } }]);
  await assert.rejects(boardSource(refused.fetch).comment!("NBF-1", "c"), /Linear did not post a comment on NBF-1/);
});

test("A11-91: updateTicketText() is refused when Linear has no ticket by that key, or answers success false", async () => {
  const missing = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: missing.fetch }).updateTicketText!("NBF-1", { title: "t" }), /Linear matched no ticket for NBF-1 \(filter: team key NBF, number 1, archived tickets included\)/);
  const refused = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, { data: { issueUpdate: { success: false } } }]);
  await assert.rejects(boardSource(refused.fetch).updateTicketText!("NBF-1", { title: "t" }), /did not update the text of NBF-1/);
});

/**
 * A fetch that fails the first `failures` calls to Linear with what Node throws for a dropped connection, then answers `page`, recording the headers of every call.
 * @param failures how many calls fail before one is answered
 * @param failure what a failed call throws
 * @param page the body of each answer that is not a failure
 */
function dropping(failures: number, failure: unknown, page: unknown) {
  const calls: Headers[] = [];
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    calls.push(new Headers(init.headers));
    if (calls.length <= failures) throw failure;
    return Response.json(page, { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const staleSocket = () => new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
const FOUND = { data: { issues: { nodes: [node("NBF-1")] } } };

/** A `sleep` that waits for nothing and records how long it was asked to. */
const sleeping = () => { const waits: number[] = []; return { waits, sleep: async (ms: number) => { waits.push(ms); } }; };

test("A11-359: a call that fails with fetch failed is tried again on a new connection after a short wait, and the answer of the retry is the call's", async () => {
  const { fetch, calls } = dropping(1, staleSocket(), FOUND);
  const { waits, sleep } = sleeping();
  const found = await boardSource(fetch, { sleep }).read("NBF-1");
  assert.equal(found?.title, "Title NBF-1");
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [RETRY_WAITS_MS[0]]);
  assert.equal(calls[1].get("authorization"), "k", "the retry sends the key as the first call did");
});

test("A11-359: a call is made up to three times more, each after a longer wait, and the last failure is the caller's", async () => {
  const third = dropping(3, staleSocket(), FOUND);
  const waited = sleeping();
  const found = await boardSource(third.fetch, { sleep: waited.sleep }).read("NBF-1");
  assert.equal(found?.title, "Title NBF-1", "three failures and then an answer: the fourth call succeeds");
  assert.equal(third.calls.length, 4);
  assert.deepEqual(waited.waits, [200, 800, 2000], "the waits grow");
  const fourth = dropping(4, staleSocket(), FOUND);
  await assert.rejects(boardSource(fourth.fetch).read("NBF-1"), /fetch failed/);
  assert.equal(fourth.calls.length, 4, "never a fifth");
});

test("A11-359: a call whose connection never answers is dropped after its time and tried again, so a dead socket cannot hold the caller", async () => {
  let calls = 0;
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    calls += 1;
    if (calls === 1) return new Promise<Response>(() => undefined);
    void init;
    return Response.json(FOUND, { status: 200 });
  }) as typeof globalThis.fetch;
  const found = await boardSource(fetch, { attemptMs: 20 }).read("NBF-1");
  assert.equal(found?.title, "Title NBF-1");
  assert.equal(calls, 2);
});

test("A11-359: Linear's 429 and 5xx answers are tried again, and a 4xx and an error in a 200 are not", async () => {
  for (const status of [429, 500, 502, 503]) await assertTriedAgain(status);
  let calls = 0;
  const unauthorised = (async () => { calls += 1; return Response.json({ errors: [{ message: "Authentication required" }] }, { status: 401 }); }) as unknown as typeof globalThis.fetch;
  await assert.rejects(boardSource(unauthorised).read("NBF-1"), /Authentication required/);
  assert.equal(calls, 1);
  const stuck = (async () => { calls += 1; return new Response("down", { status: 503 }); }) as unknown as typeof globalThis.fetch;
  await assert.rejects(boardSource(stuck).read("NBF-1"), /Linear answered 503/);
  assert.equal(calls, 5, "a 503 that goes on is the caller's after four calls");
});

/** Checks that a call answered with `status` is made again and then answered. */
async function assertTriedAgain(status: number): Promise<void> {
  const answers = [new Response("busy", { status }), Response.json(FOUND, { status: 200 })];
  const fetch = (async () => answers.shift()) as unknown as typeof globalThis.fetch;
  const found = await boardSource(fetch).read("NBF-1");
  assert.equal(found?.title, "Title NBF-1", `after a ${status}`);
  assert.equal(answers.length, 0);
}

test("A11-345: an error that is not fetch failed is not sent again", async () => {
  const { fetch, calls } = dropping(1, new RangeError("bad"), FOUND);
  const directory = temporaryDirectory("linear-calls-");
  await assert.rejects(boardSource(fetch, { stateDir: directory }).read("NBF-1"), /bad/);
  assert.equal(calls.length, 1);
  assert.equal(existsSync(join(directory, "linear-calls.json")), false, "an error of this process, before Linear was asked, is not an attempt doctor's rate counts");
  const refused = dropping(0, null, { errors: [{ message: "Authentication required" }] });
  await assert.rejects(boardSource(refused.fetch).read("NBF-1"), /Authentication required/);
  assert.equal(refused.calls.length, 1, "an answer from Linear, even a refusal, is not a dropped connection");
});

test("A11-359: a mutation is tried again too: a comment whose connection dropped is posted on the next one", async () => {
  const sent: string[] = [];
  let isDropped = false;
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const { query } = JSON.parse(String(init.body)) as QueryBody;
    sent.push(query.trim().split("(", 1)[0]);
    if (query.trimStart().startsWith("mutation")) {
      if (!isDropped) { isDropped = true; throw staleSocket(); }
      return Response.json({ data: { commentCreate: { success: true } } }, { status: 200 });
    }
    return Response.json({ data: { issues: { nodes: [{ id: "id-1" }] } } }, { status: 200 });
  }) as typeof globalThis.fetch;
  await boardSource(fetch).comment!("NBF-1", "hello");
  assert.equal(sent.filter((each) => each === "mutation").length, 2, "the mutation was sent again after it failed");
});

test("A11-359: every attempt is counted, a failed one is logged with the rate, and the count is written for doctor", async () => {
  const directory = temporaryDirectory("linear-calls-");
  const lines: string[] = [];
  const { fetch } = dropping(2, staleSocket(), FOUND);
  let clock = 0;
  await boardSource(fetch, { stateDir: directory, log: (line) => { lines.push(line); }, now: () => (clock += 2_000) }).read("NBF-1");
  const retries = lines.filter((line) => line.includes("a call failed"));
  assert.equal(retries.length, 2, "one retry line for each failed attempt");
  assert.match(retries[0], /^Linear: a call failed \(UND_ERR_SOCKET\), trying again on a new connection in 200 ms; 1 of 1 calls failed in the last hour \(100\.0%\)$/);
  assert.match(retries[1], /in 800 ms; 2 of 2 calls failed/);
  const written = JSON.parse(readFileSync(join(directory, "linear-calls.json"), "utf8")) as CallCountFile;
  assert.deepEqual([written.calls, written.failures], [2, 2], "a failure is written at once, so the file holds the two that failed and not the call that then succeeded");
});

test("A11-436: a source made without the board's client makes each call once, as onboard's key check does", async () => {
  const { fetch, calls } = dropping(1, staleSocket(), FOUND);
  await assert.rejects(linearSource({ key: "k", fetch }).read("NBF-1"), /fetch failed/);
  assert.equal(calls.length, 1);
});

test("A11-345: a call whose four attempts all fail while the host has no network is one failed call in the board's tracker figure, not four", async () => {
  const ledger = createCallLedger(() => 1_000);
  const down = (async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }) }); }) as typeof globalThis.fetch;
  const up = (async () => Response.json(FOUND, { status: 200 })) as typeof globalThis.fetch;
  for (let call = 0; call < 170; call += 1) await boardSource(up, { ledger }).read("NBF-1");
  await assert.rejects(boardSource(down, { ledger }).read("NBF-1"), /fetch failed/);
  assert.deepEqual(ledger.figures().linear, { calls: 171, failures: 1, failuresPer100: 0.6 }, "170 answered and one failed: under the 1% the reliability watch holds");
});

test("A11-345, fifth reopen: a call that fails once on a stale connection and is answered on its retry is no failed call in the board's tracker figure", async () => {
  const ledger = createCallLedger(() => 1_000);
  const flaky = dropping(1, staleSocket(), FOUND).fetch;
  await boardSource(flaky, { ledger }).read("NBF-1");
  assert.deepEqual(ledger.figures().linear, { calls: 1, failures: 0, failuresPer100: 0 });
});

test("A11-345, fifth reopen: a call answered with a 503 and then a 200 is no failed call either", async () => {
  const ledger = createCallLedger(() => 1_000);
  let answered = 0;
  const unwell = (async () => Response.json(FOUND, { status: (answered += 1) === 1 ? 503 : 200 })) as typeof globalThis.fetch;
  await boardSource(unwell, { ledger }).read("NBF-1");
  assert.deepEqual(ledger.figures().linear, { calls: 1, failures: 0, failuresPer100: 0 });
});

test("A11-359: a plan's download is tried again as a query is, so a plan read in fill does not fail on one dead connection", async () => {
  const directory = temporaryDirectory("linear-download-");
  const link = "https://uploads.linear.app/a/plan.md";
  let gets = 0;
  const fetch = (async (url: string, init: RequestInit = {}) => {
    if (url === LINEAR_API) return Response.json(attached(), { status: 200 });
    void init;
    gets += 1;
    if (gets === 1) throw staleSocket();
    return new Response("# plan", { status: 200, headers: { "content-type": "text/markdown" } });
  }) as typeof globalThis.fetch;
  const ticket = { key: "NBF-1", description: `see ${link}` } as Ticket;
  const files = await boardSource(fetch).download!(ticket, directory);
  assert.equal(gets, 2);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), ["# plan"]);
});

/**
 * Runs `use` against a server that never answers, given its port, and closes the server after it, whether `use` passes or fails.
 * @param use the check to run against the server
 */
async function withSilentServer(use: SilentServerCheck): Promise<void> {
  const silent = createServer(() => undefined);
  const address = await new Promise<AddressInfo>((resolve) => silent.listen(0, "127.0.0.1", () => resolve(silent.address() as AddressInfo)));
  try {
    await use(address.port);
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
}

test("HEY-272: a call that ran out of time says which phase it waited in, in its own line and in the retry's", async () => {
  const request = freshFetchWith(50);
  const lines: string[] = [];
  await withSilentServer(async (port) => {
    const fetch = ((_url: string, init: RequestInit) => request(`http://127.0.0.1:${port}`, init)) as typeof globalThis.fetch;
    await assert.rejects(boardSource(fetch, { log: (line) => { lines.push(line); }, sleep: async () => {} }).viewer!(), /fetch failed/);
  });
  const phases = String.raw`no answer within 0\.05 s \(connected \d+ ms, sent \d+ ms, no first byte; timer \d+ ms late\)`;
  assert.match(lines[0], new RegExp(String.raw`^Linear: query viewer: \d+ ms \(${HELD}\), sent \d+ B, no answer \(${phases}\)$`));
  assert.match(lines[1], new RegExp(String.raw`^Linear: a call failed \(${phases}\), trying again`));
});

test("HEY-272: a call's line says how long the event loop was held while it was out", async () => {
  const lines: string[] = [];
  const fetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    for (const until = performance.now() + 200; performance.now() < until;);
    return Response.json({ data: { issues: { nodes: [] } } }, { status: 200 });
  }) as typeof globalThis.fetch;
  await linearSource({ key: "k", fetch, log: (line) => { lines.push(line); } }).read("NBF-1");
  const [, longest, total] = /\(loop held (\d+) ms at longest, (\d+) ms in all\)/.exec(lines[0])!;
  assert.ok(Number(longest) >= 150 && Number(total) >= Number(longest), lines[0]);
});

test("HEY-272: each call says its operation, time, sizes and Linear's limit headers, and never the key or a variable", async () => {
  const lines: string[] = [];
  const answer = JSON.stringify({ data: { issues: { nodes: [] } } });
  const headers = { "X-Complexity": "12", "X-RateLimit-Requests-Remaining": "2400", "X-RateLimit-Complexity-Remaining": "2900000", "Set-Cookie": "session=1" };
  const fetch = (async () => new Response(answer, { status: 200, headers })) as typeof globalThis.fetch;
  await linearSource({ key: "lin_api_secret", fetch, log: (line) => { lines.push(line); } }).read("NBF-1");
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(String.raw`^Linear: query issues: \d+ ms \(${HELD}\), sent \d+ B, status 200, received ${answer.length} B, complexity 12, ratelimit-complexity-remaining 2900000, ratelimit-requests-remaining 2400$`));
  assert.doesNotMatch(lines[0], /secret|NBF|session/);
});

test("HEY-272: a failed call's line never quotes the error, which may hold the key, and counts a body of bytes", async () => {
  const lines: string[] = [];
  const fetch = (async () => { throw new TypeError('Headers.append: "lin_api_secret" is an invalid header value.'); }) as typeof globalThis.fetch;
  await assert.rejects(logged({ url: "https://uploads.linear.app/x", init: { method: "PUT", body: new Uint8Array(6) }, request: fetch, log: (line) => { lines.push(line); } }));
  assert.match(lines[0], /, sent 6 B, no answer \(TypeError\)$/);
});

const graphql = (query: string): RequestInit => ({ method: "POST", body: JSON.stringify({ query }) });

test("HEY-272: a call's operation is its kind and first field, a batch's count, or the method and host alone", () => {
  assert.equal(operationOf(LINEAR_API, graphql("query($t0: String!) { k0: issues(first: 1) { nodes { id } } k1: issues(first: 1) { nodes { id } } }")), "query issues x2");
  assert.equal(operationOf(LINEAR_API, graphql("query($after: String) { viewer { assignedIssues(first: 100) { nodes { id } } } }")), "query viewer.assignedIssues");
  assert.equal(operationOf(LINEAR_API, graphql("mutation($id: String!) { commentCreate(input: { id: $id }) { success } }")), "mutation commentCreate");
  assert.equal(operationOf("https://uploads.linear.app/a/b?signature=x", { method: "PUT", body: "# plan" }), "PUT uploads.linear.app");
});

/**
 * The Linear source the board builds for `request`: the outside client the loader gives a tracker, over its own ledger, with its waits and its attempt time as seams.
 * @param request the fetch the source calls Linear and storage with
 * @param seams the waits, ledger and attempt time to use in place of the defaults
 */
function boardSource(request: typeof globalThis.fetch, seams: BoardSeams = {}) {
  const { sleep = sleeping().sleep, ledger = createCallLedger(() => 1_000), attemptMs, ...source } = seams;
  const client = createOutsideClient({ ledger, sleep, ...(attemptMs === undefined ? {} : { attemptMs: { ...ATTEMPT_MS, linear: attemptMs } }) });
  return linearSource({ key: "k", fetch: request, outside: dependenciesFor("tracker", fakePluginDependencies({ fetch: request }), client).outside, ...source });
}
