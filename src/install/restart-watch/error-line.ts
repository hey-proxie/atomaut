/** The last error a service's log holds, redacted and cut short, for the finding that names it (HEY-374). */
import { redact } from "../../messaging/ledger/ledger.ts";

export const LINE_LIMIT = 200;

const ERROR_LINE = /^\S*(?:Error|Refusal):|REFUSED|ERROR/;

/** The last line of `log` that names an error, else the last that is not blank; null for a log with none. */
export function errorLineOf(log: string): string | null {
  const lines = log.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const line = lines.findLast((each) => ERROR_LINE.test(each)) ?? lines.at(-1);
  return line === undefined ? null : redact(line).slice(0, LINE_LIMIT);
}
