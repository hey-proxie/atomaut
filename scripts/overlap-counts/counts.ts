/**
 * What one turn of the board's overlap search costs on this host's queue, and whether two checkouts answer it the same (HEY-716).
 *
 *   node scripts/overlap-counts/counts.ts [--root <checkout>] [--old <checkout> --new <checkout>] [--queue <queue.json>]
 *
 * It reads the board's store read-only into a temporary folder of its own, and prints counts, times and hashes: no ticket key, title or path. It needs no installed packages.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { backup, DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { stateEntryPath } from "../../src/host/host-config.ts";
import { overlapApiOf } from "../../src/ticket-mode/overlap-counts/api.ts";
import type { OverlapApi } from "../../src/ticket-mode/overlap-counts/api.types.ts";
import { answersOf, SHAPES, TURN_READERS } from "../../src/ticket-mode/overlap-counts/readers.ts";
import type { Queue } from "../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
import { DATABASE_FILE, isInDatabase } from "../../src/ticket-mode/queue-store/outside-file.ts";
import { readQueueAt } from "../../src/ticket-mode/queue-store/read.ts";
import type { Checkout, Coverage, Roots, Row } from "./counts.types.ts";

/** What is counted, by the names the function has before and after answers are remembered. */
const COUNTED: Readonly<Record<string, readonly string[]>> = {
  pullsOf: ["pullsOf"],
  "holding worked out": ["isHolding", "holdsFootprint"],
  "claims worked out": ["claimOf", "claimWorkedOut"],
  "holder claims worked out": ["holderClaimOf", "holderClaimWorkedOut"],
  otherTicketFolder: ["otherTicketFolder"],
  overlapWith: ["overlapWith"],
};

/**
 * The board's queue at `path`, read from a copy of its store, so nothing of the board's is written to.
 * @param path the board's `queue.json`
 */
async function copiedQueue(path: string): Promise<Queue> {
  if (!existsSync(path)) throw new Error(`there is no queue at ${path}: name one with --queue`);
  return queueFromCopy(path);
}

async function queueFromCopy(path: string): Promise<Queue> {
  const folder = mkdtempSync(join(tmpdir(), "overlap-counts-"));
  try {
    return await queueCopiedInto(folder, path);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function queueCopiedInto(folder: string, path: string): Promise<Queue> {
  const copy = join(folder, "queue.json");
  copyFileSync(path, copy);
  if (isInDatabase(JSON.parse(readFileSync(copy, "utf8")))) await backupDatabase(join(dirname(path), DATABASE_FILE), join(folder, DATABASE_FILE));
  return readQueueAt(copy, 1);
}

async function backupDatabase(from: string, to: string): Promise<void> {
  using source = new DatabaseSync(from, { readOnly: true });
  await backup(source, to);
}

/** Print the tables of both checkouts of `roots` and whether their answers over `queue` are the same; the exit code is 1 when they are not. */
async function compare(roots: Roots, queue: Queue): Promise<void> {
  console.log("\n## old");
  const before = await report(resolve(roots.before), queue);
  console.log("\n## new");
  const after = await report(resolve(roots.after), queue);
  const differing = Object.keys(before).filter((name) => before[name] !== after[name]);
  console.log(differing.length === 0 ? "\nanswers: equal" : `\nanswers: DIFFERENT (${differing.join("; ")})`);
  process.exitCode = differing.length === 0 ? 0 : 1;
}

/** Print the tables and the answers' hash over `queue` of the checkout at `root`, and give back its answers. */
async function report(root: string, queue: Queue): Promise<Record<string, string>> {
  const api = await overlapApiOf(root);
  for (const shape of SHAPES) {
    console.log(`\n${shape.name}`);
    printTable(await rowsOf({ api, root }, shape.of(queue)));
  }
  const answers = answersOf(api, queue);
  console.log(`\nanswers ${hashOf(answers)}`);
  return answers;
}

/** One turn's line for each reader of `checkout` over `queue`: timed first, then counted on another copy, since counting slows the code. */
async function rowsOf(checkout: Checkout, queue: Queue): Promise<Row[]> {
  const times = timesOf(checkout.api, structuredClone(queue));
  const rows = await rowsCountedOnce(checkout, structuredClone(queue));
  return rows.map((row, at) => ({ reader: row.reader, ms: times[at], ...row }));
}

/** The counted lines of `checkout` over `queue`, from an inspector session of their own. */
async function rowsCountedOnce(checkout: Checkout, queue: Queue): Promise<Row[]> {
  const session = connectedSession();
  try {
    return await countedRows(session, checkout, queue);
  } finally {
    session.disconnect();
  }
}

/** The times of one turn of the readers of `api` over `queue`, each after the ones before it. */
function timesOf(api: OverlapApi, queue: Queue): number[] {
  return TURN_READERS.map((reader) => {
    const from = performance.now();
    reader.ask(api, queue);
    return performance.now() - from;
  });
}

function connectedSession(): Session {
  const session = new Session();
  session.connect();
  return session;
}

/** What each reader of the checkout's `api`, loaded from `root`, calls over `queue`, as V8's precise coverage on `session` counts it. */
async function countedRows(session: Session, { api, root }: Checkout, queue: Queue): Promise<Row[]> {
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  await takenCounts(session, root);
  const rows: Row[] = [];
  for (const reader of TURN_READERS) {
    reader.ask(api, queue);
    rows.push({ reader: reader.name, ...(await takenCounts(session, root)) });
  }
  return rows;
}

/** How often each counted function of the checkout at `root` was called since `session` last took the counts. */
async function takenCounts(session: Session, root: string): Promise<Record<string, number>> {
  const { result } = await session.post("Profiler.takePreciseCoverage") as Coverage;
  const own = `${pathToFileURL(join(root, "src")).href}/`;
  const functions = result.filter(({ url }) => url.startsWith(own)).flatMap((script) => script.functions);
  return Object.fromEntries(Object.entries(COUNTED).map(([label, names]) =>
    [label, functions.filter(({ functionName }) => names.includes(functionName)).reduce((sum, { ranges }) => sum + (ranges[0]?.count ?? 0), 0)]));
}

function printTable(rows: readonly Row[]): void {
  const names = Object.keys(rows[0]);
  console.log(`| ${names.join(" | ")} |`);
  console.log(`|${names.map(() => "---").join("|")}|`);
  for (const row of [...rows, totalOf(rows)]) console.log(`| ${names.map((name) => cellOf(row[name])).join(" | ")} |`);
}

const totalOf = (rows: readonly Row[]): Row => Object.fromEntries(Object.keys(rows[0]).map((name) =>
  [name, name === "reader" ? "turn" : rows.reduce((sum, row) => sum + Number(row[name]), 0)])) as Row;

const cellOf = (value: number | string): number | string => (typeof value === "number" ? Math.round(value) : value);

const hashOf = (answers: Record<string, string>): string => createHash("sha256").update(JSON.stringify(answers)).digest("hex").slice(0, 16);

const claimedPaths = ({ entries }: Queue): number => entries.reduce((sum, entry) => sum + (entry.paths?.length ?? 0), 0);

const pulledFiles = ({ entries }: Queue): number => entries.reduce((sum, entry) => sum + Object.values(entry.pullFiles ?? {}).flat().length, 0);

function printSizes(queue: Queue): void {
  const count = (phase: string): number => queue.entries.filter((entry) => entry.phase === phase).length;
  const phases = ["finished", "queued", "starting", "running"].map((phase) => `${phase} ${count(phase)}`).join(", ");
  console.log(`entries ${queue.entries.length}: ${phases}; planned paths ${claimedPaths(queue)}; pull request files ${pulledFiles(queue)}`);
}

const { values } = parseArgs({ options: { root: { type: "string" }, old: { type: "string" }, new: { type: "string" }, queue: { type: "string" } } });
const queue = await copiedQueue(values.queue ?? stateEntryPath("tickets/queue.json"));
printSizes(queue);
if (values.old === undefined || values.new === undefined) await report(resolve(values.root ?? join(import.meta.dirname, "..", "..")), queue);
else await compare({ before: values.old, after: values.new }, queue);
