import assert from "node:assert/strict";
import { existsSync,readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { QueueView } from "../../queue-view/queue-view.ts";
import type { WritersView } from "../../read-routes.ts";
import { creating,WRITER } from "../../server.test.support.ts";
import type { BoardDependencies } from "../../server.ts";
import { claimantOf } from "../../settings/instance-identity.ts";
import { board, inProgress,KEY, ticket } from "../board-fixture.ts";
import { dependencyUpdatesOf, idleBlockersOf, retroOf } from "./queue-sweeps.ts";

test("A11-255: the board's dependency sweep asks the writer for a major, records it beside the queue, and queues the ticket the run made with the saved choice", async () => {
  const host = createFakeCodeHost();
  host.seedPull("o/r", 9, { body: "https://github.com/x/y/releases/tag/v2.0.0", dependency: { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", author: DEPENDENCY_PULL_AUTHOR } });
  const dependencies = { codeHost: host, repositories: () => ["o/r"] };
  const served = board({ port: 4747, ticketSettings: WRITER, extra: dependencies, tracker: creating() });
  served.store.set({ ...served.store.get(), paused: false });
  const tracker = creating();
  const epicInA11: TicketSource = { ...tracker, read: async (key) => (key === "A11-251" ? { ...ticket(key), team: "A11" } as Ticket : tracker.read(key)) };
  const sweep = dependencyUpdatesOf(served, { settings: { ...served.settings, dependencyEpic: "A11-251" }, source: epicInA11, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), now: () => 7, pool: served.pool, ...dependencies });
  await sweep();
  await sweep();
  const [, writing] = await served.api("GET", "/api/writer", { body: {} }) as [number, WritersView];
  assert.equal(writing.runs.length, 1, "one request, however often it is swept");
  assert.equal(writing.runs[0].team, "A11", "the request carries the epic's team (A11-267)");
  const dependencyTickets = JSON.parse(readFileSync(join(served.dir, "dependency-tickets.json"), "utf8"));
  assert.equal(dependencyTickets.tickets["o/r:@x/y@2"].state, "requested");
  served.store.set({ ...served.store.get(), writers: present(served.store.get().writers, "the writer runs in the served store").map((run) => ({ ...run, phase: "finished" as const, finishedAt: 4, tickets: [{ key: "NBF-101", url: null, inPick: true }] })) });
  await served.api("POST", "/api/choice", { body: { model: "sonnet", effort: "low" } });
  await sweep();
  const [, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.deepEqual(queue.entries.map((entry) => [entry.ticket.key, entry.model, entry.effort]), [["NBF-101", "sonnet", "low"]], "queued like one a person adds, on the saved choice");
});

test("A11-432: the board's retro sweep does nothing while tickets.lessons is off: no model is asked and no lessons are written", async () => {
  const served = board({ port: 4747, ticketSettings: { lessons: false } });
  await retroOf(served, { settings: served.settings, now: () => 7 } as BoardDependencies)();
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons")), false);
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons-retro.json")), false);
});

test("A11-347: the board's idle-blocker sweep queues a ticket this instance claimed, on the saved choice, and wakes the pool; the same ticket claimed by nobody is left", async () => {
  const tracker = createFakeTracker([inProgress("NBF-9"), ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  served.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: false });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, blockers: [{ key: "NBF-9", state: "started", status: "In Progress", pulls: {} }] })) });
  await served.api("POST", "/api/choice", { body: { model: "sonnet", effort: "low" } });
  const sweep = idleBlockersOf(served, { settings: served.settings, source: tracker, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), codeHost: createFakeCodeHost(), now: () => 7, pool: served.pool } as BoardDependencies);
  served.ticks.length = 0;
  tracker.setClaimant("NBF-9", undefined);
  await sweep();
  assert.equal(served.store.get().entries.some((entry) => entry.ticket.key === "NBF-9"), false, "nobody claimed it: a person is on it");
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  await sweep();
  await sweep();
  const queued = served.store.get().entries.filter((entry) => entry.ticket.key === "NBF-9");
  assert.deepEqual(queued.map((entry) => [entry.phase, entry.model, entry.effort]), [["queued", "sonnet", "low"]], "queued once, on the saved choice");
  assert.ok(served.ticks.includes("tick"), "and the pool is woken");
});
