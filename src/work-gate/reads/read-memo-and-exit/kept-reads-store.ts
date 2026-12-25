/** The kept reads file: the details and the answers kept between ticks, read whole and written through a rename. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A kept detail is asked again at this age whatever else is true of it: `main` moving under a pull request moves nobody's `updated_at`. */
export const KEPT_READ_MAX_AGE_MS = 10 * 60_000;

const KEPT_READS_FILE = "kept-reads.json";
export type KeptPr = { readAt: number; pr: any; };
export type KeptRepository = { prs?: Record<string, KeptPr>; rows?: { signature: string; readAt: number; rows: any[]; }; answers?: { signature: string; readAt: number; rows: any[]; }; };

export const said = (cause: unknown) => String((cause as { message?: string; })?.message ?? cause).split("\n")[0];

/**
 * A temporary file and a rename, so a tick killed mid-write leaves the old store and never half of one.
 * @param dir the state directory the store is kept in
 * @param kept every repository's kept details, to write
 */
export function saveKept(dir: string, kept: Record<string, KeptRepository>): void {
  const path = join(dir, KEPT_READS_FILE);
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(kept));
  renameSync(`${path}.tmp`, path);
}

/**
 * The kept details. Absent, unreadable or ill-shaped is NONE, said on stderr when it was there: the worst a bad store does is cost the reads it would have saved.
 * @param dir the state directory the store is kept in
 */
export function readKept(dir: string): Record<string, KeptRepository> {
  const path = join(dir, KEPT_READS_FILE);
  return existsSync(path) ? readKeptFile(path) : {};
}

function readKeptFile(path: string): Record<string, KeptRepository> {
  try {
    const kept = JSON.parse(readFileSync(path, "utf8"));
    return kept !== null && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
  } catch (cause) {
    process.stderr.write(`NOTE: ${path} is unreadable (${said(cause)}); the gate reads as it always has\n`);
    return {};
  }
}
