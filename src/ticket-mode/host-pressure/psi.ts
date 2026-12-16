// @ts-check
/** The kernel's pressure stall figures (HEY-143), as `/proc/pressure/{memory,cpu,io}` write them. PURE. */

/** The share of the last 10 and 60 seconds, in percent, that work was stalled. */
export type PsiLine = Readonly<{ avg10: number; avg60: number }>;

/** `some`: at least one task was stalled. `full`: every task was. */
export type Psi = Readonly<{ some: PsiLine; full: PsiLine }>;

/** The CPU file of an older kernel has no `full` line, since a CPU that stalls every task is not a state it can be in. */
const NO_STALL: PsiLine = { avg10: 0, avg60: 0 };

/** The figures of the `/proc/pressure/*` file `text`, or null when it has no readable `some` line. PURE. */
export function parsePsi(text: string): Psi | null {
  const some = lineOf(text, "some");
  return some === null ? null : { some, full: lineOf(text, "full") ?? NO_STALL };
}

/** The figures of the line of `text` that begins with `kind`, or null. PURE. */
function lineOf(text: string, kind: "some" | "full"): PsiLine | null {
  const found = new RegExp(`^${kind} avg10=([\\d.]+) avg60=([\\d.]+) `, "m").exec(text);
  return found === null ? null : { avg10: Number(found[1]), avg60: Number(found[2]) };
}
