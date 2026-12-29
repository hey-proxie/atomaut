/** The one check a GitHub reply gets: it is an object, so its fields are read as the shape of the thing asked for, and a field that is not there reads as absent. */
import { isRecord } from "../../lib/values/is-record.ts";

/**
 * Whether `value` is an object, to be read as `Shape`.
 * @param value the parsed JSON of a reply, or one item of it
 */
export const isReply = <Shape extends object>(value: unknown): value is Shape => isRecord(value);

/**
 * The items of a list that are objects, as `Shape`.
 * @param items the parsed items of a list
 */
export const repliesOf = <Shape extends object>(items: unknown[]): Shape[] => items.filter((item) => isReply<Shape>(item));
