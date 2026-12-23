/**
 * module: the `board-load` items (HEY-274) -- one when the board writes too much, one when its loop is held too long, and one for each kind of stall of the host that it caused itself -- PURE
 *
 * A BOARD THAT LOADS ITS OWN HOST SAID NOTHING: on 2026-12-22 it wrote 46 MB/s and held 15 starts for the pressure that made. The limits are judged over the last five whole minutes, so one slow start or one long call raises nothing.
 */
import type { BoardSignal } from "../board-signals/store.ts";
import { type BoardLoadView, KEPT_MINUTES, type LoadMinute, type OwnStall } from "./board-load.ts";
import type { OwnResource } from "./share.ts";
import { delayText, megabytes, percent } from "./words.ts";

/** The most the board may write in a minute, as the mean of the kept minutes: 1 MB/s. */
export const WRITES_LIMIT = 60_000_000;

/** A minute in which the loop was held this long or longer counts against the board, in ms. */
export const BLOCK_LIMIT_MS = 2_000;

/** How many such minutes, of those kept, raise the item. */
export const BLOCKED_MINUTES = 2;

/** How long a stall the board caused is listed after it was last seen, in ms. */
export const STALL_LISTED_MS = 5 * 60_000;

/** An item without the time it began, which the sweep keeps while it stands. */
type Found = Omit<BoardSignal, "since">;

/**
 * What of `load` is past its limit at `now`. PURE.
 *
 * @param load the board's load
 * @param now the time it is judged
 */
export function overLimits(load: BoardLoadView, now: number): Found[] {
  const { minutes, ownStalls } = load;
  return [...writesOver(minutes), ...blocksOver(minutes), ...ownStalls.filter(({ at }) => now - at <= STALL_LISTED_MS).map(stallSignal)];
}

function writesOver(minutes: readonly LoadMinute[]): Found[] {
  const written = minutes.map(({ writtenBytes }) => writtenBytes).filter((bytes) => bytes !== null);
  if (written.length < KEPT_MINUTES) return [];
  const mean = written.reduce((sum, bytes) => sum + bytes, 0) / written.length;
  if (mean <= WRITES_LIMIT) return [];
  return [found("writes", `the board writes ${megabytes(mean)} a minute over the last ${KEPT_MINUTES}, past its limit of ${megabytes(WRITES_LIMIT)}`,
    "find what it writes: read `load` in GET /api/health, and which files in the state directory change and how large they are (`tickets/board.db` holds the queue)")];
}

function blocksOver(minutes: readonly LoadMinute[]): Found[] {
  const blocked = minutes.filter(({ blockMs }) => blockMs >= BLOCK_LIMIT_MS);
  if (blocked.length < BLOCKED_MINUTES) return [];
  const longest = Math.max(...blocked.map(({ blockMs }) => blockMs));
  return [found("block", `the board's loop was held for ${delayText(longest)} at the longest, and for ${delayText(BLOCK_LIMIT_MS)} or more in ${blocked.length} of the last ${minutes.length} minutes`,
    "read `blocking` in GET /api/health, which names the calls that held the loop the longest")];
}

const STALL_WORDS: Readonly<Record<OwnResource, Readonly<{ stalled: string; made: string }>>> = {
  io: { stalled: "disk", made: "of the disk's writes" },
  cpu: { stalled: "CPU", made: "of the CPU time used" },
};

function stallSignal({ on, share }: OwnStall): Found {
  const { stalled, made } = STALL_WORDS[on];
  return found(`own-${on}`, `the board was the main cause of the host's ${stalled} pressure in the last ${STALL_LISTED_MS / 60_000} minutes, with ${percent(share)} ${made}: that pressure holds no start`,
    "read `load` in GET /api/health: `minutes` is what the board itself writes, and `share` also counts the programs it runs, such as a reviewer's checkout");
}

/** What every target of this source starts with. */
export const TARGET_PREFIX = "board-load:";

const found = (what: string, reason: string, act: string): Found => ({ kind: "board-load", key: null, reason, act, target: `${TARGET_PREFIX}${what}` });
