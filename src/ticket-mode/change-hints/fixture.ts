// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the code host, the reviewer and the clock are injected fakes; the queue and cursor are files in a temporary folder
/** A board with one ended run and its open pull request, the webhook source over a queue file, and what a test reads of it (HEY-287). */
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { QueueLine } from "../../event-receiver.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { readRequests } from "./read-requests.ts";
import { webhookSource } from "./webhook-source.ts";
import type { HintedBoardOptions, Look, LookingDependencies, WindowEnd } from "./fixture.types.ts";

export const REPO = "a11ign/nbl-ui-netbox";
export const HEAD = "h1";
export const T0 = Date.parse("2026-12-23T10:00:00Z");

/** Lets the reads a hint started and nothing waited for finish. */
export const settled = async (): Promise<void> => { for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** NBF-1 finished with pull request 1 open at {@link HEAD}, its checks green unless `green` is false, and the source that reads the queue, its cursor at the end. */
export async function hintedBoard({ green = true }: HintedBoardOptions = {}) {
  const run = await endedRun();
  run.host.pullAt(run.url)!.settled = green;
  const heard = listening(run);
  await heard.look();
  const reads = (call: string): number => run.host.calls.filter((made) => made.startsWith(`${call} `)).length;
  return { ...run, ...heard, reads };
}

/**
 * NBF-1 as the board holds it once its worker pushed and ended, over a fake code host and reviewer.
 */
async function endedRun() {
  await loadReviewerGate();
  const clock = { now: T0 };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.now });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  finishOpen(fixture, url);
  const pool = fixture.restart({ codeHost: host, reviewer });
  return { clock, fixture, host, reviewer, pool, url, entry: () => fixture.store.get().entries[0] };
}

/**
 * Makes the fixture's one run finished, holding the pull request at `url` open.
 * @param fixture the pool over fakes
 * @param url the pull request's address
 */
function finishOpen(fixture: ReturnType<typeof poolFixture>, url: string): void {
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: T0, outcome, pullStates: { [url]: "open" } }] });
}

/**
 * The source and the read requests of `run` over a queue file of their own.
 * @param run the ended run
 */
function listening(run: Awaited<ReturnType<typeof endedRun>>) {
  const files = emptyQueueFiles();
  const logged: string[] = [];
  const windows: WindowEnd[] = [];
  const log = (said: string): void => void logged.push(said);
  const look = lookingWith(run, files.paths, { log, later: (later) => { windows.push(later); } });
  return { ...files.paths, logged, windows, beat: files.beat, look, ...driving(files.paths.queuePath, windows, look) };
}

/**
 * A look of the webhook source over `paths`, whose hints ask the pool of `run` for their reads.
 * @param run the ended run
 * @param paths the queue and the cursor
 * @param dependencies the log and the windows' timer
 */
function lookingWith(run: Awaited<ReturnType<typeof endedRun>>, paths: ReturnType<typeof emptyQueueFiles>["paths"], dependencies: LookingDependencies): Look {
  const source = webhookSource({ ...paths, now: () => run.clock.now, log: dependencies.log, schedule: () => noStop });
  const report = readRequests({ reads: run.pool.hintedReads(), ...dependencies });
  return async () => {
    await source.look(report);
    await settled();
  };
}

/** A timer that never stops, for a source that the test looks at by hand. */
const noStop = (): void => undefined;

/** An empty queue in a folder of its own, its receiver just heard from, and `beat`, which writes the heartbeat. */
function emptyQueueFiles() {
  const folder = temporaryDirectory("change-hints-");
  const paths = { queuePath: join(folder, "queue.jsonl"), cursorPath: join(folder, "cursor") };
  const beat = (at: number): void => writeFileSync(`${paths.queuePath}.alive`, `${new Date(at).toISOString()}\n`);
  beat(T0);
  writeFileSync(paths.queuePath, "");
  return { paths, beat };
}

/**
 * Deliveries stored in the queue and looked at, and the end of the oldest read window.
 * @param queuePath the queue
 * @param windows the open read windows
 * @param look the look at the queue
 */
function driving(queuePath: string, windows: WindowEnd[], look: Look) {
  const deliver = async (...deliveries: Partial<QueueLine>[]): Promise<void> => {
    appendFileSync(queuePath, deliveries.map((delivery) => `${JSON.stringify(line(delivery))}\n`).join(""));
    await look();
  };
  const endWindow = async (): Promise<void> => {
    windows.shift()?.();
    await settled();
  };
  return { deliver, endWindow };
}

/** A stored delivery about pull request 1, with `over` in place of its fields. */
export const line = (over: Partial<QueueLine> = {}): QueueLine => ({ deliveryId: "d-1", event: "pull_request", action: "synchronize", repo: REPO, number: 1, sha: HEAD, receivedAt: new Date(T0).toISOString(), ...over });
