/**
 * What the project-checkout pass last did to a checkout, kept in `<checkout>/.git/atomaut-before-tick.json` beside `primary-build-stamp.json` (HEY-247). The pass writes it and the host alert reads it, so the two share
 * nothing but the file, and a board restart loses nothing. It is written whole, by a temporary file and a rename, so a reader never sees half of it.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** The last run of the declared command, or of the pass standing aside: when, whether it moved the checkout, the first line of why not, and the command. */
export type LastRun = Readonly<{ at: number; ok: boolean; command: string; line: string | null }>;

/** The ref compared with (`origin/main`), when origin was last fetched (ms), the last fetch's error, and the last run. */
export type CheckoutRecord = Readonly<{ ref: string | null; fetchedAt: number | null; fetchError: string | null; run: LastRun | null }>;

export const EMPTY_RECORD: CheckoutRecord = { ref: null, fetchedAt: null, fetchError: null, run: null };

/** The record's path in `checkout`. */
export const recordPath = (checkout: string): string => join(checkout, ".git", "atomaut-before-tick.json");

/**
 * The record of `checkout`, empty when it has none or it cannot be read.
 * @param checkout the checkout's folder
 */
export async function readRecord(checkout: string): Promise<CheckoutRecord> {
  const parsed: unknown = await readFile(recordPath(checkout), "utf8").then((text) => JSON.parse(text), () => null);
  if (typeof parsed !== "object" || parsed === null) return EMPTY_RECORD;
  const { ref, fetchedAt, fetchError, run } = parsed as Partial<Record<keyof CheckoutRecord, unknown>>;
  return { ref: typeof ref === "string" ? ref : null, fetchedAt: typeof fetchedAt === "number" ? fetchedAt : null, fetchError: typeof fetchError === "string" ? fetchError : null, run: lastRunOf(run) };
}

/** `value` as a {@link LastRun}, or `null` when it is not one. */
function lastRunOf(value: unknown): LastRun | null {
  if (typeof value !== "object" || value === null) return null;
  const { at, ok, command, line } = value as Partial<Record<keyof LastRun, unknown>>;
  return typeof at === "number" && typeof ok === "boolean" && typeof command === "string" ? { at, ok, command, line: typeof line === "string" ? line : null } : null;
}

/**
 * Write `record` as the record of `checkout`, whole.
 * @param checkout the checkout's folder
 * @param record what to keep
 * @returns `record`
 */
export async function writeRecord(checkout: string, record: CheckoutRecord): Promise<CheckoutRecord> {
  const path = recordPath(checkout);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record)}\n`);
  await rename(temporary, path);
  return record;
}
