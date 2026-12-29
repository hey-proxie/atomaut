/** The mirrored hourly drift record: checked whole before it is read, and cut to names. */
import { readFileSync } from "node:fs";

import type { FleetDriftDifference, FleetDriftReading } from "../incidents/fleet-drift.types.ts";
import type { DriftRecord, UncheckedDrift } from "./fleet-drift.types.ts";
import { workerName } from "./fleet-roster.ts";
import type { PathOption } from "./fleet-roster.types.ts";

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isStringOrNull = (value: unknown): boolean => value === null || typeof value === "string";
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * A record the hourly check wrote, with EVERY field the reading depends on present and of its type: the time it was taken, the start of the run (a string or null),
 * why the manifest could not be read (a string or null), how many boxes answered of how many, the differences and the boxes whose state was lost. `{}` (a check that
 * never ran) is not one, and neither is a record with a field missing or mistyped: a default there (a count of 0, a list of none) would read as a clean fleet.
 * @param record the mirrored record, as read from the file
 */
const isDriftRecord = (record: unknown): record is DriftRecord => isDriftObject(record) && hasDriftStructure(record) && hasDriftFacts(record);

const isDriftObject = (value: unknown): value is UncheckedDrift => typeof value === "object" && value !== null;

/**
 * The record's time and the lists it carries.
 * @param record the mirrored record, as read from the file
 */
const hasDriftStructure = (record: UncheckedDrift): boolean => typeof record.checkedAt === "string" && Array.isArray(record.differences) && isStringList(record.carryLost);

/**
 * The record's run start, why the manifest could not be read, and how many boxes answered of how many.
 * @param record the mirrored record, as read from the file
 */
const hasDriftFacts = (record: UncheckedDrift): boolean => isStringOrNull(record.firstSeenAt) && isStringOrNull(record.unreadable) && isCount(record.reachable) && isCount(record.total);

/**
 * What a difference says besides its box: the field, what it has (or null) and what the manifest wants, and whether the box did not answer this hour.
 * @param entry one difference, as the record lists it
 */
const hasDifferenceFacts = (entry: Record<string, unknown>): boolean =>
  typeof entry.field === "string" && typeof entry.wants === "string" && isStringOrNull(entry.has) && typeof entry.carried === "boolean";

/**
 * Control's hourly drift record, as `fleet-watch` mirrors it onto this host (`runs/fleet-drift-mirror.json`): `{ readAt, record }`, `readAt` the epoch ms of the look
 * that wrote it. **Only names are kept: the box, the field, what it has and what the manifest wants. Nothing else of the record crosses**, so an address could not reach a
 * message even if the record held one. A MISSING mirror throws, and so does a record that is `{}` (the hourly check has not written one yet) or lacks the shape: each is
 * "could not ask", never an all-clear. A manifest the check could not read (`unreadable` is a string) fails the check as a difference does.
 * @param options where the mirror is
 * @param options.path the mirrored drift file
 */
export function readFleetDrift({ path }: PathOption): FleetDriftReading {
  const stored = JSON.parse(readFileSync(path, "utf8"));
  const record = stored?.record;
  if (!isDriftRecord(record)) {
    throw new TypeError(`${path}: a mirrored drift record was expected (the hourly check has not written one, or the file is not one)`);
  }
  const differences = record.differences.map(driftDifference);
  if (!isAllRead(differences)) throw new TypeError(`${path}: a difference in the record is not a box, a field and what the manifest wants`);
  return { readAt: stored.readAt, checkedAt: record.checkedAt, firstSeenAt: record.firstSeenAt, unreadable: record.unreadable !== null,
    reachable: record.reachable, total: record.total, differences, carryLost: record.carryLost.map(workerName) };
}

const isAllRead = (differences: (FleetDriftDifference | null)[]): differences is FleetDriftDifference[] => !differences.includes(null);

/**
 * One difference cut to names, or `null`: an entry that is not a box, a field and what the manifest wants is a record this reader does not understand.
 * @param entry one difference, as the record lists it
 */
function driftDifference(entry: Record<string, unknown>): FleetDriftDifference | null {
  const box = typeof entry?.box === "string" ? workerName(entry.box) : "";
  if (box === "" || !hasDifferenceFacts(entry)) return null;
  return { box, field: entry.field as string, has: entry.has as string | null, wants: entry.wants as string, carried: entry.carried as boolean };
}
