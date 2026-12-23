// @ts-check
/**
 * The share of the host `atomaut budget` takes (HEY-143): from the jobserver, or, when the board does not answer, from this machine's own figures.
 *
 * A BOARD THAT DOES NOT ANSWER NEVER BLOCKS A WORKER ON A HOST WITH MEMORY TO GIVE: the command then estimates from the host itself, says so, and grants itself what it estimates.
 *
 * ON A HOST UNDER ITS MEMORY FLOOR IT WAITS (HEY-249), since that is when the board falls silent: an ask that waits asks the board again until it is granted or the host is no longer short, and any other is refused.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync } from "../../lib/attempt.ts";
import { type Budget, BYTES_PER_GB } from "./budget.ts";
import type { JobserverClient } from "./client.ts";
import type { Answer, Ask } from "./desk.ts";

export const NOT_ANSWERING = "board not answering: local estimate";

/** The lease id an `acquire` the board never saw is given. */
export const LOCAL_LEASE = "local";

/** How long a short host's silent board is left before it is asked again. */
export const SILENT_RETRY_MS = 5_000;

/** How a share is come by: the jobserver, which rejects when it does not answer, this machine's own estimate, where its notes go, and how it waits (a timer when absent). */
export type ShareSeams = Readonly<{ connect: () => Promise<JobserverClient>; local: () => Promise<Budget>; err: (line: string) => void; pause?: (ms: number) => Promise<unknown> }>;

/** A share of the host: its figures, the lease it is held by, and how to give it back by closing. */
export type Share = Readonly<{ lease: string; jobs: number; memoryBytes: number; perJobBytes?: number; coreCut?: true; close: () => void }>;

export type Refused = Readonly<{ refused: string }>;

/** The share the board gives `ask` through `seams`, waiting for it when the ask says so; or why it is refused. A board that does not answer gives a local one, but on a short host. */
export const shareOf = (seams: ShareSeams, ask: Ask): Promise<Share | Refused> => askedShare(seams, ask, (why) => seams.err(`budget: ${why}; waiting`));

/** The share of `ask` through `seams`; `tell` says why the first time it waits for a short host. */
async function askedShare(seams: ShareSeams, ask: Ask, tell: (why: string) => void): Promise<Share | Refused> {
  const asked = await attemptAsync(() => askBoard(seams, ask));
  if (asked.ok) return boardShare(asked.value);
  const budget = await seams.local();
  if (budget.short !== true) return localShare(seams, ask, budget);
  const why = `${NOT_ANSWERING}; ${budget.reason}`;
  if (ask.wait !== true) return { refused: why };
  tell(why);
  await (seams.pause ?? sleep)(SILENT_RETRY_MS);
  return askedShare(seams, ask, () => {});
}

/** The share the board's `answer` gives, on the `client` that holds it, or why it is refused. */
function boardShare({ client, answer }: Readonly<{ client: JobserverClient; answer: Answer }>): Share | Refused {
  if (answer.ok) return { lease: answer.lease.id, ...(answer.lease.coreCut === undefined ? {} : { coreCut: answer.lease.coreCut }), jobs: answer.lease.jobs, memoryBytes: answer.lease.memoryBytes, close: client.close, ...(answer.lease.elastic === undefined ? {} : { perJobBytes: answer.lease.elastic.perJobBytes }) };
  client.close();
  return { refused: answer.reason };
}

/** The board's answer to `ask` through `seams`, on the connection that holds it. REJECTS when the board does not answer, its connection closed: left open it would keep this process alive, and hold a late grant. */
async function askBoard(seams: ShareSeams, ask: Ask): Promise<Readonly<{ client: JobserverClient; answer: Answer }>> {
  const client = await seams.connect();
  const asked = await attemptAsync(() => client.acquire(ask, (reason) => seams.err(`budget: ${reason}; waiting`)));
  if (asked.ok) return { client, answer: asked.value };
  client.close();
  throw asked.error;
}

/** The share this machine's estimate, `budget`, gives `ask`, noted on `seams`: the jobs it declared cut to the memory the estimate holds at the memory it named for each, or a gigabyte (HEY-246). Never under one job and a gigabyte, so a command always has something to size a pool from. */
function localShare(seams: ShareSeams, ask: Ask, budget: Budget): Share {
  seams.err(`budget: ${NOT_ANSWERING}`);
  const free = Math.max(1, budget.jobs);
  const declared = ask.elastic === true ? Math.min(ask.jobs ?? free, free) : (ask.jobs ?? free);
  const perJob = ask.jobs !== undefined && ask.memoryBytes !== undefined ? ask.memoryBytes / ask.jobs : BYTES_PER_GB;
  const jobs = Math.max(1, Math.min(declared, Math.floor(budget.memoryBytes / perJob)));
  const named = ask.memoryBytes ?? Math.max(BYTES_PER_GB, budget.memoryBytes);
  return { lease: LOCAL_LEASE, jobs, memoryBytes: jobs < (ask.jobs ?? declared) ? Math.round(jobs * perJob) : named, close: () => {} };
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
