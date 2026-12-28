/** `GET /api/run-changes`: the news of every run since a time, and when each live run last did something. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { mcpDependenciesOf } from "../server/route-dependencies.ts";
import { CHANGES_MAX, runChangesRoute } from "./run-changes-route.ts";
import type { RunChangesRead } from "./run-changes-route.types.ts";

const NOW = Date.UTC(2026, 11, 4, 18);
const MINUTE = 60_000;

const QUEUE = {
  entries: [
    { ticket: { key: "K-1" }, phase: "running", idleSince: NOW - 9 * MINUTE },
    { ticket: { key: "K-2" }, phase: "running" },
    { ticket: { key: "K-3" }, phase: "queued" },
  ],
  runLog: {
    "K-1": [{ kind: "started", at: NOW - 30 * MINUTE }, { kind: "pr-opened", url: "u", at: NOW - 12 * MINUTE }],
    "K-9": [{ kind: "merged", url: "https://example.test/o/r/pull/1", at: NOW - 5 * MINUTE }, { kind: "finished", outcome: "crashed", at: NOW - 6 * MINUTE }],
  },
} as unknown as Queue;

const ask = (since: string | null, { method = "GET", path = "/api/run-changes", queue = QUEUE } = {}) =>
  runChangesRoute({ now: () => NOW, queue: () => queue }, { method, path, query: new URLSearchParams(since === null ? {} : { since }) });

const readSince = (minutes: number, queue: Queue = QUEUE): RunChangesRead => present(ask(String(NOW - minutes * MINUTE), { queue }), "the run-changes answer for minutes ago")[1] as RunChangesRead;

const blocked = (at: number, misses?: string[]) => ({ attempts: 0, blocked: { fault: "acceptance", command: "c", reason: "r", at, ...(misses !== undefined && { misses, body: "d" }) } });

test("the news after since is answered oldest first with each run's key, a dismissed run's too, and nothing else of the log", () => {
  assert.deepEqual(readSince(20).changes.map(({ key, kind }) => `${key} ${kind}`), ["K-9 finished", "K-9 merged"]);
  assert.deepEqual(readSince(40).changes.map(({ kind }) => kind), ["started", "finished", "merged"]);
});

test("latest says when each live run last did something: an idle one when it went idle, a busy one now, a queued one not at all", () => {
  const { latest } = readSince(20);
  assert.equal(latest["K-1"].at, NOW - 9 * MINUTE);
  assert.equal(latest["K-2"].at, NOW);
  assert.equal(latest["K-3"], undefined);
});

test("HEY-398: latest says a waiting run last did something when it went idle, and a run at a dialog when it stopped there", () => {
  const { latest } = readSince(20, {
    entries: [
      { ticket: { key: "K-1" }, phase: "running", working: { reason: "shell", at: NOW - 40 * MINUTE, idleSince: NOW - 25 * MINUTE, waiting: true } },
      { ticket: { key: "K-2" }, phase: "running", waiting: true },
    ],
    runLog: { "K-2": [{ kind: "needs-you", reason: "a menu", at: NOW - 15 * MINUTE }] },
  } as unknown as Queue);
  assert.deepEqual([latest["K-1"].at, latest["K-2"].at], [NOW - 25 * MINUTE, NOW - 15 * MINUTE]);
});

test("only the newest changes are answered", () => {
  const log = Array.from({ length: CHANGES_MAX + 5 }, (_, n) => ({ kind: "started", at: NOW - CHANGES_MAX - 5 + n }));
  const { changes } = readSince(1, { entries: [], runLog: { "K-1": log } } as unknown as Queue);
  assert.equal(changes.length, CHANGES_MAX);
  assert.equal(present(changes.at(-1), "the newest change of the run changes").at, NOW - 1);
});

testEach("a since that is no time is refused", [{ name: "none", since: null }, { name: "words", since: "yesterday" }], ({ since }) => {
  assert.equal(present(ask(since), "the run-changes answer for the since value")[0], 400);
});

testEach("any other request is not this route's", [{ name: "a POST", method: "POST", path: "/api/run-changes" }, { name: "another path", method: "GET", path: "/api/queue" }], ({ method, path }) => {
  assert.equal(ask("0", { method, path }), undefined);
});

test("a board that serves no queue serves no changes", () => {
  assert.equal(runChangesRoute({ now: () => NOW }, { method: "GET", path: "/api/run-changes", query: new URLSearchParams({ since: "0" }) }), undefined);
});

test("HEY-375: the send-backs since `since` are counted by kind, with the heads held back beside them, whether or not a run holds the pull request", () => {
  const stateDirectory = temporaryDirectory("run-changes-send-backs-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const record = (kind: string, minutes: number, isUnnamed?: true) => JSON.stringify({ at: NOW - minutes * MINUTE, url: `https://github.com/o/r/pull/${minutes}`, head: "h", kind, unnamed: isUnnamed });
  writeFileSync(join(stateDirectory, "tickets", "send-backs.jsonl"), `${[record("code", 1), record("code", 2, true), record("paperwork", 3), record("held", 4), record("held", 90), "half a li"].join("\n")}\n`);
  const lastThirtyMinutes = { method: "GET", path: "/api/run-changes", query: new URLSearchParams({ since: String(NOW - 30 * MINUTE) }) };
  const [, read] = present(runChangesRoute({ now: () => NOW, queue: () => QUEUE, stateDir: stateDirectory }, lastThirtyMinutes), "the run-changes answer for the last thirty minutes");
  assert.deepEqual((read as RunChangesRead).sendBacks, { code: 2, paperwork: 1, unnamed: 1, held: 1 });
});

test("HEY-393: the pull requests held for paperwork now are answered whatever `since` is, none for no record and null for one that cannot be read", () => {
  const stateDirectory = temporaryDirectory("run-changes-holds-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const holds = () => {
    const sinceNow = { method: "GET", path: "/api/run-changes", query: new URLSearchParams({ since: String(NOW) }) };
    const answer = present(runChangesRoute({ now: () => NOW, queue: () => QUEUE, stateDir: stateDirectory }, sinceNow), "the run-changes answer since the current time");
    return (answer[1] as RunChangesRead).paperworkHolds;
  };
  assert.deepEqual(holds(), []);
  const url = "https://github.com/o/r/pull/1";
  const reposts = { [`${url}@old`]: blocked(NOW - 9 * MINUTE, ["a"]), [`${url}@new`]: blocked(NOW - MINUTE, ["b"]), "https://github.com/o/r/pull/2@h": blocked(NOW) };
  const file = join(stateDirectory, "tickets", "reviewers.json");
  writeFileSync(file, JSON.stringify({ heads: {}, started: [], resumed: [], reposts }));
  assert.deepEqual(holds(), [{ url, head: "new", misses: ["b"], since: NOW - MINUTE, body: "d" }]);
  writeFileSync(file, "{ half");
  assert.equal(holds(), null);
});

test("HEY-427: the board's MCP routes are handed the pool's transcript times, and a running run is stamped with them", () => {
  const transcriptAt = () => NOW - 17 * MINUTE;
  const board = { pool: { transcriptAt }, deps: { settings: { providers: { blocks: { reviewer: { enabled: false } } }, clones: {} } }, settings: { stateDir: undefined }, paths: {}, store: { get: () => QUEUE }, now: () => NOW };
  const dependencies = mcpDependenciesOf(board as unknown as Parameters<typeof mcpDependenciesOf>[0]);
  const sinceNow = { method: "GET", path: "/api/run-changes", query: new URLSearchParams({ since: String(NOW) }) };
  const [, read] = present(runChangesRoute(dependencies, sinceNow), "the run-changes answer from the board's dependencies");
  assert.deepEqual((read as RunChangesRead).latest["K-2"], { at: NOW - 17 * MINUTE, what: "transcript entry" });
});
