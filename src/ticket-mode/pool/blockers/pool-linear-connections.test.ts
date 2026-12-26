// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git and the code host are injected; the tracker is the real Linear client over the real fresh-connection fetch, calling a server on the loopback address of this process
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { freshFetch } from "../../../checkout/fresh-fetch.ts";
import { LINEAR_API, linearSource } from "../../../../plugins/linear/linear.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { createCallLedger } from "../../outside-calls/call-outcomes.ts";
import { ATTEMPT_MS, createOutsideClient } from "../../outside-calls/outside-client.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { TicketSource } from "../../ticket-source/source.ts";
import type { LinearAttempt, QueryBody } from "./pool-linear-connections.types.ts";

const answerDown = (response: ServerResponse) => { response.writeHead(500); response.end("down"); };

type LinearStub = Awaited<ReturnType<typeof linearThatResetsReuse>>;

async function assertEveryCallOwnSocket(linear: LinearStub): Promise<void> {
  const source = linearSource({ key: "k", fetch: linear.transport, ...boardClient() });
  for (let call = 0; call < 4; call += 1) {
    const read = await source.blockers!(["NBF-1"]);
    assert.deepEqual([...(read.get("NBF-1") ?? [])], [], `call ${call + 1}`);
  }
  assert.equal(linear.resets(), 0, "no socket was used twice, so none was reset");
  assert.deepEqual(linear.uses.values().toArray(), [1, 1, 1, 1], "four calls on four sockets");
}

async function assertPooledSocketIsReset(linear: LinearStub): Promise<void> {
  const pooled = (input: string | URL | Request, init?: RequestInit) => fetch(String(input).replace(LINEAR_API, () => linear.origin), init);
  const source = linearSource({ key: "k", fetch: pooled as typeof fetch, ...boardClient(2_000) });
  for (let call = 0; call < 3; call += 1) await source.blockers!(["NBF-1"]);
  assert.equal(linear.resets() > 0, true, "a socket that was used again was closed by Linear");
}

async function assertQueuedRunsStart(linear: LinearStub): Promise<void> {
  const fake = createFakeTracker();
  const tracker = linearSource({ key: "k", fetch: linear.transport, ...boardClient() });
  const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords, blockers: tracker.blockers, projectSummaries: tracker.projectSummaries };
  const { pool, entry } = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 10, source });
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "running"], "both start though every project read was answered 500");
  assert.equal(linear.queries.includes("projects"), true, "the project read was made, and failed");
  assert.equal(linear.resets(), 0);
}

/** A Linear on the loopback address. A connection that has carried a request is closed by this side when it is used again. The project read is answered 500 every time. */
/** The outside client the board gives the tracker (A11-436), over a ledger of its own, with no wait between attempts and `attemptMs` for each. */
function boardClient(attemptMs: number = ATTEMPT_MS.linear) {
  const client = createOutsideClient({ ledger: createCallLedger(), sleep: async () => undefined, attemptMs: { ...ATTEMPT_MS, linear: attemptMs } });
  return { outside: <T>(attempt: LinearAttempt<T>, options?: Parameters<typeof client.call<T>>[2]) => client.call("linear", attempt, options) };
}

async function linearThatResetsReuse() {
  const uses = new Map<Socket, number>();
  const queries: string[] = [];
  let reset = 0;
  const resetSocket = (socket: Socket) => { reset += 1; socket.destroy(); };
  const server = createServer((request, response) => {
    const used = (uses.get(request.socket) ?? 0) + 1;
    uses.set(request.socket, used);
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => {
      if (used > 1) { resetSocket(request.socket); return; }
      const { query } = JSON.parse(Buffer.concat(chunks).toString()) as QueryBody;
      queries.push(query.includes("inverseRelations") ? "blockers" : (query.includes("summary: description") ? "projects" : "other"));
      if (query.includes("summary: description") && !query.includes("inverseRelations")) { answerDown(response); return; }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: { k0: { nodes: [{ inverseRelations: { nodes: [] } }] }, k1: { nodes: [{ inverseRelations: { nodes: [] } }] } } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/graphql`;
  const transport = ((input: string | URL | Request, init?: RequestInit) => freshFetch(String(input).replace(LINEAR_API, () => origin), init)) as typeof fetch;
  const close = (): Promise<void> => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return { transport, origin, queries, uses, resets: () => reset, close, [Symbol.asyncDispose]: close };
}

test("A11-359: over the board's fresh-connection fetch, a Linear that closes the first reuse of a socket never resets a call: every call is on a socket of its own", async () => {
  await using linear = await linearThatResetsReuse();
  await assertEveryCallOwnSocket(linear);
});

test("A11-359: the same Linear resets a call on a pooled connection, so the test above is of the failure the board had", async () => {
  await using linear = await linearThatResetsReuse();
  await assertPooledSocketIsReset(linear);
});

test("A11-359: queued runs start while the project read fails and the blocker reads ride out a reused-socket reset", async () => {
  await using linear = await linearThatResetsReuse();
  await assertQueuedRunsStart(linear);
});
