// @ts-check
/**
 * Which runs wait for fleet boxes, and the arguments that register or end such a wait (HEY-558). PURE.
 */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Wait } from "../wait-on/index.types.ts";
import { isWaitRead } from "../wait-on/wait-watch.ts";
import type { BoxWaiter, MaybeWaiting } from "./index.types.ts";

/**
 * The box waits of the running runs whose wait the board still reads. A run that plans several tickets has one, under its first ticket's key.
 * @param entries the queue's entries
 */
export function boxWaiters(entries: readonly Entry[]): BoxWaiter[] {
  const waiting = entries.map((entry) => ({ run: entry.batch ?? entry.ticket.key, key: entry.ticket.key, want: wantOf(entry) })).filter(isWaiting);
  const firstOfRun = new Map(waiting.toReversed().map((each) => [each.run, each]));
  return waiting.filter((each) => firstOfRun.get(each.run) === each).map(({ key, want }) => ({ key, want }));
}

const isWaiting = <Run extends MaybeWaiting>(run: Run): run is Run & BoxWaiter => run.want !== undefined;

/** The client's arguments for the boxes the run of `entry` waits for, or undefined when it waits for none. A wait on the whole fleet names none. */
function wantOf(entry: Entry): readonly string[] | undefined {
  const { phase, working } = entry;
  if (phase !== "running" || working === undefined || !isWaitRead(working)) return undefined;
  const boxes = working.waits?.map(boxesOf).find((each) => each !== undefined);
  if (boxes === undefined) return undefined;
  return typeof boxes === "number" ? ["--boxes", String(boxes)] : ["--box", boxes.join(",")];
}

const boxesOf = (wait: Wait): number | readonly string[] | undefined => (wait.kind === "fleetFree" ? wait.boxes : undefined);

/** Registers or refreshes the wait of `waiter`. */
export const waitArguments = (waiter: BoxWaiter): string[] => ["wait", "--label", waiter.key, ...waiter.want, "--json"];

/** Ends the wait of the ticket `key`. */
export const stopArguments = (key: string): string[] => ["wait", "--label", key, "--stop", "--json"];

/** Asks for the notices nobody was told yet (HEY-673). */
export const NOTICES_ARGUMENTS: readonly string[] = ["notices", "--json"];

/** Says the question `id` was delivered, which starts its holder's time. */
export const toldArguments = (id: string): string[] => ["told", id, "--json"];
