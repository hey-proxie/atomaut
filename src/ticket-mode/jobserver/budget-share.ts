// @ts-check
/**
 * The share of the host `atomaut budget` takes (HEY-143): from the jobserver, or, when the board does not answer, from this machine's own figures.
 *
 * A BOARD THAT DOES NOT ANSWER NEVER BLOCKS A WORKER: the command then estimates from the host itself, says so, and grants itself what it estimates.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { type Budget, BYTES_PER_GB } from "./budget.ts";
import type { JobserverClient } from "./client.ts";
import type { Answer, Ask } from "./desk.ts";

export const NOT_ANSWERING = "board not answering: local estimate";

/** The lease id an `acquire` the board never saw is given. */
export const LOCAL_LEASE = "local";

/** How a share is come by: the jobserver, which rejects when it does not answer, this machine's own estimate, and where its notes go. */
export type ShareSeams = Readonly<{ connect: () => Promise<JobserverClient>; local: () => Promise<Budget>; err: (line: string) => void }>;

/** A share of the host: its figures, the lease it is held by, and how to give it back by closing. */
export type Share = Readonly<{ lease: string; jobs: number; memoryBytes: number; close: () => void }>;

export type Refused = Readonly<{ refused: string }>;

/** The share the board gives `ask` through `seams`, waiting for it when the ask says so; or why it is refused. A board that does not answer gives a local one. */
export async function shareOf(seams: ShareSeams, ask: Ask): Promise<Share | Refused> {
  const asked = await attemptAsync(() => askBoard(seams, ask));
  if (!asked.ok) return localShare(seams, ask);
  const { client, answer } = asked.value;
  if (answer.ok) return { lease: answer.lease.id, jobs: answer.lease.jobs, memoryBytes: answer.lease.memoryBytes, close: client.close };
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

/** The share this machine's estimate gives `ask`, read through `seams`: the jobs it declared cut to the memory the estimate holds at the memory it named for each, or a gigabyte (HEY-246). Never under one job and a gigabyte, so a command always has something to size a pool from. */
async function localShare(seams: ShareSeams, ask: Ask): Promise<Share> {
  const budget = await seams.local();
  seams.err(`budget: ${NOT_ANSWERING}`);
  const declared = ask.jobs ?? Math.max(1, budget.jobs);
  const perJob = ask.jobs !== undefined && ask.memoryBytes !== undefined ? ask.memoryBytes / ask.jobs : BYTES_PER_GB;
  const jobs = Math.max(1, Math.min(declared, Math.floor(budget.memoryBytes / perJob)));
  const named = ask.memoryBytes ?? Math.max(BYTES_PER_GB, budget.memoryBytes);
  return { lease: LOCAL_LEASE, jobs, memoryBytes: jobs < declared ? Math.round(jobs * perJob) : named, close: () => {} };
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
