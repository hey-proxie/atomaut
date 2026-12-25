// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the fetch, the App and its key are handed in; the account lookup is only in the import graph
/**
 * Asking GitHub for a failed delivery again (HEY-414), against a fake GitHub: the fetch is a recorder, the key is made for the run, and the ledger is a file of a temporary directory.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Fetch } from "../../event-tunnel.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MAX_ASKS_PER_LOOK, REDELIVERY_LOOK_MS, redeliveryLook, startRedelivery } from "./redelivery.ts";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const MINUTE = 60_000;
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });

type Attempt = { id: string; guid: string; event?: string; status_code?: number; minutesAgo?: number };

const listing = (attempts: Attempt[]) => `[${attempts.map(({ id, guid, event = "pull_request", status_code = 502, minutesAgo = 1 }) =>
  `{"id":${id},"guid":"${guid}","event":"${event}","action":null,"status":"failed","status_code":${status_code},"delivered_at":"${new Date(NOW - minutesAgo * MINUTE).toISOString()}"}`).join(",")}]`;

/** A board over `attempts`, whose receiver has stored `stored`. */
function board(attempts: Attempt[], { stored = [] as string[] } = {}) {
  const directory = temporaryDirectory("redelivery-");
  const keyPath = join(directory, "app.pem");
  writeFileSync(keyPath, privateKey);
  const queuePath = join(directory, "queue.jsonl");
  if (stored.length > 0) writeFileSync(`${queuePath}.seen`, `${stored.join("\n")}\n`);
  const calls: string[] = [];
  const logged: string[] = [];
  const world = { now: NOW, broken: false, attempts };
  const fetch: Fetch = async (url, { method }) => {
    calls.push(`${method} ${url.replace("https://api.github.com", "")}`);
    if (world.broken) return { status: 500, text: async () => "" };
    return method === "POST" ? { status: 202, text: async () => "" } : { status: 200, text: async () => listing(world.attempts) };
  };
  const deps = { app: { appId: "1", keyPath }, queuePath, log: (line: string) => { logged.push(line); }, now: () => world.now, every: () => () => {}, fetch };
  const asked = () => calls.filter((call) => call.startsWith("POST")).map((call) => call.split("/")[4]);
  return { world, calls, logged, asked, deps, look: redeliveryLook(deps) };
}

test("HEY-414: a failed delivery the receiver never stored is asked for, by its whole id", async () => {
  const host = board([{ id: "9223372036854775807", guid: "lost" }]);
  await host.look();
  assert.deepEqual(host.calls, ["GET /app/hook/deliveries?per_page=100&status=failure", "POST /app/hook/deliveries/9223372036854775807/attempts"]);
  assert.match(host.logged.join("\n"), /asked GitHub to send pull_request lost again \(it got 502\)/);
});

test("HEY-414: a stored delivery, the receiver's own refusal, an event it does not store and one over an hour old are left", async () => {
  const host = board([
    { id: "1", guid: "stored" },
    { id: "2", guid: "refused", status_code: 401 },
    { id: "3", guid: "push", event: "push" },
    { id: "4", guid: "old", minutesAgo: 61 },
    { id: "5", guid: "wanted", minutesAgo: 59 },
  ], { stored: ["stored"] });
  await host.look();
  assert.deepEqual(host.asked(), ["5"]);
});

test("HEY-414: one delivery is asked for once for its GUID, not again within 5 minutes, and not after 3 attempts", async () => {
  const host = board([{ id: "2", guid: "g" }, { id: "1", guid: "g", minutesAgo: 2 }]);
  await host.look();
  assert.deepEqual(host.asked(), ["2"]);
  host.world.now += 4 * MINUTE;
  await host.look();
  assert.deepEqual(host.asked(), ["2"], "asked 4 minutes ago");
  host.world.now += MINUTE;
  await host.look();
  assert.deepEqual(host.asked(), ["2", "2"]);
  host.world.now += 5 * MINUTE;
  host.world.attempts = [{ id: "3", guid: "g" }, ...host.world.attempts];
  await host.look();
  assert.deepEqual(host.asked(), ["2", "2"], "3 attempts are in the list");
});

test("HEY-414: at most 20 are asked for in a look", async () => {
  const host = board(Array.from({ length: MAX_ASKS_PER_LOOK + 5 }, (_, index) => ({ id: String(index), guid: `g${index}` })));
  await host.look();
  assert.equal(host.asked().length, 20);
});

test("HEY-414: a failing call is logged once until a look succeeds, and nothing is thrown", async () => {
  const host = board([]);
  host.world.broken = true;
  await host.look();
  await host.look();
  assert.equal(host.logged.length, 1);
  assert.match(host.logged[0], /could not be asked for again: .*answered 500/);
  host.world.broken = false;
  await host.look();
  host.world.broken = true;
  await host.look();
  assert.equal(host.logged.length, 2);
});

test("HEY-414: with no App it says once why nothing is asked for, and starts no timer", () => {
  const host = board([]);
  const timers: number[] = [];
  startRedelivery({ ...host.deps, app: null, every: (_, ms) => { timers.push(ms); return () => {}; } });
  assert.equal(host.logged.length, 1);
  assert.match(host.logged[0], /not asked for again: `github\.identity\.scheduler` declares no GitHub App/);
  assert.deepEqual(timers, []);
});

test("HEY-414: with an App it looks every minute, and not at the start", () => {
  const host = board([]);
  const timers: number[] = [];
  startRedelivery({ ...host.deps, every: (_, ms) => { timers.push(ms); return () => {}; } });
  assert.deepEqual(timers, [REDELIVERY_LOOK_MS]);
  assert.equal(REDELIVERY_LOOK_MS, MINUTE);
  assert.deepEqual(host.calls, []);
});
