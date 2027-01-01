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

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { BYTES_PER_GB, gigabytes, singleBytes } from "../budget.ts";
import type { Ask, HoldAsk, JobserverClient, Lease, Share, ShareSeams } from "../index.types.ts";
import { givingBack } from "../resizing/memory-return.ts";
import { REASON_LIMIT } from "../socket/request-parts.ts";
import type { Asked, BoardTurn, ClientAct, Estimate, JobsAndMemory, OnWaiting, Outage, Reached, Refused, ShareReach } from "./budget-share.types.ts";
import { keptHeld } from "./share-hold.ts";

export const NOT_ANSWERING = "board not answering: local estimate";

/** The lease id an `acquire` the board never saw is given. */
export const LOCAL_LEASE = "local";

/** How long a short host's silent board is left before it is asked again. */
export const SILENT_RETRY_MS = 5000;

/** Before a local estimate the board is asked again this often, at most {@link RETRIES} times, and none later than {@link RETRY_WINDOW_MS} after the first attempt but the first retry. */
export const RETRY_MS = 1000;
export const RETRIES = 10;
export const RETRY_WINDOW_MS = 10_000;

/** The share the board gives `ask` through `seams`, waiting for it when the ask says so, and telling `onWaiting` when the board says it waits; or why it is refused. A board that does not answer gives a local one, but on a short host. */
export async function shareOf(seams: ShareSeams, ask: Ask, onWaiting?: OnWaiting): Promise<Share | Refused> {
  const told: ShareSeams = onWaiting === undefined ? seams : { ...seams, connect: async () => tellingWaits(await seams.connect(), onWaiting) };
  return shareFrom(told, ask, { reached: await reachedBoard(told, ask), tell: (why) => seams.err(`budget: ${why}; waiting`) });
}

/** `client`, which also tells `onWaiting` when an ask it is given waits. */
const tellingWaits = (client: JobserverClient, onWaiting: OnWaiting): JobserverClient => ({ ...client, acquire: (ask, waits) => client.acquire(ask, (reason) => {
  onWaiting(reason);
  waits(reason);
}) });

/** The share of `ask` through `seams` from `first`, what was `reached` and how it `tell`s why a short host waits: asked again after each wait. */
async function shareFrom(seams: ShareSeams, ask: Ask, first: ShareReach): Promise<Share | Refused> {
  let decided = await shareOnce(seams, ask, first);
  while (decided === null) {
    decided = await shareOnce(seams, ask, { reached: await reachedBoard(seams, ask, { since: performance.now(), tried: RETRIES + 1 }), tell: () => {} });
  }
  return decided;
}

/** The share of `ask` through `seams` from what was `reached`, or null when a short host that waits must ask the board again after `tell`ing why. */
async function shareOnce(seams: ShareSeams, ask: Ask, { reached, tell }: ShareReach): Promise<Share | Refused | null> {
  if (reached.ok) return boardShare(seams, ask, reached.value);
  const budget = await seams.local();
  if (budget.short !== true) return localShare(seams, ask, { budget, why: reached.why });
  const why = `${NOT_ANSWERING}; ${budget.reason}`;
  if (ask.wait !== true) return { refused: why };
  tell(why);
  await (seams.pause ?? sleep)(SILENT_RETRY_MS);
  return null;
}

/** The board's answer to `ask` through `seams`, trying again while the `outage` allows; the first attempt is made now when `outage` is not given. A board that said the ask waits was there, so its going away starts a new outage. */
async function reachedBoard(seams: ShareSeams, ask: Ask, outage?: Outage): Promise<Reached> {
  let turn = await boardTurn(seams, ask, outage ?? { since: performance.now(), tried: 1 });
  while (turn.kind === "again") {
    await (seams.pause ?? sleep)(RETRY_MS);
    turn = await boardTurn(seams, ask, turn.outage);
  }
  return turn.reached;
}

/** One ask of the board through `seams` for `ask`, made in the `current` outage: its answer, or, when it did not answer and may be asked again, the outage to wait out. */
async function boardTurn(seams: ShareSeams, ask: Ask, current: Outage): Promise<BoardTurn> {
  let isWaited = false;
  const asked = await attemptAsync(() => askBoard(seams, ask, () => void (isWaited = true)));
  if (asked.ok) return { kind: "done", reached: asked };
  const { since, tried } = isWaited ? { since: performance.now(), tried: 1 } : current;
  const spent = performance.now() - since;
  const isLate = spent + RETRY_MS > RETRY_WINDOW_MS && tried > 1;
  if (isLate || tried > RETRIES) return { kind: "done", reached: { ok: false, why: `${messageOf(asked.error)}, after ${tried} attempt${tried === 1 ? "" : "s"} in ${Math.round(spent / 1000)} s` } };
  return { kind: "again", outage: { since, tried: tried + 1 } };
}

/** The share the board's `answer` to `ask` gives through `seams`, on the `client` that holds it, or why it is refused. */
function boardShare(seams: ShareSeams, ask: Ask, { client, answer }: Asked): Share | Refused {
  if (!answer.ok) {
    client.close();
    return { refused: answer.reason };
  }
  const share: Share = { ...shareGiven(answer.lease), close: client.close };
  return ask.detached === true ? share : keptHeld(seams, share, { held: heldAsBoardGave(ask, answer.lease), client });
}

/** What a `hold` says of how the memory of a lease goes back (`givesBack`, `namedMemory`) and is grown into again (`isLimitBooked`, HEY-658). PURE. */
const givingBackHeld = ({ givesBack, namedMemory, isLimitBooked }: Lease): Pick<HoldAsk, "givesBack" | "namedMemory" | "isLimitBooked"> => ({ ...(givesBack !== undefined && { givesBack }), ...(namedMemory !== undefined && { namedMemory }), ...(isLimitBooked !== undefined && { isLimitBooked }) });

/** The figures of the lease the board gave (`id`, `coreCut`, `jobs`, `elastic`): its memory is what the command is held to (`allowedBytes`, else `memoryBytes`), with what is booked beside it when that is less (HEY-446), `isLimitBooked` when the cap is just that (HEY-560), and what was `learnt` of its cores (HEY-581). PURE. */
function shareGiven({ id, coreCut, jobs, memoryBytes, allowedBytes, elastic, isLimitBooked, learnt }: Lease): Omit<Share, "close"> {
  const held = allowedBytes === undefined ? { memoryBytes } : { memoryBytes: allowedBytes, bookedBytes: memoryBytes };
  const perJob = elastic === undefined ? {} : { perJobBytes: elastic.perJobBytes, ...(elastic.allowedPerJobBytes !== undefined && { allowedPerJobBytes: elastic.allowedPerJobBytes }) };
  const workers = elastic?.workers === undefined ? {} : { workers: elastic.workers };
  return { lease: id, ...(coreCut !== undefined && { coreCut }), ...(isLimitBooked !== undefined && { isLimitBooked }), ...(learnt !== undefined && { learnt }), jobs, ...workers, ...held, ...perJob };
}

/** What the holder of the `lease` the board gave `ask` tells a board that no longer has it. PURE. */
function heldAsBoardGave(ask: Ask, lease: Lease): HoldAsk {
  const { pid, command, scope } = ask;
  const { name, jobs, memoryBytes, allowedBytes, at, asked, ownJobs, minJobs, single, elastic, baselineBytes, suite, learnt, coresUsed } = lease;
  return { pid, name, ...(command !== undefined && { command }), ...(scope !== undefined && { scope }), jobs, memoryBytes, ...(allowedBytes !== undefined && { allowedBytes }), at, ...(asked !== undefined && { asked }), ...(ownJobs === true && { ownJobs }), ...(minJobs !== undefined && { minJobs }), ...(single !== undefined && { single }), ...(elastic !== undefined && { elastic }), baselineBytes, ...givingBackHeld(lease), ...(suite !== undefined && { suite }), ...(learnt !== undefined && { learnt }), ...(coresUsed?.wasFixed === true && { wasFixed: true }), ...(ask.runsBreakCheck === true && { runsBreakCheck: true }) };
}

/** The board's answer to `ask` through `seams`, on the connection that holds it, telling `onWaiting` when it says the ask waits. REJECTS when the board does not answer, its connection closed: left open it would keep this process alive, and hold a late grant. */
async function askBoard(seams: ShareSeams, ask: Ask, onWaiting: OnWaiting): Promise<Asked> {
  const client = await seams.connect();
  const asked = await attemptAsync(() => client.acquire(ask, (reason) => {
    onWaiting(reason);
    seams.err(`budget: ${reason}; waiting`);
  }));
  if (asked.ok) return { client, answer: asked.value };
  client.close();
  throw asked.error;
}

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
function estimatedFigures(ask: Ask, budget: Estimate["budget"]): JobsAndMemory {
  if (ask.single === true) return { jobs: 1, memoryBytes: ask.memoryBytes ?? singleBytes(budget.memoryBytes) };
  const free = Math.max(1, budget.jobs);
  const declared = ask.elastic === true ? Math.max(ask.minJobs ?? 1, Math.min(ask.jobs ?? free, free)) : (ask.jobs ?? free);
  const perJob = ask.jobs === undefined || ask.memoryBytes === undefined ? BYTES_PER_GB : ask.memoryBytes / ask.jobs;
  const jobs = Math.max(1, Math.min(declared, Math.floor(budget.memoryBytes / perJob)));
  const named = ask.memoryBytes ?? Math.max(BYTES_PER_GB, budget.memoryBytes);
  return { jobs, memoryBytes: jobs < (ask.jobs ?? declared) ? Math.round(jobs * perJob) : named };
}

/** What the holder of the local `share` of `ask` tells the board once it answers; `why` it did not. */
function heldAsEstimated(ask: Ask, share: Share, why: string): HoldAsk {
  const { pid, name, command, scope, jobs: asked, minJobs, ownJobs, single, elastic, runsBreakCheck } = ask;
  const { jobs, memoryBytes } = share;
  const kept = elastic === true ? { elastic: { startedJobs: jobs, perJobBytes: memoryBytes / jobs, ...(asked !== undefined && { most: asked }), ...(ask.minJobs !== undefined && { least: ask.minJobs }) } } : {};
  return { pid, name, ...(command !== undefined && { command }), ...(scope !== undefined && { scope }), jobs, memoryBytes, at: Date.now(), ...(asked !== undefined && { asked }), ...(ownJobs === true && { ownJobs }), ...(single !== undefined && { single }), ...kept, ...(minJobs !== undefined && elastic !== true && { minJobs }), ...givingBack(ask), ...(runsBreakCheck === true && { runsBreakCheck }), estimated: why.slice(0, REASON_LIMIT) };
}

/** Do `act` with a connection to the jobserver of `seams`, and close it. REJECTS when the jobserver does not answer. */
export async function onConnection<T>(seams: ShareSeams, act: ClientAct<T>): Promise<T> {
  using client = await seams.connect();
  return await act(client);
}
