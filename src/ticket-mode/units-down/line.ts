/**
 * The one line a board writes in its own log about its host's failed units (HEY-330): the log shipper carries it to the store, where the board that watches the host reads it. It never holds a unit's
 * own last line, which could mark it as an error and raise an alert about the board itself.
 * @module
 */
import { isName } from "../failure-alerts/errors.ts";
import type { DownUnit } from "./items.types.ts";

export const LINE_START = "units down: ";

/** The line of `units`; an empty list is what says that a unit recovered. PURE. */
export const unitsDownLine = (units: readonly DownUnit[]): string => `${LINE_START}${JSON.stringify(units)}`;

/** The units `message` lists, or null when it is not a valid line: every name of it goes into a query and a command. PURE. */
export function unitsDownOf(message: string): DownUnit[] | null {
  try {
    return listedIn(message);
  } catch {
    return null;
  }
}

/** As {@link unitsDownOf}, but THROWS for a `message` whose list is not JSON. */
function listedIn(message: string): DownUnit[] | null {
  const at = message.indexOf(LINE_START);
  if (at === -1) return null;
  const units: unknown = JSON.parse(message.slice(at + LINE_START.length));
  return Array.isArray(units) && units.every(isDownUnit) ? units : null;
}

const isPositive = (value: unknown): boolean => value === undefined || (Number.isSafeInteger(value) && (value as number) > 0);
const isUnitName = (value: unknown): boolean => typeof value === "string" && isName(value);

function isDownUnit(value: unknown): value is DownUnit {
  if (typeof value !== "object" || value === null) return false;
  const { unit, since, timer, port, holder, pid } = value as Record<string, unknown>;
  const isHolder = holder === undefined || isUnitName(holder);
  const isTimer = timer === undefined || timer === true;
  return isTimer && isUnitName(unit) && (since === null || typeof since === "number") && isHolder && isPositive(port) && isPositive(pid);
}
