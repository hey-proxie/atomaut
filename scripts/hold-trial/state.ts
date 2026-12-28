/**
 * The trial's generated state, of the size of the `agents` board's (`queue-store/size.test.ts`): 620 runs of which 22 are not finished, a folder for each ticket, and ended runs' temp folders holding 2,000 files.
 * The queue is written by the code of the tree under trial, so that it is read as that tree writes it.
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Entry } from "../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
import type * as queueModule from "../../src/ticket-mode/queue-store/queue.ts";
import type * as queueFixtureModule from "../../src/ticket-mode/queue-store/queue-fixture.ts";
import type { SizedQueue } from "./hold-trial.types.ts";

const TICKETS = 620;
const LIVE = 22;
const KIB = 1024;
const ENDED_FOLDERS = 40;
const FILES_EACH = 50;
const AGE_MS = 3_600_000;
const DESCRIPTION_KIB = 10;
const CI_TICKETS = 396;

const text = (bytes: number): string => "x".repeat(bytes);

/**
 * Writes the state into the trial's folder.
 * @param tree the checkout under trial
 * @param work the trial's folder
 */
export async function writeState(tree: string, work: string): Promise<void> {
  const tickets = join(work, "state", "tickets");
  const { queue, save } = await sizedQueue(tree);
  mkdirSync(tickets, { recursive: true });
  save(join(tickets, "queue.json"), queue);
  for (const { ticket } of queue.entries) {
    mkdirSync(join(tickets, ticket.key), { recursive: true });
    writeFileSync(join(tickets, ticket.key, "outcome.json"), JSON.stringify({ kind: "checked", reason: "trial", finished: true }));
  }
  const old = new Date(Date.now() - AGE_MS);
  for (let folder = 0; folder < ENDED_FOLDERS; folder += 1) writeEndedFolder(join(work, "private-tmp", `run-t-NBF-${folder}`), old);
}

async function sizedQueue(tree: string): Promise<SizedQueue> {
  const load = (path: string) => import(pathToFileURL(join(tree, "src/ticket-mode/queue-store", path)).href);
  const { queueOf } = await load("queue-fixture.ts") as typeof queueFixtureModule;
  const { saveQueue } = await load("queue.ts") as typeof queueModule;
  const queue = queueOf(...Array.from({ length: TICKETS }, (_, n) => `NBF-${n}`));
  const entries = queue.entries.map((entry, n): Entry => ({ ...entry, phase: n < TICKETS - LIVE ? "finished" : "queued", ticket: { ...entry.ticket, description: text(DESCRIPTION_KIB * KIB) } }));
  const job = { labels: [text(100)], startedAt: "2026-12-22T10:00:00Z", completedAt: "2026-12-22T10:01:00Z" };
  const runs = { 1: { id: 1, headSha: "a", createdAt: "2026-12-22T10:00:00Z", status: "completed" as const, jobs: Array.from({ length: 45 }, () => job) } };
  const keys = entries.map(({ ticket }) => ticket.key);
  const runLog = Object.fromEntries(keys.map((key) => [key, [{ at: 1, kind: "needs-you" as const, reason: text(1800) }]]));
  return { queue: { ...queue, entries, runLog, ciSpend: Object.fromEntries(keys.slice(0, CI_TICKETS).map((key) => [key, { runs, readAt: 1 }])) }, save: saveQueue };
}

function writeEndedFolder(directory: string, at: Date): void {
  mkdirSync(directory, { recursive: true });
  for (let file = 0; file < FILES_EACH; file += 1) writeFileSync(join(directory, `file-${file}`), "x");
  utimesSync(directory, at, at);
}
