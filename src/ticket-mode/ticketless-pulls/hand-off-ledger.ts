// @ts-check
/**
 * The hand-off ledger (HEY-157): which ticket the board filed for which pull request at which head, so that no pull request and head gets a second ticket. It is `ticketless-hand-offs.json` in the board's state directory, beside the
 * reruns file (`rerun-tries.ts`), written beside the old file and renamed over it as the filing ledger (`../board-filing/ledger.ts`) is. Every change is a pure function.
 *
 * It is its own file, not a part of the filing ledger: a filing pass saves its own copy of that ledger at its end and would drop an entry written beside it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isSamePull } from "../board-view/pull-url.ts";
import { WINDOW_MS } from "../board-filing/ledger.ts";
import type { HandOffKind } from "./hand-off.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** The ledger's file in the board's state directory. */
export const HAND_OFF_FILE = "ticketless-hand-offs.json";

/** What the ledger holds of one pull request at one head: the case, when it was first seen, the ticket filed (null before), when, whether it is queued, and the words and the time (ms) of the last refusal that holds the next try off. */
export type HandOff = Readonly<{ case: HandOffKind; firstSeen: number; key: string | null; filedAt: number | null; queued: boolean; refused: string | null; retryAt: number | null }>;

/** The entries of the ledger, each under `<url>@<head>`. */
export type HandOffLedger = Readonly<Record<string, HandOff>>;

/** A case seen: which, and when (ms). */
export type Sighting = Readonly<{ kind: HandOffKind; at: number }>;

/** A ticket filed: its key, and when (ms). */
export type Filed = Readonly<{ key: string; at: number }>;

/** A refusal: its words, and the time (ms) before which the board does not try again, or null when it tries again at the next sweep. */
export type Refusal = Readonly<{ words: string; retryAt: number | null }>;

/**
 * Whether the pull request at `url` is held by its hand-off, from the ledger on disk. A ledger that cannot be read holds nothing: the stalls of the pull request are written as they were before the hand-off.
 * @param ctx the board
 * @param url the pull request's address
 */
export function handedOffTo(ctx: PoolContext, url: string): boolean {
  try {
    return isHandedOff(ctx, loadHandOffs(ctx.settings.stateDir), url);
  } catch {
    return false;
  }
}

/**
 * Whether the pull request at `url` is held by its hand-off in `ledger`: a ticket was filed for it at some head, and that ticket's run is on the queue of `ctx`. This closes the gap before the run's `ready-pr` makes `heldBy` hold the pull request.
 * @param ctx the board
 * @param ledger what the board filed for which pull request
 * @param url the pull request's address
 */
export const isHandedOff = (ctx: PoolContext, ledger: HandOffLedger, url: string): boolean => ticketsOf(ledger, url).some((key) => isRunning(ctx, key));

/** The tickets `ledger` holds for the pull request at `url`, at any head. PURE. */
const ticketsOf = (ledger: HandOffLedger, url: string): readonly string[] =>
  Object.entries(ledger).flatMap(([id, { key }]) => (key !== null && isSamePull(urlOf(id), url) ? [key] : []));

/** The address of the pull request the `id` of an entry names. PURE. */
const urlOf = (id: string): string => id.slice(0, id.lastIndexOf("@"));

/** Whether the ticket `key` is on the queue of `ctx` and its run has not finished. */
const isRunning = (ctx: PoolContext, key: string): boolean => ctx.store.get().entries.some(({ ticket, phase }) => ticket.key === key && phase !== "finished");

/** The id of the pull request at `url` at `head`. PURE. */
export const handOffId = (url: string, head: string): string => `${url}@${head}`;

/**
 * The ledger in `stateDir`, or an empty one when there is no file. A file that cannot be read THROWS: read as empty, it would file again what it had filed.
 * @param stateDir the board's state directory
 */
export function loadHandOffs(stateDir: string): HandOffLedger {
  const path = join(stateDir, HAND_OFF_FILE);
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isPlainObject(parsed) || !Object.values(parsed).every(isEntry)) throw new Error(`${path} is not the board's hand-off ledger`);
  return parsed as HandOffLedger;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): boolean => value === null || (typeof value === "number" && Number.isFinite(value));
const isWords = (value: unknown): boolean => value === null || typeof value === "string";
const isEntry = (value: unknown): value is HandOff => isPlainObject(value) && (value.case === "changes-requested" || value.case === "conflict")
  && typeof value.firstSeen === "number" && isTime(value.filedAt) && isWords(value.key) && typeof value.queued === "boolean" && isWords(value.refused) && isTime(value.retryAt);

/**
 * Write `ledger` in `stateDir`: to a temporary file beside the ledger, then renamed over it.
 * @param stateDir the board's state directory
 * @param ledger the ledger as the sweep holds it
 */
export function saveHandOffs(stateDir: string, ledger: HandOffLedger): void {
  const path = join(stateDir, HAND_OFF_FILE);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(ledger, null, 2)}\n`);
  renameSync(next, path);
}

/** `ledger` with the case of `id` seen as `sighting` says: the time of the first sighting is kept. PURE. */
export const seen = (ledger: HandOffLedger, id: string, sighting: Sighting): HandOffLedger =>
  ledger[id] === undefined ? { ...ledger, [id]: { case: sighting.kind, firstSeen: sighting.at, key: null, filedAt: null, queued: false, refused: null, retryAt: null } } : ledger;

/** `ledger` with `change` applied to the entry `id`, which must be there. PURE. */
const changed = (ledger: HandOffLedger, id: string, change: Partial<HandOff>): HandOffLedger => ({ ...ledger, [id]: { ...ledger[id]!, ...change } });

/** `ledger` with the ticket `filed` for `id`. PURE. */
export const withKey = (ledger: HandOffLedger, id: string, filed: Filed): HandOffLedger => changed(ledger, id, { key: filed.key, filedAt: filed.at, refused: null, retryAt: null });

/** `ledger` with the ticket of `id` queued. PURE. */
export const withQueued = (ledger: HandOffLedger, id: string): HandOffLedger => changed(ledger, id, { queued: true, refused: null, retryAt: null });

/** `ledger` with the `refusal` on `id`. PURE. */
export const withRefusal = (ledger: HandOffLedger, id: string, refusal: Refusal): HandOffLedger => changed(ledger, id, { refused: refusal.words, retryAt: refusal.retryAt });

/** Whether the board leaves `id` of `ledger` alone at `now`: a refusal held the next try off until a time that has not come. PURE. */
export const isQuiet = (ledger: HandOffLedger, id: string, now: number): boolean => (ledger[id]?.retryAt ?? 0) > now;

/** How many tickets `ledger` has filed in the UTC day of `now`. PURE. */
export const filedOnDayOf = (ledger: HandOffLedger, now: number): number => {
  const day = new Date(now).toISOString().slice(0, 10);
  return Object.values(ledger).filter(({ filedAt }) => filedAt !== null && new Date(filedAt).toISOString().slice(0, 10) === day).length;
};

/**
 * What a sweep at `now` keeps of `ledger`, having seen the cases `ids`: an entry with no ticket is dropped once its pull request is not seen in the case any more, and one with a ticket is kept for the window after it was filed. PURE.
 * @param ledger the ledger as the sweep holds it
 * @param ids the ids of the cases the sweep saw
 * @param now the sweep's time (ms)
 */
export const kept = (ledger: HandOffLedger, ids: ReadonlySet<string>, now: number): HandOffLedger =>
  Object.fromEntries(Object.entries(ledger).filter(([id, entry]) => (entry.filedAt === null ? ids.has(id) : now - entry.filedAt < WINDOW_MS)));
