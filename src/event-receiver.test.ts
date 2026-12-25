import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { HEARTBEAT_MS, MAX_BODY_BYTES, MAX_QUEUE_BYTES, openLedger, parseArguments, receiveDelivery, serve, SEEN_LIMIT, handedSocket, refuseForeignSocket } from "./event-receiver.ts";
import { parseArguments as parseArgs } from "./event-receiver.ts";
import type { HeartbeatFiles, HeartbeatStep, PostReply, QueueLine, RefusalCase, RefusedStartCase, ReceiverHandle, ServeAnswerCase, SetClock } from "./event-receiver.types.ts";

const SECRET = "s3cr3t-DISTINCTIVE-value-0451";
/** Does nothing: the log a test does not read. */
const NOTHING = (): undefined => undefined;
/** A heartbeat timer that never ticks, and whose stop does nothing. */
const NO_TIMER = () => NOTHING;
const NOW = new Date("2026-10-11T14:00:00.000Z");
const directories: string[] = [];
const scratch = () => {
  const directory = mkdtempSync(join(tmpdir(), "event-receiver-"));
  directories.push(directory);
  return directory;
};
after(() => { for (const directory of directories) rmSync(directory, { recursive: true, force: true }); });

const sign = (body: string | Buffer, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const PULL_REQUEST = JSON.stringify({ action: "opened", number: 7, repository: { full_name: "a11ign/agent-org" }, pull_request: { number: 7, head: { sha: "abc123" } } });

const delivery = (body: string, over: Record<string, string | undefined> = {}) => ({
  headers: { "x-hub-signature-256": sign(body), "x-github-delivery": "d-1", "x-github-event": "pull_request", ...over },
  rawBody: body,
});

test("POSITIVE CONTROL: a delivery signed with the secret is queued with its fields", () => {
  const { queue, ids, ports } = harness();
  const reply = receiveDelivery(delivery(PULL_REQUEST), ports);
  assert.equal(reply.status, 200);
  assert.deepEqual(queue, [{ deliveryId: "d-1", event: "pull_request", action: "opened", repo: "a11ign/agent-org", number: 7, sha: "abc123", receivedAt: NOW.toISOString() }]);
  assert.ok(ids.has("d-1"));
});

test("NEGATIVE CONTROL: a body altered by one byte, a wrong secret, a missing header and a sha1= header are each 401 and store nothing", () => {
  const cases: [string, ReturnType<typeof delivery>][] = [
    ["one byte altered", { ...delivery(PULL_REQUEST), rawBody: PULL_REQUEST.replace("opened", "opener") }],
    ["wrong secret", delivery(PULL_REQUEST, { "x-hub-signature-256": sign(PULL_REQUEST, "another secret") })],
    ["missing header", delivery(PULL_REQUEST, { "x-hub-signature-256": undefined })],
    ["sha1= header", delivery(PULL_REQUEST, { "x-hub-signature-256": `sha1=${createHmac("sha1", SECRET).update(PULL_REQUEST).digest("hex")}` })],
    ["sha256= of the wrong length", delivery(PULL_REQUEST, { "x-hub-signature-256": "sha256=abcd" })],
  ];
  for (const [name, attempt] of cases) {
    assertRefusedAndNotStored(name, attempt);
  }
});

function assertRefusedAndNotStored(name: string, attempt: ReturnType<typeof delivery>) {
  const { queue, ids, ports } = harness();
  assert.equal(receiveDelivery(attempt, ports).status, 401, name);
  assert.deepEqual(queue, [], name);
  assert.equal(ids.size, 0, `${name}: a refused delivery must not mark its id seen`);
  assert.equal(receiveDelivery(delivery(PULL_REQUEST), ports).status, 200, name);
}

test("a replayed delivery id is appended once and answered 202", () => {
  const { queue, ports } = harness();
  assert.equal(receiveDelivery(delivery(PULL_REQUEST), ports).status, 200);
  assert.equal(receiveDelivery(delivery(PULL_REQUEST), ports).status, 202);
  assert.equal(queue.length, 1);
});

test("a missing X-GitHub-Delivery or X-GitHub-Event is 400, and nothing is stored", () => {
  for (const header of ["x-github-delivery", "x-github-event"]) {
    assertMissingHeaderIs400(header);
  }
});

function assertMissingHeaderIs400(header: string) {
  const { queue, ports } = harness();
  assert.equal(receiveDelivery(delivery(PULL_REQUEST, { [header]: undefined }), ports).status, 400, header);
  assert.deepEqual(queue, []);
}

test("a signed body that is not JSON is 400 and the id is not marked seen", () => {
  const { queue, ids, ports } = harness();
  assert.equal(receiveDelivery(delivery("not json"), ports).status, 400);
  assert.deepEqual(queue, []);
  assert.equal(ids.size, 0);
});

test("ping is answered 200 and not stored; an unlisted event type is 202 naming it and not stored", () => {
  const { queue, ports } = harness();
  const ping = receiveDelivery(delivery("{}", { "x-github-event": "ping" }), ports);
  assert.equal(ping.status, 200);
  const star = receiveDelivery(delivery("{}", { "x-github-event": "star", "x-github-delivery": "d-2" }), ports);
  assert.equal(star.status, 202);
  assert.deepEqual(star.body, { ignored: "star" });
  assert.match(star.log ?? "", /ignored star/);
  assert.deepEqual(queue, []);
});

test("every listed event type is stored, with number and sha read from where that event keeps them", () => {
  const repository = { full_name: "a11ign/agent-org" };
  const bodies: Record<string, object> = {
    pull_request_review: { action: "submitted", repository, pull_request: { number: 3, head: { sha: "s1" } } },
    check_suite: { action: "completed", repository, check_suite: { head_sha: "s2", pull_requests: [{ number: 4 }, { number: 5 }] } },
    check_run: { action: "created", repository, check_run: { head_sha: "s3", pull_requests: [] } },
    workflow_run: { action: "completed", repository, workflow_run: { head_sha: "s4", pull_requests: [{ number: 6 }] } },
    issues: { action: "labeled", repository, issue: { number: 9 } },
    issue_comment: { action: "created", repository, issue: { number: 10 } },
    merge_group: { action: "checks_requested", repository, merge_group: { head_sha: "s5" } },
  };
  const expected: Record<string, [number | null, string | null]> = {
    pull_request_review: [3, "s1"], check_suite: [4, "s2"], check_run: [null, "s3"], workflow_run: [6, "s4"], issues: [9, null], issue_comment: [10, null], merge_group: [null, "s5"],
  };
  for (const [event, payload] of Object.entries(bodies)) {
    assertListedEventStored(event, payload, expected[event]);
  }
});

function assertListedEventStored(event: string, payload: object, expected: [number | null, string | null]) {
  const { queue, ports } = harness();
  const delivered = delivery(JSON.stringify(payload), { "x-github-event": event });
  assert.equal(receiveDelivery(delivered, ports).status, 200, event);
  assert.deepEqual([queue[0].number, queue[0].sha], expected, event);
  assert.equal(queue[0].event, event);
}

function harness() {
  const queue: QueueLine[] = [];
  const ids = new Set<string>();
  const ports = { secret: SECRET, seen: { has: (id: string) => ids.has(id), add: (id: string) => void ids.add(id) }, append: (line: QueueLine) => void queue.push(line), now: () => NOW };
  return { queue, ids, ports };
}

test("an oversize body is 413, even when it is signed", () => {
  const { queue, ports } = harness();
  const big = "x".repeat(MAX_BODY_BYTES + 1);
  assert.equal(receiveDelivery(delivery(big), ports).status, 413);
  assert.deepEqual(queue, []);
});

test("the secret appears in no reply and no log line, for an accepted and each refused delivery", () => {
  const { ports } = harness();
  const replies = [
    receiveDelivery(delivery(PULL_REQUEST), ports),
    receiveDelivery(delivery(PULL_REQUEST, { "x-hub-signature-256": sign(PULL_REQUEST, "nope") }), ports),
    receiveDelivery(delivery(PULL_REQUEST, { "x-hub-signature-256": undefined }), ports),
    receiveDelivery(delivery("not json", { "x-github-delivery": "d-9" }), ports),
  ];
  assert.ok(replies.length > 3);
  assert.doesNotMatch(JSON.stringify(replies), new RegExp(SECRET));
});

test("the ledger keeps the newest ids up to its bound and is read again at start", () => {
  const path = join(scratch(), "queue.seen");
  const first = openLedger(path, 3);
  for (const id of ["a", "b", "c", "d"]) first.add(id);
  assert.equal(first.has("a"), false, "the oldest is dropped past the bound");
  const second = openLedger(path, 3);
  assert.deepEqual(["b", "c", "d"].map((id) => second.has(id)), [true, true, true]);
  assert.equal(second.has("a"), false);
  assert.equal(SEEN_LIMIT, 10_000);
});

test("parseArgs takes the three flags in both spellings and has no way to name an address", () => {
  const ok = parseArguments(["--port", "8080", "--secret-file=/a/secret", "--queue", "/a/queue"]);
  assert.deepEqual(ok, { port: 8080, secretFile: "/a/secret", queue: "/a/queue" });
  for (const bad of [["--host", "0.0.0.0"], ["--host=0.0.0.0"], ["--address=0.0.0.0"], ["--bind", "::"]]) {
    assert.throws(() => parseArguments([...bad, "--port=1", "--secret-file=/a", "--queue=/b"]), /unknown argument/);
  }
  assert.throws(() => parseArguments(["--port=1", "--secret-file=rel", "--queue=/b"]), /absolute/);
  assert.throws(() => parseArguments(["--port=1", "--queue=/b"]), /--secret-file is required/);
  assert.throws(() => parseArguments(["--port=99999", "--secret-file=/a", "--queue=/b"]), /not a port/);
});

test("serve: binds 127.0.0.1, queues a signed delivery once, refuses a wrong signature and an oversize body", async () => {
  const directory = scratch();
  const secretFile = join(directory, "secret");
  const queue = join(directory, "queue.ndjson");
  writeFileSync(secretFile, `${SECRET}\n`);
  const logs: string[] = [];
  const headers = { "x-hub-signature-256": sign(PULL_REQUEST), "x-github-delivery": "live-1", "x-github-event": "pull_request" };
  await assertServeAnswersEachDelivery({ secretFile, queue, logs, headers });
});

test("serve: a body well over the bound is answered 413, and not with a dropped connection, whether or not it says its length", async () => {
  const secretFile = join(scratch(), "secret");
  writeFileSync(secretFile, `${SECRET}\n`);
  const started = await serve({ port: 0, secretFile, queue: join(scratch(), "queue.ndjson"), log: NOTHING, now: () => NOW, every: NO_TIMER });
  after(() => started.stop());
  const huge = "x".repeat(MAX_BODY_BYTES * 12);
  const declared = await post(started.port, huge, {});
  assert.equal(declared.status, 413, "its length declared");
  const undeclared = await post(started.port, huge, { "transfer-encoding": "chunked" });
  assert.equal(undeclared.status, 413, "its length not declared");
});

async function assertServeAnswersEachDelivery({ secretFile, queue, logs, headers }: ServeAnswerCase) {
  const started = await serve({ port: 0, secretFile, queue, log: (line) => { logs.push(line); }, now: () => NOW, every: NO_TIMER });
  try {
    await assertBindsAndQueuesOnce(started, queue, headers);
    await assertRefusesTheRest({ started, queue, logs, headers });
  } finally {
    await started.stop();
  }
}

async function assertBindsAndQueuesOnce(started: ReceiverHandle, queue: string, headers: Record<string, string>) {
  const address = started.server.address();
  assert.ok(typeof address === "object" && address !== null);
  assert.equal(address.address, "127.0.0.1");
  const created = await post(started.port, PULL_REQUEST, headers);
  assert.equal(created.status, 200);
  const duplicate = await post(started.port, PULL_REQUEST, headers);
  assert.equal(duplicate.status, 202);
  assert.equal(readFileSync(queue, "utf8").trim().split("\n").length, 1);
}

async function assertRefusesTheRest({ started, queue, logs, headers }: RefusalCase) {
  const unsigned = await post(started.port, PULL_REQUEST, { ...headers, "x-hub-signature-256": sign(PULL_REQUEST, "wrong"), "x-github-delivery": "live-2" });
  assert.equal(unsigned.status, 401);
  assert.equal(readFileSync(queue, "utf8").trim().split("\n").length, 1);
  const huge = "x".repeat(MAX_BODY_BYTES + 10);
  const oversize = await post(started.port, huge, headers);
  assert.equal(oversize.status, 413);
  assert.doesNotMatch(logs.join("\n"), new RegExp(SECRET));
}

/**
 * Sends a request to a real socket, for the cases only a socket shows: the bound address and a body refused before it is read.
 * @param port the port the receiver listens on
 * @param body the request body, sent as it is
 * @param headers the request headers, sent with the content length
 */
function post(port: number, body: string, headers: Record<string, string>): Promise<PostReply> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { ...("transfer-encoding" in headers ? {} : { "content-length": String(Buffer.byteLength(body)) }), ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

test("heartbeat: written at start, refreshed on the timer by the injected clock; not written by a start that refused", async () => {
  const directory = scratch();
  const secretFile = join(directory, "secret");
  const queue = join(directory, "queue.ndjson");
  const alive = `${queue}.alive`;
  await assertRefusedStartLeavesNoHeartbeat({ directory, secretFile, queue, alive });
  await assertHeartbeatRefreshesOnTimer({ secretFile, queue, alive });
});

async function assertRefusedStartLeavesNoHeartbeat({ directory, secretFile, queue, alive }: RefusedStartCase) {
  const missing = join(directory, "absent");
  await assert.rejects(serve({ port: 0, secretFile: missing, queue, log: () => undefined }), (error: Error) => error.message.includes(missing) && !error.message.includes(SECRET));
  writeFileSync(secretFile, "\n");
  await assert.rejects(serve({ port: 0, secretFile, queue, log: () => undefined }), /missing or empty/);
  assert.equal(existsSync(alive), false, "a process that refused to start must not look alive");
  writeFileSync(secretFile, SECRET);
}

async function assertHeartbeatRefreshesOnTimer({ secretFile, queue, alive }: HeartbeatFiles) {
  let clock = new Date("2026-10-11T14:00:00.000Z");
  let tick: HeartbeatStep | null = null;
  let interval = 0;
  const started = await serve({ port: 0, secretFile, queue, log: NOTHING, now: () => clock, every: (run, ms) => { tick = run; interval = ms; return NOTHING; } });
  try {
    assertStartedBeat(alive, interval);
    assertTickRefreshesBeat(alive, tick, (next) => { clock = next; });
  } finally {
    await started.stop();
  }
}

function assertStartedBeat(alive: string, interval: number) {
  assert.equal(readFileSync(alive, "utf8").trim(), "2026-10-11T14:00:00.000Z");
  assert.equal(interval, HEARTBEAT_MS);
}

function assertTickRefreshesBeat(alive: string, tick: HeartbeatStep | null, setClock: SetClock) {
  setClock(new Date("2026-10-11T14:00:30.000Z"));
  assert.ok(tick !== null);
  (tick as HeartbeatStep)();
  assert.equal(readFileSync(alive, "utf8").trim(), "2026-10-11T14:00:30.000Z");
}

test("HEY-287: a queue over 16 MB is renamed to .1 before the next delivery, replacing the one before", async () => {
  const { queue, post, receiver } = await received();
  writeFileSync(`${queue}.1`, "an earlier one\n");
  writeFileSync(queue, "x".repeat(MAX_QUEUE_BYTES));
  await post("d-at-the-limit");
  assert.equal(readFileSync(`${queue}.1`, "utf8"), "an earlier one\n", "at the limit it is kept");
  await post("d-over");
  await receiver.stop();
  assert.ok(readFileSync(`${queue}.1`, "utf8").startsWith("xxx"));
  assert.equal(JSON.parse(readFileSync(queue, "utf8")).deliveryId, "d-over");
});

/** A receiver over a queue of its own, and `post`, which delivers a signed pull request under an id. */
async function received() {
  const directory = scratch();
  const queue = join(directory, "queue.jsonl");
  const secretFile = join(directory, "secret");
  writeFileSync(secretFile, SECRET);
  const receiver = await serve({ port: 0, secretFile, queue, log: () => undefined });
  const post = (id: string) => fetch(`http://127.0.0.1:${receiver.port}/`, { method: "POST", headers: delivery(PULL_REQUEST, { "x-github-delivery": id }).headers as Record<string, string>, body: PULL_REQUEST });
  return { queue, post, receiver };
}

test("HEY-414: with no socket handed, or one handed to another process, the receiver binds the port itself", async () => {
  assert.equal(handedSocket({}, 42), null);
  assert.equal(handedSocket({ LISTEN_PID: "41", LISTEN_FDS: "1" }, 42), null);
  assert.equal(handedSocket({ LISTEN_PID: "42", LISTEN_FDS: "0" }, 42), null);
  assert.equal(handedSocket({ LISTEN_PID: "42", LISTEN_FDS: "1" }, 42), 3, "POSITIVE CONTROL: its own pid takes fd 3");

  const directory = scratch();
  const secretFile = join(directory, "secret");
  writeFileSync(secretFile, `${SECRET}\n`);
  const started = await serve({ port: 0, secretFile, queue: join(directory, "q"), log: () => {}, env: { LISTEN_PID: "1", LISTEN_FDS: "1" } });
  const address = started.server.address();
  assert.ok(typeof address === "object" && address?.address === "127.0.0.1" && address.port > 0);
  await started.stop();
});

test("HEY-414: more than one handed socket, and one on another address or port, are refused by name", () => {
  assert.throws(() => handedSocket({ LISTEN_PID: "42", LISTEN_FDS: "2" }, 42), /LISTEN_FDS is 2/);
  assert.throws(() => refuseForeignSocket({ address: "0.0.0.0", family: "IPv4", port: 8787 }, 8787), /listens on 0\.0\.0\.0:8787, not 127\.0\.0\.1:8787/);
  assert.throws(() => refuseForeignSocket({ address: "127.0.0.1", family: "IPv4", port: 9000 }, 8787), /listens on 127\.0\.0\.1:9000/);
  assert.throws(() => refuseForeignSocket("/run/some.sock", 8787), /some\.sock/);
  assert.doesNotThrow(() => refuseForeignSocket({ address: "127.0.0.1", family: "IPv4", port: 8787 }, 8787));
});
