/** The limit on one answer's size: whole rows only. PURE. */
import type { Fitted } from "./door.types.ts";
import { ANSWER_BYTES } from "./limits.ts";

/** Room kept for what stands around the rows. */
const AROUND_BYTES = 4096;

/** The first of `rows` that fit in one answer, and what to say when some did not. */
export function fitted<T>(rows: readonly T[]): Fitted<T> {
  let used = AROUND_BYTES;
  const end = rows.findIndex((row) => {
    used += Buffer.byteLength(JSON.stringify(row)) + 1;
    return used > ANSWER_BYTES;
  });
  if (end === -1) return { rows: [...rows], cut: [] };
  return { rows: rows.slice(0, end), cut: [`${rows.length - end} row(s) were left out: one answer holds ${ANSWER_BYTES / 1024} KB`] };
}
