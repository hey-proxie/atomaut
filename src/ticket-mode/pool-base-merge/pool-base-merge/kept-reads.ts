// @ts-check
/** Reads the open pull requests a ticket keeps that no finished run's watch reads. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { readEach } from "../../pool-settle/pool-reads.ts";
import { unwatchedPullsOf } from "../../pull-reading/kept-pulls.ts";
import { readFeedbackOf } from "../../pull-reading/read-feedback.ts";
import { find,SETTLED } from "../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { OpenPull, ReadOpenKeptInput } from "./kept-reads.types.ts";
import { doesLookAtKept } from "./run-standing.ts";

export async function readKeptOpen(context: PoolContext, key: string): Promise<readonly OpenPull[] | null> {
  const entry = find(context.store.get(), key);
  if (entry === undefined || SETTLED.has(entry.trackerState ?? "")) return null;
  const pulls = unwatchedPullsOf(context.store.get(), entry, context.settledPulls);
  if (pulls.length === 0 || !doesLookAtKept(entry)) return null;
  const self = await readSelfLogin(context);
  return self === null ? null : readOpenKept({ ctx: context, entry, pulls, self });
}

async function readSelfLogin(context: PoolContext): Promise<string | null> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  if (self === null) readMissed(context, { key: "own-login kept", service: "github", words: "the GitHub account the workers use could not be read, so no kept pull request's feedback was read", undone: "kept pull requests are not brought up to date" });
  else readAnswered(context, "own-login kept");
  return self;
}

/**
 * What a sweep of one ticket's kept pull requests reads: the open ones, and whether any could not be read. A pull request found merged or closed is remembered as settled.
 * @param given the pool, the run, its kept pull requests and the login the workers use
 * @param given.ctx the pool's context
 * @param given.entry the run
 * @param given.pulls the ticket's kept pull requests
 * @param given.self the login the workers use on GitHub
 */
async function readOpenKept({ ctx: context, entry, pulls, self }: Readonly<ReadOpenKeptInput>): Promise<readonly OpenPull[]> {
  const reads = await readEach(pulls, async ({ url }) => ({ url, read: await readFeedbackOf(context, url, self) }));
  const unread = reads.filter(({ read }) => read === null).map(({ url }) => url);
  if (unread.length === 0) readAnswered(context, `kept-feedback ${entry.ticket.key}`);
  else readMissed(context, { key: `kept-feedback ${entry.ticket.key}`, service: "github", words: `${entry.ticket.key}: the feedback on ${unread.join(", ")} could not be read, so it was not checked; the next watch asks again`, undone: "kept pull requests are not brought up to date" });
  const readable = reads.filter((pull): pull is OpenPull => pull.read !== null);
  for (const { url, read } of readable) if (read.state !== "open") context.settledPulls.add(url);
  return readable.filter(({ read }) => read.state === "open");
}
