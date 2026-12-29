/** The one check a parsed JSON value gets: it is an object, so its fields are read as the shape asked for, and a field that is not there reads as absent. */
import { isRecord } from "../lib/values/is-record.ts";

/** A value that had to be an object was not: GitHub's GraphQL answers `null` for a node it cannot show, and a figure read past one would be too low. */
export class NotAnObjectError extends TypeError {
  override name = "NotAnObjectError";
}

/**
 * Whether `value` is an object, to be read as `Shape`.
 * @param value parsed JSON: a reply, a line of a file, or one item of a list
 */
export const isShaped = <Shape extends object>(value: unknown): value is Shape => isRecord(value);

/**
 * Every item of a list that feeds a figure or a record, as `Shape`. One that is no object is refused, never left out.
 * @param items the parsed items of a list
 * @param listing what is listed, for the refusal
 */
export const everyItemShaped = <Shape extends object>(items: unknown[], listing: string): Shape[] =>
  items.map((item, position) => requireShaped<Shape>(item, `position ${position} of ${listing}`));

/**
 * `value` as `Shape`; refused by name when it is no object.
 * @param value parsed JSON
 * @param what what was being read, for the refusal
 */
export function requireShaped<Shape extends object>(value: unknown, what: string): Shape {
  if (!isShaped<Shape>(value)) throw new NotAnObjectError(`${what} holds no object (${JSON.stringify(value)}): refusing to read on without it`);
  return value;
}

/**
 * The items of a list that are objects, as `Shape`. Only for a list searched for one item, where an item that is no object cannot be the one.
 * @param items the parsed items of a list
 */
export const onlyShapedItems = <Shape extends object>(items: unknown[]): Shape[] => items.filter((item) => isShaped<Shape>(item));
