// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the store is a temporary directory and a clock the test moves
import { test } from "node:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createLastKnown, lastKnownDirectory, MOST_PATHS, REWRITE_AFTER_MS, WRITE_GAP_MS } from "./last-known.ts";
import assert from "node:assert/strict";

const TICKETS = [{ key: "A11-1", title: "one" }];
const AGENTS = "agents";
const OPENED_AT = Date.parse("2026-10-24T10:00:00.000Z");

test("an answer is recalled with the time it was read, and a new store on the same directory recalls the same", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  const first = createLastKnown(directory, { now: () => OPENED_AT });
  assert.equal(first.recall("personal", AGENTS, "/api/tickets"), undefined, "nothing was read yet");
  first.remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  assert.deepEqual(first.recall("personal", AGENTS, "/api/tickets"), { value: TICKETS, readAt: "2026-10-24T10:00:00.000Z" });
  const restarted = createLastKnown(directory);
  assert.deepEqual(restarted.recall("personal", AGENTS, "/api/tickets"), { value: TICKETS, readAt: "2026-10-24T10:00:00.000Z" }, "it survives a restart");
  assert.equal(restarted.recall("work", AGENTS, "/api/tickets"), undefined, "one connection's answer is not another's");
  assert.equal(restarted.recall("personal", AGENTS, "/api/queue"), undefined, "nor one path's another's");
});

test("an answer read from another ssh target is not recalled, so a connection pointed at another host shows nothing of the old one", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  createLastKnown(directory).remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  const repointed = createLastKnown(directory);
  assert.equal(repointed.recall("personal", "me@elsewhere", "/api/tickets"), undefined);
  assert.deepEqual(repointed.recall("personal", AGENTS, "/api/tickets")?.value, TICKETS);
});

test("the file is private to its owner, in a private directory, one file per connection", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  const store = createLastKnown(directory);
  store.remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  store.remember("work", AGENTS, { path: "/api/tickets", value: [] });
  assert.deepEqual(readdirSync(directory).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["personal.json", "work.json"], "no temporary file is left behind");
  assert.equal(statSync(join(directory, "personal.json")).mode & 0o777, 0o600);
  assert.equal(statSync(directory).mode & 0o777, 0o700);
});

test("a file that cannot be read counts as empty, and the next good answer overwrites it", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  mkdirSync(directory, { recursive: true });
  const entry = { value: 1, identity: AGENTS };
  for (const bad of ["not json", "[]", "null", JSON.stringify({ "/api/tickets": entry }), JSON.stringify({ "/api/tickets": { ...entry, readAt: "yesterday" } }), JSON.stringify({ "/api/tickets": { readAt: "2026-10-24T10:00:00.000Z", value: 1 } })]) assertOverwrittenAfter(directory, bad);
});

function assertOverwrittenAfter(directory: string, bad: string): void {
  writeFileSync(join(directory, "personal.json"), bad);
  const store = createLastKnown(directory);
  assert.equal(store.recall("personal", AGENTS, "/api/tickets"), undefined, bad);
  store.remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  assert.deepEqual(createLastKnown(directory).recall("personal", AGENTS, "/api/tickets")?.value, TICKETS, `${bad} is overwritten`);
}

test("a connection name that is not a plain name is refused, so it can never leave the directory", () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("last-known-")));
  assert.throws(() => store.remember("../escape", AGENTS, { path: "/api/tickets", value: TICKETS }), /not a connection name/);
  assert.throws(() => store.recall("a/b", AGENTS, "/api/tickets"), /not a connection name/);
});

test("an answer that did not change is written again only after a minute, and one that changed at once", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  let now = OPENED_AT;
  const store = createLastKnown(directory, { now: () => now, writeGapMs: 0 });
  const file = join(directory, "personal.json");
  store.remember("personal", AGENTS, { path: "/api/queue", value: { entries: [] } });
  const first = readFileSync(file, "utf8");
  now += 5_000;
  store.remember("personal", AGENTS, { path: "/api/queue", value: { entries: [] } });
  assert.equal(readFileSync(file, "utf8"), first, "the same answer five seconds on leaves the file alone");
  assert.equal(store.recall("personal", AGENTS, "/api/queue")?.readAt, "2026-10-24T10:00:05.000Z", "memory holds the latest time");
  now += 5_000;
  store.remember("personal", AGENTS, { path: "/api/queue", value: { entries: [{ key: "A11-1" }] } });
  assert.match(readFileSync(file, "utf8"), /A11-1/, "a changed answer is written at once");
  now += REWRITE_AFTER_MS;
  store.remember("personal", AGENTS, { path: "/api/queue", value: { entries: [{ key: "A11-1" }] } });
  assert.match(readFileSync(file, "utf8"), new RegExp(new Date(now).toISOString()), "an unchanged answer is written again after a minute");
});

test("changes inside the write gap are written when it ends, not on every change", async () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  const gap = 40;
  const store = createLastKnown(directory, { writeGapMs: gap });
  const file = join(directory, "personal.json");
  store.remember("personal", AGENTS, { path: "/api/queue", value: { n: 1 } });
  store.remember("personal", AGENTS, { path: "/api/queue", value: { n: 2 } });
  store.remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  assert.match(readFileSync(file, "utf8"), /"n":1/, "the first answer was written at once, the rest are waiting");
  await new Promise((done) => setTimeout(done, gap * 3));
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual([saved["/api/queue"].value, saved["/api/tickets"].value], [{ n: 2 }, TICKETS], "the gap's changes are all there once it ends");
  assert.equal(WRITE_GAP_MS > 0, true);
});

test("a connection keeps at most the newest paths", () => {
  const directory = lastKnownDirectory(temporaryDirectory("last-known-"));
  const store = createLastKnown(directory, { writeGapMs: 0 });
  for (let page = 0; page < MOST_PATHS + 5; page += 1) store.remember("personal", AGENTS, { path: `/api/page${page}`, value: [page] });
  assert.equal(store.recall("personal", AGENTS, "/api/page0"), undefined, "the oldest was dropped");
  assert.deepEqual(store.recall("personal", AGENTS, `/api/page${MOST_PATHS + 4}`)?.value, [MOST_PATHS + 4]);
  const saved: object = JSON.parse(readFileSync(join(directory, "personal.json"), "utf8"));
  assert.equal(Object.keys(saved).length, MOST_PATHS);
});

test("a directory that cannot be written leaves the answer in memory, and does not throw", () => {
  const root = temporaryDirectory("last-known-");
  writeFileSync(join(root, "blocked"), "a file where the directory should be");
  const store = createLastKnown(join(root, "blocked", "last-known"));
  store.remember("personal", AGENTS, { path: "/api/tickets", value: TICKETS });
  assert.deepEqual(store.recall("personal", AGENTS, "/api/tickets")?.value, TICKETS);
});
