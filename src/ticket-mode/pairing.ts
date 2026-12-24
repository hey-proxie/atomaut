// @ts-check
import { randomInt, timingSafeEqual } from "node:crypto";

export const PAIR_MINUTES = 10;
const PAIR_TRIES = 5;
/** Characters a person cannot misread for one another: no 0 or O, no 1, I or L, and no U. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 8;

/** A person reads the code in a terminal and types it into the browser, so the board's key never travels in a URL. */
export type Pairing = Readonly<{
  /** Makes a new code, which replaces any code still live, and returns it as a person reads it: `ABCD-EFGH`. */
  mint: () => string;
  /**
   * Whether `given` is the live code. A match uses the code up. Case, spaces and dashes in `given` do not matter.
   * Five wrong guesses burn the code, so a process on this machine cannot walk the code space: eight characters from an alphabet of 30 is about 6.6e11 codes, and a guesser gets five.
   * @param given what the person typed
   */
  redeem: (given: unknown) => boolean;
}>;

/** The code the board holds, with when it expires and how many wrong guesses it has had. */
type LiveCode = { code: string; expires: number; tries: number };

export function createPairing(now: () => number = Date.now, pick: (n: number) => number = randomInt): Pairing {
  const cell = liveCell();
  return {
    mint: () => mintCode(cell, now, pick),
    redeem: (given) => redeemCode(cell, now, given),
  };
}

/**
 * Makes a code, holds it as the live one, and returns it as a person reads it.
 * @param cell the pairing's live code, replaced
 * @param now the clock
 * @param pick a random index below the alphabet's length
 */
function mintCode(cell: LiveCell, now: () => number, pick: (n: number) => number): string {
  const code = Array.from({ length: LENGTH }, () => ALPHABET[pick(ALPHABET.length)]).join("");
  cell.set({ code, expires: now() + PAIR_MINUTES * 60_000, tries: 0 });
  return `${code.slice(0, LENGTH / 2)}-${code.slice(LENGTH / 2)}`;
}

/**
 * Whether `given` is the live code, using it up on a match and on the fifth wrong guess.
 * @param cell the pairing's live code
 * @param now the clock
 * @param given what the person typed
 */
function redeemCode(cell: LiveCell, now: () => number, given: unknown): boolean {
  const code = String(given ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  const live = unexpiredOf(cell, now);
  if (live === null) return false;
  if (code.length === live.code.length && timingSafeEqual(Buffer.from(code), Buffer.from(live.code))) {
    cell.set(null);
    return true;
  }
  live.tries += 1;
  if (live.tries >= PAIR_TRIES) cell.set(null);
  return false;
}

/**
 * The live code while it has not expired; otherwise null, and the code is dropped.
 * @param cell the pairing's live code, dropped when it has expired
 * @param now the clock
 */
function unexpiredOf(cell: LiveCell, now: () => number): LiveCode | null {
  const live = cell.get();
  if (live === null || now() > live.expires) {
    cell.set(null);
    return null;
  }
  return live;
}

/** A place that holds the live code: `get` reads it and `set` replaces it. */
type LiveCell = Readonly<{ get: () => LiveCode | null; set: (next: LiveCode | null) => void }>;

/**
 * A new cell holding no code.
 */
function liveCell(): LiveCell {
  let live: LiveCode | null = null;
  return {
    get: () => live,
    set: (next) => {
      live = next;
    },
  };
}
