// @ts-check
import { existsSync, readFileSync } from "node:fs";

import { stateEntryPath } from "../../host/host-config.ts";
import type { LaneStandIn } from "../index.types.ts";
import type { StandInQuery } from "./lane-stand-in.types.ts";

/** A record older than this is not honoured: a seat is ended when its row closes, so a day is longer than any one-shot lives. */
export const STAND_IN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const FILE = "lane-stand-ins.json";

/**
 * The records on disk. A missing or unreadable file is NO records (the rule stays inert, so a claim is refused
 * exactly as before): an unreadable record can only withhold a pass, never grant one.
 *
 * @param path the file the records are read from; defaults to this host's records file
 */
export function readStandIns(path: string = standInPath()): LaneStandIn[] {
  try {
    if (!existsSync(path)) return [];
    return recordsOf(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return [];
  }
}

/** Where the records live on this host. */
export function standInPath(): string {
  return stateEntryPath(FILE);
}

/** The records that `parsed`, the file's JSON, holds. */
function recordsOf(parsed: unknown): LaneStandIn[] {
  return Array.isArray(parsed) ? parsed.filter(isRecord) : [];
}

function isRecord(value: unknown): value is LaneStandIn {
  const candidate = value as Partial<LaneStandIn> | null;
  return typeof candidate === "object" && candidate !== null && typeof candidate.seat === "string" && typeof candidate.owner === "string"
    && Number.isSafeInteger(candidate.row) && typeof candidate.writtenAt === "number";
}

/**
 * Does a fresh record name THIS seat, THIS row and THIS owner? A record lets a spawned seat through only for the
 * exact seat, row and owner it names, while it is fresh: a roster field or a name pattern never does, since a
 * pattern would let every spawned engineer claim every lane row. A closed row passes no row here, so its record stops counting.
 *
 * @param records the records on disk, as readStandIns gives them
 * @param who the seat, row and owner asking, and the time now
 * @param who.seat the seat asking for the row
 * @param who.row the row being claimed
 * @param who.owner the lane owner the row belongs to
 * @param who.now the time now, in epoch milliseconds
 */
export function standsIn(records: readonly LaneStandIn[], who: StandInQuery): boolean {
  return records.some((r) => r.seat === who.seat && r.row === who.row && r.owner === who.owner
    && r.writtenAt <= who.now && who.now <= r.writtenAt + STAND_IN_MAX_AGE_MS);
}
