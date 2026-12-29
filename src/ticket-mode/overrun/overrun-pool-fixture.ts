/**
 * module: the board over one pull request whose checks run too long (HEY-278), as the overrun's pool tests drive it
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { checkNote } from "../board-view/run-reason.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { sweepMergeHolds } from "../merge-holds/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { flakesPath, readFlakes } from "../pull-reading/flakes.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import { type Entry, replace } from "../queue/queue-entries-and-outcomes.ts";
import type { OverrunSetup, SeededBoard, World } from "./overrun-pool.types.ts";

export const MINUTE = 60_000;
export const START = Date.parse("2026-12-22T15:17:47Z");
export const REPOSITORY = "hey-proxie/atomaut";
export const duplicate = (job: number): string => `https://github.com/${REPOSITORY}/actions/runs/51093527999/job/${job}`;
export const URL = fakePullUrl(REPOSITORY, 2572);
const KEY = "HEY-272";
export const HEAD = "8e702f39".padEnd(40, "0");
export const AT = "8e702f39";
/** The job of `ui` at the run's attempt number `attempt`. */
export const jobAt = (attempt: number): string => `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/${attempt}`;
/** The job of the `gate` that a cancel leaves behind. */
export const GATE = `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/9`;
/** `ui` took 4 minutes in each of its last five runs. */
export const PAST = [4, 4, 4, 4, 4].map((minutes) => minutes * MINUTE);

export const NOTHING_ON_HEAD: Partial<PullFeedback> = { running: [], failing: [], failures: [], failedAt: null, pendingRequired: [], cancelledRequired: [], cancelled: [] };
export const GREEN = NOTHING_ON_HEAD;
/** What the head shows once a cancel ended the run: `ui` and the `gate` behind it are cancelled. */
export const CANCELLED: Partial<PullFeedback> = { ...NOTHING_ON_HEAD, pendingRequired: ["gate"], cancelledRequired: [{ name: "gate", detailsUrl: GATE }], cancelled: [{ name: "ui", detailsUrl: jobAt(1) }, { name: "gate", detailsUrl: GATE }] };
/** What the head shows while `ui` runs at `attempt`, since `startedAt`: the cancelled gate of the attempt before stays there on a rerun. */
export const runningUi = (attempt: number, startedAt: number): Partial<PullFeedback> => ({ ...(attempt === 1 ? { ...NOTHING_ON_HEAD, pendingRequired: ["ui"] } : { ...CANCELLED, cancelled: [{ name: "gate", detailsUrl: GATE }] }), running: [{ name: "ui", startedAt, detailsUrl: jobAt(attempt) }] });
/** What the head shows once `ui` failed at `attempt`, at `failedAt`, and the gate with it. */
export const failedUi = (attempt: number, failedAt: number): Partial<PullFeedback> => ({ ...NOTHING_ON_HEAD, failing: ["gate"], failures: [{ name: "ui", detailsUrl: jobAt(attempt) }, { name: "gate", detailsUrl: GATE }], failedAt });

/** The board over the ticket finished on pull request #2572, on a paused queue so that a round stays queued. `known` is the record its head already has, `standing` what else the host says of the pull request, and `past` how long `ui` took before. `watch` is one watch some minutes later with the head showing what it is given, `round` the round the board queued or null, and `reruns` every attempt it made to run the check again, by either way it reruns. */
export function world({ known, standing = {}, past = PAST }: OverrunSetup = {}) {
  const board = seededBoard(standing, past);
  if (known !== undefined) board.change({ checkHeads: { [URL]: known } });
  const { clock, host, fixture } = board;
  return { clock, host, checks: host.checksAndClaims, entry: () => fixture.entry(KEY), change: board.change, ...drivingOf(board, standing), ...readingOf(board), ...holdingOf(board) };
}

/** The clock, the code host of pull request #2572 and the pool of a board whose ticket finished on it; `standing` and `past` are as in {@link world}. */
function seededBoard(standing: Partial<PullFeedback>, past: readonly number[]): SeededBoard {
  const clock = { ms: START };
  const host = seededHost(standing, past);
  const fixture = poolFixture({ keys: [KEY], now: () => clock.ms, clones: { atomaut: "/repos/atomaut" } });
  const finished = finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "atomaut", url: URL }] }, { at: START - 10 });
  fixture.store.set({ ...finished, paused: true });
  const change = (over: Partial<Entry>) => fixture.store.set(replace(fixture.store.get(), KEY, (entry) => ({ ...entry, ...over })));
  const hostFile = join(fixture.root, "host.json");
  writeFileSync(hostFile, "{}");
  const restarted = () => fixture.restart({ codeHost: host, hostFile });
  return { clock, host, fixture, change, restarted, running: { pool: restarted() } };
}

/** The fake code host holding pull request #2572 with what `standing` says of it, which knows how long `ui` took in the `past`. */
function seededHost(standing: Partial<PullFeedback>, past: readonly number[]) {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 2572, { head: HEAD, feedback: standing });
  for (const attempt of [1, 2, 3]) host.checksAndClaims.usualDurations.set(jobAt(attempt), past);
  return host;
}

/** What drives `board`, whose pull request shows `standing` beside what a watch is given: a watch, a hinted read and a restart. */
function drivingOf(board: SeededBoard, standing: Partial<PullFeedback>) {
  const { clock, host, running, restarted } = board;
  return {
    watch: async (minutes: number, shows: Partial<PullFeedback>) => {
      clock.ms += minutes * MINUTE;
      present(host.pullAt(URL), "the pull request at the address").feedback = { ...standing, ...shows };
      await running.pool.watchFeedback();
    },
    hint: () => running.pool.hintedReads().readPulls([URL]),
    restart: () => { running.pool = restarted(); },
  };
}

/** The board's state directory, and `sweep`: one pass of its merge holds over the `host`, `fixture` and `clock` of the board, which lifts what nothing wants now. */
function holdingOf({ host, fixture, clock }: SeededBoard) {
  const context = { codeHost: host, store: fixture.store, settings: fixture.settings, ownLogin: { value: null }, now: () => clock.ms } as unknown as PoolContext;
  return { stateDir: fixture.settings.stateDir, sweep: async () => { await sweepMergeHolds(context); } };
}

/** What is read of `board`. */
function readingOf(board: SeededBoard) {
  const { host, fixture } = board;
  const entry = () => fixture.entry(KEY);
  return {
    record: () => entry().checkHeads?.[URL],
    card: () => checkNote(entry() as unknown as ViewEntry),
    flakes: () => { const read = readFlakes(flakesPath(fixture.settings.stateDir)); return "flakes" in read ? read.flakes : read; },
    round: () => (entry().phase === "queued" ? entry().feedback ?? "" : null),
    reruns: () => [...host.checksAndClaims.reruns, ...host.checksAndClaims.runReruns],
  };
}

/** The first overrun of `board`: `ui` has run 14 minutes, the board stops it, the run ends, and the board reruns it. */
export async function overrunOnce(board: World): Promise<void> {
  await board.watch(14, runningUi(1, START));
  await board.watch(1, CANCELLED);
}

/** The second overrun of `board`, 13 minutes into the attempt that began at the rerun: stopped, and the run ends. */
export async function overrunAgain(board: World): Promise<void> {
  const startedAt = board.clock.ms;
  await board.watch(13, runningUi(2, startedAt));
  await board.watch(1, CANCELLED);
}

/** Ends the round of `board` with nothing pushed, `asked` minutes after it began. */
export function endRound(board: World): void {
  const startedAt = board.clock.ms;
  const { clock } = board;
  clock.ms += 5 * MINUTE;
  board.change({ phase: "finished", startedAt, finishedAt: clock.ms, outcome: { kind: "ready-pr", prs: [{ repo: "atomaut", url: URL }] } } as Partial<Entry>);
}
