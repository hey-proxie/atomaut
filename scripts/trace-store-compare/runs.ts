/**
 * One side's run over its own copy of the store, in a child process.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { Comparison } from "../trace-store-compare.types.ts";
import { BYTES_PER_MB } from "./child-ingest.ts";
import type { Answer, Figures,Request } from "./child-ingest.types.ts";
import type { Run,Side } from "./runs.types.ts";
import { copyStore } from "./store-copy.ts";
import type { Mode } from "./store-copy.types.ts";

export const OUTPUT_LIMIT_BYTES = 256 * BYTES_PER_MB;

/** The heap the old code needs to hold a whole store; the new code runs on Node's own, as its unit does. */
export const BEFORE_HEAP = "--max-old-space-size=8192";

export function runSide(comparison: Comparison, side: Side, mode: Mode): Run {
  const { checkouts, inputs, now } = comparison;
  const store = copyStore(comparison, `${side}-${mode}`, mode);
  const request = { checkout: checkouts[side], storePath: store, inputs, now };
  if (side === "after") console.log(figuresLine(`after ${mode}: index`, child(side, { ...request, action: "index" })));
  const answer = child(side, { ...request, action: "ingest" });
  console.log(figuresLine(`${side} ${mode}`, answer));
  return { store, answer };
}

const SCRIPT = fileURLToPath(new URL("../trace-store-compare.ts", import.meta.url));

export function child(side: Side, request: Request): Answer {
  const flags = side === "before" ? [BEFORE_HEAP] : [];
  const out = execFileSync(process.execPath, [...flags, SCRIPT, "--child", JSON.stringify(request)], { encoding: "utf8", maxBuffer: OUTPUT_LIMIT_BYTES, stdio: ["ignore", "pipe", "inherit"] });
  return JSON.parse(out.trim().split("\n").at(-1) as string) as Answer;
}

function figuresLine(name: string, { wall, cpu, peakMb, writtenMb }: Figures): string {
  return `${name.padEnd(22)} wall ${wall.toFixed(1)} s, CPU ${cpu.toFixed(1)} s, peak ${Math.round(peakMb)} MB, written ${writtenMb.toFixed(1)} MB`;
}
