import { defaultStore } from "../otel-receiver-program.ts";
import { readStore } from "../store.ts";
import { readClosedRows } from "./haiku-tier-report-program/closed-rows.ts";
import { reportLines,windowStartOf } from "./haiku-tier-report-program/report-lines.ts";

export function main(): void {
  const flag = process.argv.indexOf("--store");
  const storePath = flag === -1 ? defaultStore() : process.argv[flag + 1];
  const events = readStore(storePath);
  const now = Date.now();
  const from = windowStartOf(events);
  process.stdout.write(`${reportLines({ closed: from === null ? [] : readClosedRows(from, now), events, now }).join("\n")}\n`);
}

/** The measures of one closed row, re-exported for the packaging tests that read them. */
export type { RowMeasures } from "./haiku-tier-report.types.ts";
