// @ts-check
import { randomInt, timingSafeEqual } from "node:crypto";
import type { Clock, LiveCell, LiveCode, Pairing, RandomPick } from "./pairing.types.ts";

export const PAIR_MINUTES = 10;
const PAIR_TRIES = 5;
/** Characters a person cannot misread for one another: no 0 or O, no 1, I or L, and no U. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 8;

export function createPairing(now: Clock = Date.now, pick: RandomPick = randomInt): Pairing {
  const cell = liveCell();
  return {
    mint: () => mintCode(cell, now, pick),
    redeem: (given) => isCodeRedeemed(cell, now, given),
  };
}

/**
 * Makes a code, holds it as the live one, and returns it as a person reads it.
 * @param cell the pairing's live code, replaced
 * @param now the clock
 * @param pick a random index below the alphabet's length
 */
function mintCode(cell: LiveCell, now: Clock, pick: RandomPick): string {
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
// eslint-disable-next-line unicorn/prefer-default-parameters -- a default would not take null, which a typed value can be, and the text must read as empty then
function isCodeRedeemed(cell: LiveCell, now: Clock, given: unknown): boolean {
  const code = String(given ?? "").toUpperCase().replaceAll(/[^0-9A-Z]/g, "");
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
function unexpiredOf(cell: LiveCell, now: Clock): LiveCode | null {
  const live = cell.get();
  if (live === null || now() > live.expires) {
    cell.set(null);
    return null;
  }
  return live;
}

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
