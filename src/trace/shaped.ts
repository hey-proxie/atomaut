/** The one check a parsed JSON value gets: it is an object, so its fields are read as the shape asked for, and a field that is not there reads as absent. */
import { isRecord } from "../lib/values/is-record.ts";

/**
 * Whether `value` is an object, to be read as `Shape`.
 * @param value parsed JSON: a reply, a line of a file, or one item of a list
 */
export const isShaped = <Shape extends object>(value: unknown): value is Shape => isRecord(value);

/**
 * The items of a list that are objects, as `Shape`.
 * @param items the parsed items of a list
 */
export const shapedItems = <Shape extends object>(items: unknown[]): Shape[] => items.filter((item) => isShaped<Shape>(item));
