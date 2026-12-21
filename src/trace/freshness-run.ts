// @ts-check
/**
 * One run of the ingest's unit (HEY-249): it ingests under a lease of the host's memory (`memory-share.ts`), then checks the store (`freshness.ts`).
 *
 * AN INGEST THAT DOES NOT FIT IS PUT OFF to the next timer tick, and the run exits 0. While it has been put off for under {@link PUT_OFF_GRACE_MS} the store is not checked, since it is stale by design; after that the check runs
 * as ever, and its incident says the ingest has been put off since then, and why.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { attempt } from "../lib/attempt.ts";
import { checkAndRaise, type Effects, type Freshness, freshnessLine, ingestThenCheck, type TranscriptRoot } from "./freshness.ts";
import type { Held, PutOff } from "./memory-share.ts";

/** Since when the ingest has been put off, and why, in words. */
export type Deferral = { since: number; reason: string };

/** How long an ingest is put off before the store is checked again. Shorter would raise an incident during every long reading. */
export const PUT_OFF_GRACE_MS = 2 * 60 * 60 * 1000;

/** How an ingest's child ended. */
type Ingested = { error?: Error; status: number | null; signal: NodeJS.Signals | null };

/** What one run of the unit reads and does: the store, its lease and ingest, and the check's own. */
type Run = { storePath: string; roots: TranscriptRoot[]; effects: Effects; lease: () => Promise<Held | PutOff>; ingest: () => Ingested; clock?: () => number };

/** What a run has to say on its one line, and why it failed when it did. */
type Said = { said: string; failed: string | null };

/** The deferral's file: beside the store of `storePath`, named for it. */
export const putOffFileFor = (storePath: string) => `${storePath}.put-off.json`;

/** The `run` of the unit: ingest under a lease and check, or put the ingest off. */
export async function freshnessRun(run: Run): Promise<Said> {
  const share = await run.lease();
  return "putOff" in share ? putOffRun(run, share.putOff) : ingestRun(run, share);
}

/** Ingest under the lease `share` with `ingest`, then check the store at `storePath` against the `roots`, telling `effects`, by `clock`; the deferral is over. */
async function ingestRun({ storePath, roots, effects, ingest, clock }: Run, share: Held): Promise<Said> {
  rmSync(putOffFileFor(storePath), { force: true });
  const { reading, raised, ingested } = await ingestThenCheck({ storePath, roots, effects, ingest: () => underLease(ingest, share), clock });
  return { said: checkedLine(reading, raised), failed: ingestFailure(ingested) };
}

/** Run `ingest`, say so to its lease `share` when the kernel killed it, and give the lease back. */
function underLease(ingest: () => Ingested, share: Held): Ingested {
  try {
    return toldWhenKilled(ingest(), share);
  } finally {
    share.close();
  }
}

/** How the ingest `ran`, said to its lease `share` when the kernel killed it. */
function toldWhenKilled(ran: Ingested, share: Held): Ingested {
  if (ran.signal === "SIGKILL") share.killed("ingest");
  return ran;
}

/** An ingest put off for `reason`: kept beside the store at `storePath` with the time of the first deferral by `clock`, and the store is checked against the `roots`, telling `effects`, only once it has lasted {@link PUT_OFF_GRACE_MS}. */
async function putOffRun({ storePath, roots, effects, clock = Date.now }: Run, reason: string): Promise<Said> {
  const now = clock();
  const deferral = { since: deferredSince(putOffFileFor(storePath), now), reason };
  const line = `trace freshness: the ingest is put off since ${new Date(deferral.since).toISOString()}: ${reason}`;
  if (now - deferral.since < PUT_OFF_GRACE_MS) return { said: line, failed: null };
  const { reading, raised } = await checkAndRaise({ storePath, now, roots, effects, deferral });
  return { said: `${line}; ${checkedLine(reading, raised)}`, failed: null };
}

/** The time of the first deferral, kept in `path`: `now` for the first one, and for a file that cannot be read. */
function deferredSince(path: string, now: number): number {
  const kept = attempt(() => JSON.parse(readFileSync(path, "utf8")).since as unknown);
  if (kept.ok && typeof kept.value === "number") return kept.value;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ since: now }));
  return now;
}

const checkedLine = (reading: Freshness, raised: string[]): string => `${freshnessLine(reading)}${raised.length > 0 ? `; raised: ${raised.join(", ")}` : ""}`;

/** Why the ingest that `ran` failed, or null. */
function ingestFailure(ran: Ingested): string | null {
  if (ran.error === undefined && ran.status === 0) return null;
  return `the ingest ${ran.error ? `could not run (${ran.error.message})` : `exited ${ran.status ?? `by ${ran.signal}`}`}`;
}
