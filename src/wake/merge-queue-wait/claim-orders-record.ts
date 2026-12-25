/**
 * The claim-orders record: how many gate orders each claim has been sent, read from its file, and the way to append the next line.
 */
import { readFileSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import type { ClaimOrders } from "../fyi-delivery-and-limits.types.ts";

/**
 * Where the arm of each new per-row worker and every continuation are written: a file BESIDE the wake ledger, one JSON object per line. NOT A LINE IN
 * THE LEDGER ITSELF, because every reader of that file splits a line on tabs and reads the first field as a cause key, so a line of another shape would
 * be counted as a cause (`deliveryCounts`) and could be taken for a marker; the ledger's directory is still the one place a report looks.
 */
export const CLAIM_ORDERS_FILE = "claim-orders";

export function claimOrdersPath(ledgerPath: string) {
  return `${dirname(ledgerPath)}/${CLAIM_ORDERS_FILE}`;
}

/**
 * THE CLAIM-ORDERS RECORD, READ: how many gate orders each claim has been sent, and the way to write the next line. A line that does not parse is SKIPPED
 * WITH A WARNING, not dropped silently: a skipped continuation undercounts, which lets a claim take one more order than the cap, and the warning is how
 * that is seen. NUL bytes are PADDING, not content: a power loss or an fs crash can leave a run of them before an entry that was written whole (#1065), so
 * they are stripped before the line is parsed, and a line that is only padding is skipped without a warning. A missing file is an empty record; any other
 * read failure propagates.
 * @param path the claim-orders file.
 * @param given the seams the file is read, appended and warned through.
 * @param given.read reads the file, `readFileSync` by default.
 * @param given.append appends a line to the file, `appendFileSync` by default.
 * @param given.warn says a line that was skipped.
 */
export function claimOrdersIn(path: string, { read = readFileSync, append = appendFileSync, warn = (line) => process.stderr.write(line) }: { read?: typeof readFileSync; append?: typeof appendFileSync; warn?: (line: string) => void; } = {}): ClaimOrders {
  const counts: Map<string, number> = new Map();
  for (const line of claimOrderText(path, read).split("\n").filter(Boolean)) {
    countClaimLine({ line, path, counts, warn });
  }
  return { counts, append: (entry) => append(path, `${JSON.stringify(entry)}\n`) };
}

function claimOrderText(path: string, read: typeof readFileSync): string {
  try {
    return String(read(path, "utf8"));
  } catch (err: any) {
    if (err?.code === "ENOENT") return "";
    throw new Error(`cannot read ${path}`, { cause: err });
  }
}

function countClaimLine({ line, path, counts, warn }: { line: string; path: string; counts: Map<string, number>; warn: (line: string) => void; }): void {
  const text = line.replaceAll("\0", "");
  if (text.trim() === "") return;
  const counted = attempt(() => {
    const entry = JSON.parse(text);
    if (entry.kind === "continuation") counts.set(entry.claim, (counts.get(entry.claim) ?? 0) + 1);
  });
  if (!counted.ok) warn(`claim-orders: skipped an unreadable line in ${path} (${firstLine(counted.error)}); its claim may be undercounted\n`);
}
