/** One watched thing's state, as the placeholder vocabulary reads it. */
import { parsePlaceholders, readPlaceholders } from "../../placeholders.ts";
import type { ReadDependencies } from "../walk.types.ts";
import { WATCHABLE } from "./kinds.ts";
import type { WatchThing } from "./kinds.types.ts";

/**
 * The state of one thing, read through the placeholder vocabulary's own readers. A reader that cannot answer THROWS, never returns an empty state. This is the same reading
 * a reply to the chairman gets, so a thing the vocabulary cannot read is refused at `add`, not at the first tick.
 * @param target the thing to read
 * @param target.kind the kind of thing: row, pr, run or unit
 * @param target.id the id of that thing
 * @param ports the readers and the clock
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
export async function readState({ kind, id }: WatchThing, { readers, now }: ReadDependencies): Promise<string> {
  const { placeholders, problems } = parsePlaceholders(WATCHABLE[kind].placeholder(id));
  if (problems.length > 0) throw new TypeError(problems[0].reason);
  const { values, failures } = await readPlaceholders(placeholders, { readers, now });
  if (failures.length > 0) throw new Error(failures[0].reason);
  return String(values.get(placeholders[0].raw));
}
