// @ts-check
/**
 * The share of the host `atomaut budget` takes (HEY-143): from the jobserver, or, when the board does not answer, from this machine's own figures.
 *
 * A BOARD THAT DOES NOT ANSWER NEVER BLOCKS A WORKER ON A HOST WITH MEMORY TO GIVE: the command then estimates from the host itself, says so, and grants itself what it estimates. It first tries again for up to
 * {@link RETRY_WINDOW_MS}, since a board that restarts for an update is back within a few seconds (HEY-339).
 *
 * A SHARE WHOSE PROCESS STAYS IS KEPT TOLD TO THE BOARD (`share-hold.ts`), whether the board gave it or not.
 *
 * ON A HOST UNDER ITS MEMORY FLOOR IT WAITS (HEY-249), since that is when the board falls silent: an ask that waits asks the board again until it is granted or the host is no longer short, and any other is refused.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { type Budget, BYTES_PER_GB, gigabytes } from "./budget.ts";
import type { JobserverClient } from "./client.ts";
import type { Answer, Ask, HoldAsk } from "./desk.ts";
import type { Lease } from "./ledger.ts";
import { keptHeld } from "./share-hold.ts";
import { REASON_LIMIT } from "./socket.ts";

export const NOT_ANSWERING = "board not answering: local estimate";

/** The lease id an `acquire` the board never saw is given. */
export const LOCAL_LEASE = "local";

/** How long a short host's silent board is left before it is asked again. */
export const SILENT_RETRY_MS = 5_000;

/** Before a local estimate the board is asked again this often, at most {@link RETRIES} times, and none later than {@link RETRY_WINDOW_MS} after the first attempt but the first retry. */
export const RETRY_MS = 1_000;
export const RETRIES = 10;
export const RETRY_WINDOW_MS = 10_000;

/** How a share is come by: the jobserver, which rejects when it does not answer, this machine's own estimate, where its notes go, the host's journal (nowhere when absent), and how it waits (a timer when absent). */
export type ShareSeams = Readonly<{ connect: () => Promise<JobserverClient>; local: () => Promise<Budget>; err: (line: string) => void; journal?: (line: string) => void; pause?: (ms: number) => Promise<unknown> }>;

/** A share of the host: its figures, the lease it is held by, and how to give it back by closing. */
export type Share = Readonly<{ lease: string; jobs: number; memoryBytes: number; perJobBytes?: number; coreCut?: true; close: () => void }>;

export type Refused = Readonly<{ refused: string }>;

/** The share the board gives `ask` through `seams`, waiting for it when the ask says so; or why it is refused. A board that does not answer gives a local one, but on a short host. */
export async function shareOf(seams: ShareSeams, ask: Ask): Promise<Share | Refused> {
  return shareFrom(seams, ask, { reached: await reachedBoard(seams, ask), tell: (why) => seams.err(`budget: ${why}; waiting`) });
}

type Asked = Readonly<{ client: JobserverClient; answer: Answer }>;

/** The board's answer, or why there is none. */
type Reached = Readonly<{ ok: true; value: Asked }> | Readonly<{ ok: false; why: string }>;

/** The share of `ask` through `seams` from what was `reached`; `tell` says why the first time it waits for a short host. */
async function shareFrom(seams: ShareSeams, ask: Ask, { reached, tell }: Readonly<{ reached: Reached; tell: (why: string) => void }>): Promise<Share | Refused> {
  if (reached.ok) return boardShare(seams, ask, reached.value);
  const budget = await seams.local();
  if (budget.short !== true) return localShare(seams, ask, { budget, why: reached.why });
  const why = `${NOT_ANSWERING}; ${budget.reason}`;
  if (ask.wait !== true) return { refused: why };
  tell(why);
  await (seams.pause ?? sleep)(SILENT_RETRY_MS);
  return shareFrom(seams, ask, { reached: await reachedBoard(seams, ask, { since: performance.now(), tried: RETRIES + 1 }), tell: () => {} });
}

/** The attempts at a board that has not answered: when the first one was made, and how many there are with the one under way. */
type Outage = Readonly<{ since: number; tried: number }>;

/** The board's answer to `ask` through `seams`, trying again while the `outage` allows. A board that said the ask waits was there, so its going away starts a new outage. */
async function reachedBoard(seams: ShareSeams, ask: Ask, outage: Outage = { since: performance.now(), tried: 1 }): Promise<Reached> {
  let waited = false;
  const asked = await attemptAsync(() => askBoard(seams, ask, () => void (waited = true)));
  if (asked.ok) return asked;
  const { since, tried } = waited ? { since: performance.now(), tried: 1 } : outage;
  const spent = performance.now() - since;
  const isLate = tried > 1 && spent + RETRY_MS > RETRY_WINDOW_MS;
  if (tried > RETRIES || isLate) return { ok: false, why: `${messageOf(asked.error)}, after ${tried} attempt${tried === 1 ? "" : "s"} in ${Math.round(spent / 1000)} s` };
  await (seams.pause ?? sleep)(RETRY_MS);
  return reachedBoard(seams, ask, { since, tried: tried + 1 });
}

/** The share the board's `answer` to `ask` gives through `seams`, on the `client` that holds it, or why it is refused. */
function boardShare(seams: ShareSeams, ask: Ask, { client, answer }: Asked): Share | Refused {
  if (!answer.ok) {
    client.close();
    return { refused: answer.reason };
  }
  const { id, coreCut, jobs, memoryBytes, elastic } = answer.lease;
  const share: Share = { lease: id, ...(coreCut === undefined ? {} : { coreCut }), jobs, memoryBytes, close: client.close, ...(elastic === undefined ? {} : { perJobBytes: elastic.perJobBytes }) };
  return ask.detached === true ? share : keptHeld(seams, share, { held: heldAsBoardGave(ask, answer.lease), client });
}

/** What the holder of the `lease` the board gave `ask` tells a board that no longer has it. PURE. */
function heldAsBoardGave(ask: Ask, lease: Lease): HoldAsk {
  const { pid, scope } = ask;
  const { name, jobs, memoryBytes, at, asked, single, elastic, baselineBytes } = lease;
  return { pid, name, ...(scope === undefined ? {} : { scope }), jobs, memoryBytes, at, ...(asked === undefined ? {} : { asked }), ...(single === undefined ? {} : { single }), ...(elastic === undefined ? {} : { elastic }), baselineBytes };
}

/** The board's answer to `ask` through `seams`, on the connection that holds it, telling `onWaiting` when it says the ask waits. REJECTS when the board does not answer, its connection closed: left open it would keep this process alive, and hold a late grant. */
async function askBoard(seams: ShareSeams, ask: Ask, onWaiting: () => void): Promise<Asked> {
  const client = await seams.connect();
  const asked = await attemptAsync(() => client.acquire(ask, (reason) => {
    onWaiting();
    seams.err(`budget: ${reason}; waiting`);
  }));
  if (asked.ok) return { client, answer: asked.value };
  client.close();
  throw asked.error;
}

/** What this machine's estimate is used with: its `budget`, and `why` the board's is not. */
type Estimate = Readonly<{ budget: Budget; why: string }>;

/** The share the `estimate`, a `budget` and `why` it is used, gives `ask`, noted on `seams` and in the journal: the jobs it declared cut to the memory the estimate holds at the memory it named for each, or a gigabyte (HEY-246). Never under one job and a gigabyte, so a command always has something to size a pool from. */
function localShare(seams: ShareSeams, ask: Ask, estimate: Estimate): Share {
  const { budget, why } = estimate;
  const { jobs, memoryBytes } = estimatedFigures(ask, budget);
  seams.err(`budget: ${NOT_ANSWERING} (${why})`);
  seams.journal?.(`local estimate for ${ask.name}: ${jobs} jobs, ${gigabytes(memoryBytes)}; the board did not answer: ${why}`);
  const share: Share = { lease: LOCAL_LEASE, jobs, memoryBytes, close: () => {} };
  return ask.detached === true ? share : keptHeld(seams, share, { held: heldAsEstimated(ask, share, why), client: null });
}

/** The jobs and memory that `budget` gives `ask`. PURE. */
function estimatedFigures(ask: Ask, budget: Budget): Readonly<{ jobs: number; memoryBytes: number }> {
  const free = Math.max(1, budget.jobs);
  const declared = ask.elastic === true ? Math.min(ask.jobs ?? free, free) : (ask.jobs ?? free);
  const perJob = ask.jobs !== undefined && ask.memoryBytes !== undefined ? ask.memoryBytes / ask.jobs : BYTES_PER_GB;
  const jobs = Math.max(1, Math.min(declared, Math.floor(budget.memoryBytes / perJob)));
  const named = ask.memoryBytes ?? Math.max(BYTES_PER_GB, budget.memoryBytes);
  return { jobs, memoryBytes: jobs < (ask.jobs ?? declared) ? Math.round(jobs * perJob) : named };
}

/** What the holder of the local `share` of `ask` tells the board once it answers; `why` it did not. */
function heldAsEstimated(ask: Ask, share: Share, why: string): HoldAsk {
  const { pid, name, scope, jobs: asked, single, elastic } = ask;
  const { jobs, memoryBytes } = share;
  const kept = elastic === true ? { elastic: { startedJobs: jobs, perJobBytes: memoryBytes / jobs, ...(asked === undefined ? {} : { most: asked }) } } : {};
  return { pid, name, ...(scope === undefined ? {} : { scope }), jobs, memoryBytes, at: Date.now(), ...(asked === undefined ? {} : { asked }), ...(single === undefined ? {} : { single }), ...kept, estimated: why.slice(0, REASON_LIMIT) };
}

/** Do `act` with a connection to the jobserver of `seams`, and close it. REJECTS when the jobserver does not answer. */
export async function onConnection<T>(seams: ShareSeams, act: (client: JobserverClient) => Promise<T>): Promise<T> {
  const client = await seams.connect();
  try {
    return await act(client);
  } finally {
    client.close();
  }
}
