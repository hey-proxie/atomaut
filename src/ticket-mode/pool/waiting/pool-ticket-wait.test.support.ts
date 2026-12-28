// @ts-check
/** module: the board's pool with NBF-1 running and NBF-2 held behind its files, for the tests of a worker's wait on a ticket */
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { Clock, Fixture, Written } from "./pool-ticket-wait.test.support.types.ts";

export const WAITER = "NBF-1";
export const BLOCKER = "NBF-2";
const FILES = ["lab:middleware/runtime/main.py", "lab:middleware/README.md", "lab:middleware/src/", "lab:middleware-spike.yml"];
const flush = () => poolWorkSettled();
export const T0 = Date.UTC(2026, 9, 25, 12, 3, 0);

/**
 * The board's pool over a tracker that holds both tickets, with NBF-1 and NBF-2 queued on the same files: NBF-1 starts, and NBF-2 is held behind its files.
 * A run the pass starts is listed working, as its agent is: the passes a start wakes would otherwise read it as gone from herdr.
 * @param source the tracker the pool reads
 * @param keys the keys of the tickets the pool is given
 */
export async function deadlock(source: TicketSource & Partial<ReturnType<typeof createFakeTracker>>, keys = [WAITER, BLOCKER]) {
  const clock = { now: T0 };
  const made = poolFixture({ keys, now: () => clock.now, source, max: 3 });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, paths: FILES })) });
  await made.pool.tick();
  made.status.set(herdrName(WAITER), "working");
  await made.pool.tick();
  return { ...made, ...driverOf(made, clock), ...readingsOf(made) };
}

/** What moves the pool of `made` on: a worker's outcome, and a pass a minute of `clock` later. */
function driverOf(made: Fixture, clock: Clock) {
  const pass = () => passed(made, clock);
  const write = async (key: string, outcome: Record<string, unknown>) => {
    writeOutcome(made, { key, outcome, at: clock.now });
    await pass();
  };
  return { clock: () => clock.now - T0, write, pass };
}

/** One pass of the pool of `made`, a minute of `clock` later, each run it starts listed working. */
async function passed(made: Fixture, clock: Clock) {
  Object.assign(clock, { now: clock.now + 60_000 });
  for (const entry of made.store.get().entries) if (!made.status.has(herdrName(entry.ticket.key))) made.status.set(herdrName(entry.ticket.key), "working");
  await made.pool.tick();
  await flush();
}

/** The worker of `key` on the pool of `made` writes `outcome` at `at` and goes idle. */
function writeOutcome(made: Fixture, { key, outcome, at }: Written) {
  const file = join(ticketDirectory(made.settings, key), "outcome.json");
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(at), new Date(at));
  made.status.set(herdrName(key), "idle");
}

/** What the tests read of the pool of `made`. */
function readingsOf(made: Fixture) {
  const starts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("start"));
  const closes = () => made.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close"));
  const statusOf = (key: string) => runStatus(made.entry(key), made.store.get().entries);
  return { starts, closes, statusOf };
}

/** NBF-1's worker finds that it needs NBF-2's work, and declares the wait. */
export const WAITS_ON_BLOCKER = { kind: "working", reason: "step 2 needs NBF-2's step 3", waitingOn: [{ ticket: BLOCKER, until: "done" }] };

export const tracker = () => createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]);
