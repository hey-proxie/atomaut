// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake on 127.0.0.1, and the cap is pure; no real instance is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { BoardPending } from "./board-pending.ts";
import { ANSWER_WITHIN_MS, boardClientOf, BoardRefusal, BoardUnreachable, CALL_MS, PAGE_SERVICE } from "./board-client.ts";
import { capText, fitLines } from "../cap.ts";
import { serveFakeBoard } from "./fake-board.test.support.ts";
import type { AbortableInit, SlowServer } from "./board-client.types.ts";
import { answerOrRefusal } from "../protocol.ts";

const KEY = "a".repeat(48);

/** A fake fetch answer for a write that gives its `body` with `status`. */
const answered = (status: number, body: object) => boardClientOf(1, KEY, { request: (async () => Response.json(body, { status })) as unknown as typeof fetch });

test("the client sends the key and a JSON body, and answers the route's JSON", async () => {
  await using board = await serveFakeBoard({ "GET /api/queue": { entries: [] }, "POST /api/paused": (body) => [200, { paused: body.paused }] }, KEY);
  await assertKeyedCallsAnswered(board);
});

test("a refusal carries the board's own sentence and status; a wrong key is the board's refusal too", async () => {
  await using board = await serveFakeBoard({ "POST /api/queue/A11-1/retry": () => [409, { error: "A11-1 cannot be retried: it is running" }] }, KEY);
  await assert.rejects(boardClientOf(board.port, KEY).send("/api/queue/A11-1/retry", {}), (error: unknown) =>
    error instanceof BoardRefusal && error.status === 409 && error.message === "A11-1 cannot be retried: it is running");
  await assert.rejects(boardClientOf(board.port, "b".repeat(48)).read("/api/queue"), /^Error: this server answers only to its key$/);
});

test("HEY-5: a write is given up after the time it names, as a read is", async () => {
  const silent = ((_url: string, init: AbortableInit) => new Promise<never>((_done, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)))) as unknown as typeof fetch;
  const alive = setTimeout(() => {}, CALL_MS);
  const asked = performance.now();
  try {
    await assert.rejects(boardClientOf(1, KEY, { request: silent }).send("/api/pulls/review", {}, { timeoutMs: 10 }), BoardUnreachable);
    assert.ok(performance.now() - asked < CALL_MS / 2, "given up after the time the call named, not the ordinary call's");
  } finally {
    clearTimeout(alive);
  }
});

test("a board that is not running is unreachable, with its address and what to check", async () => {
  await assert.rejects(boardClientOf(1, KEY).read("/api/queue"), (error: unknown) =>
    error instanceof BoardUnreachable && /^the board at http:\/\/127\.0\.0\.1:1 is not answering \(.+\): is atomaut ticket:serve running\?$/.test(error.message));
});

test("A11-480: a page client that is not answering names the page and the command that runs it, not the board's", async () => {
  await assert.rejects(boardClientOf(1, KEY, { service: PAGE_SERVICE }).send("/api/pair-code", {}), (error: unknown) =>
    error instanceof BoardUnreachable && /^the board's page at http:\/\/127\.0\.0\.1:1 is not answering \(.+\): is atomaut ticket:ui running\?$/.test(error.message));
});

test("capText cuts on a character boundary and says what it cut; fitLines keeps the newest lines when asked", () => {
  const cut = capText("é".repeat(100), 60);
  assert.ok(Buffer.byteLength(cut) <= 60);
  assert.match(cut, /^é+\n\[cut: 200 bytes, shown up to 60\]$/);
  assert.equal(capText("short", 60), "short");
  const lines = Array.from({ length: 50 }, (_, n) => `line ${n}`);
  const oldest = fitLines("head", lines, { limit: 120 });
  assert.match(oldest, /^head\nline 0\n.*\nand \d+ more: call again with detail: true for all of them$/s);
  const newest = fitLines("head", lines, { limit: 120, fromEnd: true });
  assert.match(newest, /^head\nand \d+ more: call again with detail: true for all of them\n.*line 49$/s);
});

/** A read and a write of `board` answer its JSON, and it saw both with their bodies. */
async function assertKeyedCallsAnswered(board: Awaited<ReturnType<typeof serveFakeBoard>>): Promise<void> {
  const client = boardClientOf(board.port, KEY);
  assert.deepEqual(await client.read("/api/queue"), { entries: [] });
  assert.deepEqual(await client.send("/api/paused", { paused: true }), { paused: true });
  assert.deepEqual(board.calls.map(({ method, path, body }) => ({ method, path, body })), [{ method: "GET", path: "/api/queue", body: {} }, { method: "POST", path: "/api/paused", body: { paused: true } }]);
}

/** The answer of a write that the board answers with `status` and `body`, through the tool's sentence. */
const tool = (status: number, body: object) => answerOrRefusal(async () => {
  await answered(status, body).send("/api/queue", {});
  return { text: "queued HEY-1" };
});

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const { port, server } = await slowServer([]);
  closeNow(server);
  return port;
}

/** A server on a free port that answers the paths `answers` names, and nothing to any other. */
async function slowServer(answers: readonly string[]): Promise<SlowServer> {
  const server = createServer((request, response) => {
    if (answers.includes(String(request.url))) response.end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, server };
}

/** The sentence `call` fails with. */
/** What a `running` board and a `silent` port, each given 50 ms, are said to be. */
async function assertSlowAndSilentTold(running: number, silent: number): Promise<void> {
  assert.match(await failureOf(boardClientOf(silent, KEY).send("/api/queue", {}, { timeoutMs: 50 })), /is not answering \(.+\): is atomaut ticket:serve running\?$/);
  assert.equal(await failureOf(boardClientOf(running, KEY).send("/api/queue", {}, { timeoutMs: 50 })),
    "the board is running but did not finish this in 0.05 s. It may still finish it: read the ticket before you send it again.");
  assert.equal(await failureOf(boardClientOf(running, KEY).read("/api/queue", { timeoutMs: 50 })), "the board is running but did not finish this in 0.05 s. Try again.");
}

async function failureOf(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "answered";
  } catch (error) {
    return (error as Error).message;
  }
}

/** Close `server` and the calls it never answered. */
function closeNow(server: Server): void {
  server.closeAllConnections();
  server.close();
}

test("HEY-272: a refused connection, a silent port and a running board with a slow route give three different sentences", async () => {
  const running = await slowServer(["/api/health"]);
  const silent = await slowServer([]);
  const closed = await closedPort();
  try {
    assert.match(await failureOf(boardClientOf(closed, KEY).send("/api/queue", {})), /is not answering \(ECONNREFUSED\): is atomaut ticket:serve running\?$/);
    await assertSlowAndSilentTold(running.port, silent.port);
  } finally {
    closeNow(running.server);
    closeNow(silent.server);
  }
});

test("HEY-272: a write asks to be answered in time, and a 202 is the board's sentence and no error", async () => {
  const urls: string[] = [];
  const answering = (async (url: string) => {
    urls.push(url);
    return Response.json({ notYet: "not yet: queue HEY-1 is accepted, not done." }, { status: 202 });
  }) as unknown as typeof fetch;
  const board = boardClientOf(1, KEY, { request: answering });
  await assert.rejects(board.send("/api/queue", {}, { accepts: true }), BoardPending);
  assert.deepEqual(urls, [`http://127.0.0.1:1/api/queue?answerWithin=${ANSWER_WITHIN_MS}`]);
  assert.ok(ANSWER_WITHIN_MS < CALL_MS);
  const answer = await answerOrRefusal(async () => ({ text: String(await board.send("/api/queue", {}, { accepts: true })) }));
  assert.deepEqual(answer, { text: "not yet: queue HEY-1 is accepted, not done.", isError: false });
});

test("HEY-272: a finished repeat says when the write was accepted and finished, after the tool's sentence or the refusal", async () => {
  const at = new Date(2026, 11, 22, 14, 10).getTime();
  const accepted = { at, finishedAt: at + 120_000 };
  const queued = await tool(200, { accepted });
  assert.equal(queued.text, "queued HEY-1 (accepted at 14:10, finished at 14:12)");
  assert.deepEqual(await tool(502, { error: "no such state", accepted }), { text: "no such state (accepted at 14:10, finished at 14:12)", isError: true });
});
