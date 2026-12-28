import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../plugins/contracts/code-host.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { dependencyUpdateSweep } from "../dependency-updates/sweep.ts";
import { defectRequests } from "../instance-health/watchdog-defect.ts";
import { HOUR_MS } from "../instance-health/watchdog-record.ts";
import type { WatchdogRecord } from "../instance-health/watchdog-record.types.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, writerEnded } from "../queue-store/queue.ts";
import { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { waitsPathOf } from "../unrouted-waits/state.ts";
import { unroutedWaitSweep } from "../unrouted-waits/sweep.ts";
import { REPO } from "./no-a11ign-defaults.test.support.ts";

const MINUTE = 60_000;
/** The start of a whole hour. */
const HOUR = Date.parse("2026-12-01T12:00:00Z");
const A11IGN = /A11-\d|a11ign\//;

/** A finished run whose reviewer posted no verdict: an unrouted wait once it has stood long enough. */
const unposted = { ticket: { key: "ENG-10" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "widgets", url: `https://github.com/${REPO}/pull/1` }] }, verdictNotPosted: "verdict not posted" } as unknown as Entry;

/** The board's two sweeps, with `settings`, over a project that is not a11ign's, with a Dependabot major open, three watchdog restarts in an hour and a wait nothing routes: everything that asks for a ticket (HEY-8). Its `ticks` are the first sight of the wait, then an hour on, when it has stood long enough to fire. The dependency sweep is wired here and not by `board.ts`, whose imports need a token; that `board.ts` passes the settings on is `unrouted-waits/sweep.test.ts`'s to show. */
function board(settings: Partial<TicketSettings>) {
  const stateDirectory = temporaryDirectory("no-a11ign-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const queuePath = join(stateDirectory, "tickets", "queue.json");
  const restarts = [5, 15, 25].map((minute) => ({ at: HOUR + minute * MINUTE, reason: "no-fill" as const, detail: "no fill" }));
  const record: WatchdogRecord = { count: restarts.length, restarts, unansweredSince: null };
  const host = createFakeCodeHost("fake-worker");
  host.seedPull(REPO, 9, { dependency: { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", author: DEPENDENCY_PULL_AUTHOR } });
  let queue: Queue = { ...emptyQueue(2), paused: false, entries: [unposted] };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const reads: string[] = [];
  const clock = { at: HOUR + 40 * MINUTE };
  const source = {
    read: async (key: string): Promise<Ticket | null> => { reads.push(key); return { key, title: key, team: "ENG" } as Ticket; },
    comment: async () => {},
  };
  const waits = unroutedWaitSweep({
    store, source, fixRunning: async () => "running", statePath: waitsPathOf(queuePath), dependencyPath: join(stateDirectory, "tickets", "dependency-tickets.json"), unanswered: () => [], now: () => clock.at, log: () => {}, reads: new RepeatedReads({ now: () => clock.at, calls: createCallLedger(() => clock.at), log: () => {} }),
  });
  const log: string[] = [];
  const dependency = dependencyUpdateSweep({
    codeHost: host, source: source as never, store, statePath: join(stateDirectory, "tickets", "dependency-tickets.json"), repositories: () => [REPO], clones: {},
    dependencyEpic: settings.dependencyEpic ?? null, toolRepository: settings.toolRepository ?? null, writer: () => ({ model: "opus", effort: "high" }), runChoice: () => ({ model: "sonnet", effort: "medium" }),
    queueTickets: () => {}, wake: () => {}, now: () => clock.at, log: (line) => void log.push(line), reads: new RepeatedReads({ now: () => clock.at, calls: createCallLedger(() => clock.at), log: (line) => void log.push(line) }), requests: (tickets) => [...defectRequests(record, clock.at), ...waits.requests(tickets)],
  });
  const ticks = async (): Promise<void> => {
    await waits.sweep();
    clock.at += HOUR_MS;
    await waits.sweep();
    await dependency();
  };
  const writers = () => store.get().writers ?? [];
  const finishWriters = () => {
    for (const [index, { id }] of writers().entries()) store.set(writerEnded(store.get(), id, { ended: { tickets: [{ key: `ENG-${20 + index}`, url: "https://linear.app/x/ticket", inPick: true }] }, now: clock.at }));
  };
  return { reads, log, ticks, dependency, writers, finishWriters };
}

test("HEY-8: with tickets.dependencyEpic and tickets.toolRepository unset, the board reads no ticket, asks the writer for nothing and names no a11ign ticket or repository", async () => {
  const rig = board({});
  await rig.ticks();
  await rig.dependency();
  const log = rig.log.join("\n");
  assert.deepEqual(rig.reads, [], "no ticket stands in for the unset epic");
  assert.deepEqual(rig.writers(), []);
  assert.equal(log.match(/tickets\.dependencyEpic is not set, so no board ticket is asked for/g)?.length, 1, "said once over two sweeps");
  assert.doesNotMatch(log, A11IGN);
});

test("HEY-8: with both set, every request the board makes is filed in the epic's team and names no a11ign ticket or repository", async () => {
  const rig = board({ dependencyEpic: "ENG-1", toolRepository: "acme/agent-org" });
  await rig.ticks();
  rig.finishWriters();
  await rig.dependency();
  const requests = rig.writers().map(({ request }) => request);
  for (const asked of [/a Dependabot major update/, /the watchdog restarted 3 times/, /a kind of wait on a person that nothing routes/]) assert.equal(requests.filter((text) => asked.test(text)).length, 1, String(asked));
  for (const text of requests) {
    assert.match(text, /\*\*Team:\*\* `ENG`/);
    assert.doesNotMatch(text, A11IGN);
  }
  assert.deepEqual(rig.reads.filter((key) => !/^ENG-2\d$/.test(key)), ["ENG-1", "ENG-1"], "beside the tickets its own writer runs made, the only ticket read is the project's own epic, once a sweep");
});
