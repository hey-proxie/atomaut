/**
 * Whether the two sides' stores hold the same events and print the same `trace cost` report.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync,openSync } from "node:fs";
import { join } from "node:path";

import type { Comparison } from "../trace-store-compare.types.ts";
import { moduleOf } from "./module-of.ts";
import { BEFORE_HEAP, OUTPUT_LIMIT_BYTES } from "./runs.ts";
import type { Run } from "./runs.types.ts";
import type { FileReader } from "./same-answers.types.ts";

const SHOWN_DIFFERENCES = 5;

export async function sameEvents({ checkouts }: Comparison, before: Run, after: Run): Promise<boolean> {
  const events = differences(await eventsOf(checkouts.after, before.store), await eventsOf(checkouts.after, after.store));
  console.log(events.length === 0 ? "events: same" : `events: ${events.length} differ\n  ${events.slice(0, SHOWN_DIFFERENCES).join("\n  ")}`);
  return events.length === 0;
}

/**
 * Each id's line, the last copy of it, as a hash: two stores hold the same events when these are equal, whatever order their lines are in.
 * @param checkout the checkout whose line reader is used
 * @param store the store that is read
 */
async function eventsOf(checkout: string, store: string): Promise<Map<string, string>> {
  const { eachLine } = await moduleOf(checkout, "src/trace/store/store-reading.ts");
  const events = new Map<string, string>();
  readingFile(store, (fd) => eachLine(fd, (line: Buffer) => {
    if (line.length > 0) events.set(JSON.parse(line.toString("utf8")).id, createHash("sha1").update(line).digest("base64"));
  }));
  return events;
}

function readingFile(path: string, read: FileReader): void {
  const fd = openSync(path, "r");
  try {
    read(fd);
  } finally {
    closeSync(fd);
  }
}

function differences(before: Map<string, string>, after: Map<string, string>): string[] {
  const ids = new Set([...before.keys(), ...after.keys()]);
  return [...ids].filter((id) => before.get(id) !== after.get(id)).map((id) => `${id}: ${before.has(id) ? "" : "not "}before, ${after.has(id) ? "" : "not "}after`);
}

export function sameReport({ checkouts }: Comparison, before: Run, after: Run): boolean {
  const isReport = costOf(checkouts.before, before.store) === costOf(checkouts.after, after.store);
  console.log(`report: ${isReport ? "same" : "differs"}`);
  return isReport;
}

function costOf(checkout: string, store: string): string {
  const out = execFileSync(process.execPath, [BEFORE_HEAP, join(checkout, "src/commands/trace/trace-cli.ts"), "cost", "--by", "row", "--store", store], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES });
  return out.replaceAll(store, "<store>");
}
