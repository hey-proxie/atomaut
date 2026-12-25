// @ts-check
/**
 * What a run of the compile-cache janitor prints (HEY-320).
 * @module
 */
import type { Figure } from "./figures.types.ts";
import type { SweepOptions } from "./pass.types.ts";
import { type Tally } from "./tally.ts";

const BYTES_PER_GB = 1e9;
const BYTES_PER_MB = 1e6;

/** The lines a run over `root` in `mode` (both of `run`) prints of its `tally`. The last is one logfmt line, which Vector ships from the journal. PURE. */
export function reportLines(tally: Tally, run: Pick<SweepOptions, "mode" | "root">): string[] {
  const what = run.mode === "pass" ? "a pass of the limit" : "a listing, nothing was removed";
  return [
    `${run.root}: ${what}${tally.complete() ? "" : " (not finished: the figures are at least)"}`,
    ...tally.folders().map((line) => `  ${line}`),
    ...(tally.unrecognised() > 0 ? [`  ${tally.unrecognised()} unrecognised name(s) left alone`] : []),
    ...tally.notes().map((note) => `  ${note}`),
    summaryLine(tally),
    logfmtLine(tally),
  ];
}

/** The figures of `tally` for a person. PURE. */
function summaryLine(tally: Tally): string {
  const [removed, left, waiting] = [tally.figure("removed"), tally.figure("left"), tally.figure("waiting")];
  const atLeast = tally.complete() ? "" : "at least ";
  return `removed ${removed.entries} (${gigabytes(removed)}), ${atLeast}${left.entries} left (${gigabytes(left)}), `
    + `${atLeast}${waiting.entries} (${gigabytes(waiting)}) wait for: atomaut prune-compile-cache --allow-clearing`;
}

/** The figures of `tally` for the dashboard. PURE. */
function logfmtLine(tally: Tally): string {
  const [removed, left, waiting] = [tally.figure("removed"), tally.figure("left"), tally.figure("waiting")];
  return `compile-cache removed=${removed.entries} removed_bytes=${removed.bytes} left=${left.entries} left_bytes=${left.bytes} `
    + `waiting=${waiting.entries} waiting_bytes=${waiting.bytes} complete=${tally.complete()}`;
}

/** `bytes` as the janitor says them, in GB. PURE. */
export const gigabytes = ({ bytes }: Figure): string => `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;

/** `bytes` of a folder's index as the janitor says them, in whole MB. PURE. */
export const megabytes = (bytes: number): string => `${Math.round(bytes / BYTES_PER_MB)} MB`;
