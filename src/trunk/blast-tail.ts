// @ts-check
/**
 * This leaf imports no `corpus` and reads one file through a seam, so its test reaches no host state.
 */
import { readFileSync } from "node:fs";
import { BLOCKING_FILE, MAX_TICK_GAP_MS, parseRecord } from "../blocking-impact.ts";
import type { BlockingRecord } from "../index.types.ts";
import type { RecordSeams } from "./blast-tail.types.ts";

/**
 * THE LINE, as the tail of an order (`\n\n` first), or `""` when `row` shelves nothing. It names every row, because a cut list would be a second reading. A holder blocking 1 to 4 rows gets the line too: the 5-row threshold belongs to the incident, not to the information.
 * @param row the row whose holder is told what its claim blocks
 * @param record the gate's last record, or `null` when there is none
 * @param now the current time in milliseconds
 */
export function blastTail(row: number, record: BlockingRecord | null, now: number): string {
  const shelved = shelvedBehind(row, record, now);
  if (shelved.length === 0) return "";
  return `\n\nLanding this is your first job: your claim blocks ${shelved.length} ${shelved.length === 1 ? "row" : "rows"} (${shelved.map((n) => `#${n}`).join(", ")}), `
    + "which the gate cannot offer while you hold this Region. Land it, split the Region, or release the claim.";
}

/**
 * The rows shelved behind whoever holds `row`, from the last tick's holdings, or `[]` when nothing is known to be. A record older than one missed tick is not a reading of NOW (the gate
 * advances it every two minutes, and a gap beyond `MAX_TICK_GAP_MS` is a break in observation), and a record from before `holdings` was kept says nothing: both are an empty list.
 * It reads the gate's record and never recounts it, so the list is the gate's own list.
 * @param row the row whose holder's shelved rows are asked for
 * @param record the gate's last record, or `null` when there is none
 * @param now the current time in milliseconds
 */
export function shelvedBehind(row: number, record: BlockingRecord | null, now: number): number[] {
  if (record?.holdings === undefined || now - record.at > MAX_TICK_GAP_MS) return [];
  const rows = Object.values(record.holdings).filter((holding) => holding.heldRows.includes(row)).flatMap((holding) => holding.rows);
  return [...new Set(rows)].toSorted((a, b) => a - b);
}

/**
 * @returns the gate's last record in `stateDir`, or `null` when there is none or it cannot be read (a wake is never refused for a missing reading); an unreadable one is REPORTED, an absent one is the ordinary case before the first tick
 * @param stateDirectory the directory the gate writes its record in
 * @param seams the file reader and the logger, both optional
 * @param seams.read reads the record file as text
 * @param seams.log writes a line when the record exists but cannot be read
 */
export function readBlockingRecord(stateDirectory: string, { read = (path: string) => readFileSync(path, "utf8"), log = (line: string) => process.stderr.write(`${line}\n`) }: RecordSeams = {}): BlockingRecord | null {
  const path = `${stateDirectory}/${BLOCKING_FILE}`;
  try {
    return parseRecord(read(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") log(`blast-tail: ${path} could not be read (${String((error as Error)?.message ?? error).split("\n", 1)[0].slice(0, 160)}); this wake names no blocked rows`);
    return null;
  }
}
