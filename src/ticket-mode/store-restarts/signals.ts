// @ts-check
/** The signals of the store's rises (HEY-511): one for each container that restarted or was killed for memory in the last 24 hours. PURE. */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { Rise, Tally } from "./store-restarts.types.ts";

const BYTES_PER_MB = 1024 ** 2;
const ACT = "compare what it needs with its limit in host/monitoring/compose.yaml, and file a ticket (file_ticket) for what is short or wrong";

/** One signal for each container of `rises`, by name. PURE. */
export function signalsOf(rises: readonly Rise[]): BoardSignal[] {
  const byName = Map.groupBy(rises, (rise) => rise.name);
  return byName.keys().toArray().toSorted(compareCodeUnits).map((name) => signalOf(name, byName.get(name) ?? []));
}

/** The signal of the container `name`, whose `rises` are in the order they were found. */
function signalOf(name: string, rises: readonly Rise[]): BoardSignal {
  return { kind: "store-restarted", key: null, target: name, since: Math.max(...rises.map(({ at }) => at)), reason: sentenceOf(name, rises), act: ACT };
}

/** How often the container `name` restarted and was killed in its `rises`, when last, and why. PURE. */
function sentenceOf(name: string, rises: readonly Rise[]): string {
  const restarts = rises.reduce((sum, rise) => sum + rise.restarts, 0);
  const kills = rises.flatMap((rise) => rise.kills);
  const what = restarts > 0 ? `restarted ${timesWords(restarts)}` : "was killed for memory";
  const count = restarts > 0 ? "" : killCountWords(kills.length);
  return `${name} ${what}${count} ${whenWords(rises)}${reasonWords(name, { rises, restarts, kills })}`;
}

/** Over what time the `rises` happened, and when last. A look after a long gap does not know when a restart was, so it names the gap, and a last time only from a kill. PURE. */
function whenWords(rises: readonly Rise[]): string {
  const gaps = rises.flatMap(({ unseenSince }) => unseenSince ?? []);
  if (gaps.length === 0) return `in the last 24 hours, last at ${clockWords(Math.max(...rises.map(lastOf)))}`;
  const kills = rises.flatMap((rise) => rise.kills);
  const last = kills.length === 0 ? "" : `, last at ${clockWords(Math.max(...kills.map((kill) => kill.at)))}`;
  return `since ${new Date(Math.min(...gaps)).toISOString().slice(0, 10)} ${clockWords(Math.min(...gaps))}, when the board had last looked${last}`;
}

const clockWords = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

const lastOf = ({ at, kills }: Rise): number => (kills.length === 0 ? at : Math.max(...kills.map((kill) => kill.at)));

const timesWords = (count: number): string => `${count} time${count === 1 ? "" : "s"}`;

const killCountWords = (count: number): string => (count === 0 ? "" : ` ${timesWords(count)}`);

/**
 * Why, from the kills the kernel's lines name and the looks that could not read them. It never guesses.
 * @param name the container
 * @param tally its rises
 * @param tally.rises what each look found
 * @param tally.restarts how often it restarted in them
 * @param tally.kills the kills in them
 */
function reasonWords(name: string, { rises, restarts, kills }: Tally): string {
  const unread = rises.findLast((rise) => rise.unread !== undefined)?.unread;
  if (kills.length === 0) return unread === undefined ? `; not for memory: read \`docker logs ${name}\`` : `; the reason could not be read (${unread})`;
  const killed = restarts > 0 ? `; the kernel killed it for memory ${timesWords(kills.length)}${whereWords(rises)}` : whereWords(rises);
  if (kills.length >= restarts) return killed;
  return `${killed}; ${unread === undefined ? "the rest ended for another reason" : `the reason for the rest could not be read (${unread})`}`;
}

/** By the kills of `rises`, at which limit, or while the host was out of memory; both, with how many of each, when both happened. */
function whereWords(rises: readonly Rise[]): string {
  const kills = rises.flatMap((rise) => rise.kills);
  const own = kills.filter((kill) => kill.ownLimit).length;
  if (own === 0) return ", while the host was out of memory";
  const host = kills.length - own;
  const limit = limitWords(rises);
  return host === 0 ? `,${limit}` : `, ${own}${limit} and ${host} while the host was out of memory`;
}

/** The limit of the last of `rises` that found a kill at it; a container with none says so. */
function limitWords(rises: readonly Rise[]): string {
  const bytes = rises.findLast((rise) => rise.kills.some((kill) => kill.ownLimit))?.limitBytes ?? 0;
  return bytes > 0 ? ` at its limit of ${Math.round(bytes / BYTES_PER_MB)} MB` : " at a limit Docker does not name";
}
