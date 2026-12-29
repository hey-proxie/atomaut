import { randomInt, timingSafeEqual } from "node:crypto";

import type { LinePrinter } from "../index.types.ts";
import type { ChairmanIds } from "../pair.types.ts";
import type { AttemptRun, MessageParts, PairingSession, SessionOptions, SessionVerdict } from "./pairing-session.types.ts";
import { isRawUpdate } from "./updates.ts";

export const PAIRING_TTL_MS = 10 * 60 * 1000;
const CODE_LENGTH = 10;
/** No `0 O 1 I L`: a code is read off a terminal and typed on a phone. 31 symbols over 10 places is about 49 bits. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const PAIR_COMMAND = /^\/pair(?:@\w+)?[ \t]+(\S+)[ \t]*$/;

export const REFUSAL = Object.freeze({
  expired: "the code has expired",
  used: "the code was already used",
  wrong: "the code is wrong",
  notPrivate: "the message was not sent in a private chat with the bot",
  malformed: "the update names no sender or chat",
});

/**
 * ONE pairing attempt's state: the code, when it dies, and whether it has been spent. PURE but for the injected clock.
 * An expired or used-up session refuses before the code is compared, so a late guess learns that the code expired, never that it is close.
 * Anything that is not somebody sending the bot `/pair <code>` is none of pairing's business, and is not worth a line of output.
 * @param options the code, the clock and the lifetime of this attempt
 * @param options.code the code the chairman was shown
 * @param options.now returns the current time, in epoch milliseconds
 * @param options.ttlMs how long the code lives, in milliseconds
 */
export function createPairingSession({ code, now, ttlMs = PAIRING_TTL_MS }: SessionOptions): PairingSession {
  if (typeof code !== "string" || code === "") throw new TypeError("a pairing code is a non-empty string");
  const expiresAt = now() + ttlMs;
  let isSpent = false;
  return {
    code,
    expiresAt,
    expired: () => now() >= expiresAt,
    attempt: (update) => judgeAttempt({ update, code, expiresAt, now, isSpent: () => isSpent, markSpent: () => { isSpent = true; } }),
  };
}

function judgeAttempt({ update, code, expiresAt, now, isSpent, markSpent }: AttemptRun): SessionVerdict {
  const parts = messageParts(update);
  const guess = parts?.text.match(PAIR_COMMAND)?.[1];
  if (parts === null || guess === undefined) return { outcome: "ignored" };
  if (parts.chatType !== "private") return { outcome: "refused", reason: REFUSAL.notPrivate };
  if (now() >= expiresAt) return { outcome: "refused", reason: REFUSAL.expired };
  if (isSpent()) return { outcome: "refused", reason: REFUSAL.used };
  if (!isSameCode(guess, code)) return { outcome: "refused", reason: REFUSAL.wrong };
  markSpent();
  return { outcome: "paired", userId: parts.userId, chatId: parts.chatId };
}

/**
 * The parts pairing reads, or null when it is not a message.
 * @param update one update from Telegram, as `getUpdates` returns it
 */
function messageParts(update: unknown): MessageParts | null {
  const message = isRawUpdate(update) ? update.message : undefined;
  const userId = message?.from?.id;
  const chatId = message?.chat?.id;
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(chatId)) return null;
  return { userId: Number(userId), chatId: Number(chatId), chatType: String(message?.chat?.type), text: typeof message?.text === "string" ? message.text : "" };
}

/**
 * Equal, without the time telling how many leading characters matched.
 * @param left the code the person sent
 * @param right the code the session holds
 */
function isSameCode(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/**
 * Hands each update of a batch to the session, in order, so two correct codes in one batch pair the first and refuse the second.
 * Returns who proved the code, if anyone did.
 * @param batch the updates to judge, in order
 * @param session the pairing's session, which judges each update
 * @param print writes a line for the chairman
 */
export function judgeBatch(batch: unknown[], session: PairingSession, print: LinePrinter): ChairmanIds | null {
  let paired: ChairmanIds | null = null;
  for (const update of batch) paired = judgeUpdate(update, session, print) ?? paired;
  return paired;
}

/**
 * Hands one `update` to the `session`, says a refusal with `print`, and returns who it paired, if it did.
 * A refusal goes to the chairman's shell only and the bot never answers a stranger, so it is no oracle for a guess.
 * @param update one update from Telegram
 * @param session the pairing's session, which judges the update
 * @param print writes a line for the chairman
 */
function judgeUpdate(update: unknown, session: PairingSession, print: LinePrinter): ChairmanIds | null {
  const verdict = session.attempt(update);
  if (verdict.outcome === "refused") print(`pairing refused: ${verdict.reason}; nothing was written`);
  return verdict.outcome === "paired" ? { userId: verdict.userId, chatId: verdict.chatId } : null;
}

/** A fresh code from the system's randomness. */
export function generateCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}
