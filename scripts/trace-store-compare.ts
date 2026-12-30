/**
 * `node scripts/trace-store-compare.ts --before <checkout> --after <checkout> --store <events.ndjson>` (HEY-403): runs each checkout's ingest over its own copy of the store and one shared snapshot of
 * the transcripts, ledgers and logs, with the same `now`, and says whether both leave the same events, the same `trace cost` output and the same duplicates, with what each run took.
 * It never writes beside the live store: everything is copied into a temporary folder, which is removed at the end. It needs free disk of about 4 times the store.
 * Exit 0 when the three are the same and the `after` side is within both targets, else 1.
 *
 * `--cache <dir>` is the directory of the wake ledger and the prompt logs (by default two above the store), `--home <dir>` the home the transcripts and `gh` ledgers are read from, `--work <dir>` where the
 * temporary folder is made, and `--repo <owner/name>` the rows' repository, by default the one the home project declares.
 *
 * @module
 */

import { mkdirSync, mkdtempSync,rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname,join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Comparison } from "./trace-store-compare.types.ts";
import { BYTES_PER_KB, inChild } from "./trace-store-compare/child-ingest.ts";
import type { Answer, Figures,Request } from "./trace-store-compare/child-ingest.types.ts";
import { moduleOf } from "./trace-store-compare/module-of.ts";
import { samePlanted } from "./trace-store-compare/planted-duplicates.ts";
import { runSide } from "./trace-store-compare/runs.ts";
import { sameEvents, sameReport } from "./trace-store-compare/same-answers.ts";
import { snapshot } from "./trace-store-compare/snapshot.ts";
import type { Snapshot } from "./trace-store-compare/snapshot.types.ts";

const MS_PER_DAY = 86_400_000;

const DAYS_INGESTED = 7;

const MEMORY_TARGET_MB = BYTES_PER_KB;

const WALL_TARGET_SECONDS = 30;

const USAGE = "usage: trace-store-compare.ts --before <checkout> --after <checkout> --store <events.ndjson> [--home <dir>] [--cache <dir>] [--work <dir>] [--repo <owner/name>]";

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { before: { type: "string" }, after: { type: "string" }, store: { type: "string" }, home: { type: "string" }, cache: { type: "string" }, work: { type: "string" }, repo: { type: "string" }, child: { type: "string" } } });
  if (values.child !== undefined) {
    const request = JSON.parse(values.child) as Request;
    return void console.log(JSON.stringify(await inChild(request)));
  }
  const asked = comparisonOf(values);
  process.exitCode = (await inWorkFolder(asked)) ? 0 : 1;
}

function comparisonOf(values: Record<string, string | undefined>) {
  const { before, after, store, home = homedir(), cache, work = join(homedir(), ".cache"), repo } = values;
  if (!before || !after || !store) throw new Error(USAGE);
  const storePath = resolve(store);
  const live = { store: storePath, home: resolve(home), cache: resolve(cache ?? dirname(dirname(storePath))) };
  return { live, checkouts: { before: resolve(before), after: resolve(after) }, parent: resolve(work), repo };
}

async function inWorkFolder(asked: ReturnType<typeof comparisonOf>): Promise<boolean> {
  const work = workFolderIn(asked.parent);
  try {
    return await compare(await prepared(asked, work));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function workFolderIn(parent: string): string {
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, "trace-store-compare-"));
}

async function prepared({ live, checkouts, repo }: ReturnType<typeof comparisonOf>, work: string): Promise<Comparison> {
  const now = Date.now();
  const taken: Snapshot = { into: join(work, "snapshot"), moved: [] };
  const rowRepository = repo ?? (await declaredRepository(checkouts.after));
  const inputs = snapshot(taken, live, { since: now - DAYS_INGESTED * MS_PER_DAY, rowRepo: rowRepository });
  return { live, checkouts, work, inputs, moved: taken.moved, now };
}

/** The repository the home project of `checkout` declares its rows in. */
async function declaredRepository(checkout: string): Promise<string> {
  const { homeProjectDeclaration } = await moduleOf(checkout, "src/project/project-config.ts");
  return homeProjectDeclaration().tracker[0].repo;
}

async function compare(comparison: Comparison): Promise<boolean> {
  const light = lightRuns(comparison);
  const before = runSide(comparison, "before", "hourly");
  const after = runSide(comparison, "after", "hourly");
  const events = await sameEvents(comparison, before, after);
  const isReport = sameReport(comparison, before, after);
  const isDuplicates = samePlanted(comparison, before, after);
  return events && isReport && isDuplicates && withinTargets(light) && withinTargets(after.answer);
}

/** The light run of each side of `comparison`, its copy removed once measured; returns what the `after` side took. */
function lightRuns(comparison: Comparison): Answer {
  const [before, after = before] = (["before", "after"] as const).map((side) => {
    const run = runSide(comparison, side, "light");
    rmSync(dirname(run.store), { recursive: true, force: true });
    return run.answer;
  });
  return after;
}

function withinTargets({ wall, peakMb }: Figures): boolean {
  return wall < WALL_TARGET_SECONDS && peakMb < MEMORY_TARGET_MB;
}

await main();
