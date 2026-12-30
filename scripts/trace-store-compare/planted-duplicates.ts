/**
 * Whether both sides find the same duplicates when the same ones are planted in their stores.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import type { Comparison } from "../trace-store-compare.types.ts";
import type { Inputs } from "./child-ingest.types.ts";
import { child, OUTPUT_LIMIT_BYTES } from "./runs.ts";
import type { Run } from "./runs.types.ts";
import { setBackHourlyClock } from "./store-copy.ts";

const PLANTED_IDS = 3;

/** Adds the same duplicates to the stores of `before` and `after`, and says whether each side of `comparison` finds the same. */
export function samePlanted(comparison: Comparison, before: Run, after: Run): boolean {
  plant(before.store, [before.store, after.store]);
  setBackHourlyClock(before.store);
  const nothing = withNothingNew(comparison);
  const found = ([["before", before], ["after", after]] as const).map(([side, { store }]) => {
    const { duplicates, extra } = child(side, { checkout: comparison.checkouts[side], action: "ingest", storePath: store, inputs: nothing, now: comparison.now });
    return JSON.stringify([duplicates.toSorted((a, b) => compareCodeUnits(String(a), String(b))), extra]);
  });
  console.log(found[0] === found[1] ? `duplicates: same ${found[0]}` : `duplicates: differ\n  before ${found[0]}\n  after ${found[1]}`);
  return found[0] === found[1];
}

/** The same lines added to both `stores`: an identical copy of some events of `source`, and a differing copy of one. */
function plant(source: string, stores: string[]): void {
  const lines = readFirstLines(source, PLANTED_IDS);
  const differing = JSON.stringify({ ...JSON.parse(lines[0] as string), planted: true });
  for (const store of stores) appendFileSync(store, `${[...lines, differing].join("\n")}\n`);
}

function readFirstLines(store: string, count: number): string[] {
  const head = execFileSync("grep", ["-m", String(count), ".", store], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES });
  return head.split("\n").filter((line) => line !== "");
}

function withNothingNew({ work, inputs }: Comparison): Inputs {
  const empty = join(work, "nothing");
  mkdirSync(empty, { recursive: true });
  return { ...inputs, root: empty, codexRoot: empty, ghLedgers: [], deferralLogs: [], servedLogs: [] };
}
