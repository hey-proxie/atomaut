/**
 * The record of the dashboards' problems as both its sides read it (HEY-534). PURE: the board loads it, so nothing here touches a file.
 * @module
 */
import type { Problem } from "./project-dashboards.types.ts";

/** The record's name in the store's folder. */
export const PROBLEMS_FILE = "dashboard-problems.json";

/**
 * The problems a record holds, none for no record. It THROWS on a text that is not a list.
 * @param text what the record holds, or null when there is none
 */
export function problemsIn(text: string | null): Problem[] {
  if (text === null) return [];
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new TypeError("the record of the dashboards' problems is not a list");
  return parsed as Problem[];
}
