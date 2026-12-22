/**
 * module: the auto-update source of the board's signals (HEY-280): updates that stopped, which nothing else on the host notices
 *
 * On 2026-12-19 an update died while it renamed its own unit, and its host got no release for 3 days. The instance looks at the auto-update by itself: it starts one whose rename was cut short, and lists one that is not
 * registered, does not run, or has not checked for an hour. An auto-update a person turned off is not listed.
 */
import { isOldCheck, lastCheckOf, type StatusFile } from "../../install/update-safety.ts";
import { agoWords } from "../../lib/ago-words.ts";
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import type { AutoUpdateSeams, UpdaterState } from "./reads.ts";

const MINUTE_MS = 60_000;
const START_EVERY_MINUTES = 10;
const FIRST_UPDATE_MINUTES = 15;
/** The least time between two starts of an auto-update whose rename was cut short. */
export const START_EVERY_MS = START_EVERY_MINUTES * MINUTE_MS;
/** How long an instance runs before an old check is listed: a host that was asleep has time for its first update. */
export const FIRST_UPDATE_MS = FIRST_UPDATE_MINUTES * MINUTE_MS;

const KIND = "auto-update-stopped";
const TURN_ON_OR_OFF = "atomaut start auto-update on the host, or atomaut stop auto-update to say it is off on purpose";
const READ_THE_LOG = "read the auto-update service's log on the host, then run atomaut update";

/** What is wrong with the auto-update, and since when (ms) where the reading says it. */
type Found = Readonly<{ target: string; reason: string; act: string; since?: number }>;

/** The board's last start of the auto-update: when, and why it failed, or null. */
type Start = Readonly<{ at: number; failure: string | null }>;

const lastStarts = new WeakMap<AutoUpdateSeams, Start>();

/**
 * Write the `auto-update` signals of `ctx`'s board. Nothing is written while nothing is, and was not, listed, nor by a board that does not watch it.
 * @param ctx the board
 */
export async function syncAutoUpdate(ctx: Pick<PoolContext, "deps" | "settings" | "now">): Promise<void> {
  const seams = ctx.deps.autoUpdate;
  if (seams === undefined) return;
  const { stateDir } = ctx.settings;
  const now = ctx.now();
  const found = await foundBy(seams, now);
  const listed = loadSignals(stateDir).filter(({ kind }) => kind === KIND);
  if (found === null && listed.length === 0) return;
  setSignals(stateDir, "auto-update", found === null ? [] : [signalOf(found, listed, now)]);
}

async function foundBy(seams: AutoUpdateSeams, now: number): Promise<Found | null> {
  const state = await seams.state();
  if (state === "off") return null;
  if (state === "cut-short") return cutShort(await lastStart(seams, now));
  return stoppedAs(state) ?? notChecked(seams.status(), seams.startedAt, now);
}

/**
 * The board's last start of the auto-update, made now when none was made in the last {@link START_EVERY_MS}.
 * @param seams what starts it
 * @param now the moment it is asked (ms)
 */
async function lastStart(seams: AutoUpdateSeams, now: number): Promise<Start> {
  const last = lastStarts.get(seams);
  if (last !== undefined && now - last.at < START_EVERY_MS) return last;
  const start = { at: now, failure: await seams.start() };
  lastStarts.set(seams, start);
  return start;
}

/**
 * The item of a rename that was cut short. PURE.
 * @param start the board's last start of the auto-update
 * @param start.failure why it failed, or null
 */
function cutShort({ failure }: Start): Found {
  const target = "auto-update:cut-short";
  if (failure === null) return { target, reason: "the auto-update's rename was cut short; the board is starting it again", act: `nothing yet: this item goes once the timer runs. If it stays, ${READ_THE_LOG}` };
  return { target, reason: `the auto-update's rename was cut short, and the board could not start it again: ${failure}`, act: "fix what the reason says, then run atomaut start auto-update on the host" };
}

/**
 * The item of an auto-update whose timer does not run, or null for any other state. PURE.
 * @param state how the auto-update stands
 */
function stoppedAs(state: UpdaterState): Found | null {
  if (state === "not-registered") return { target: "auto-update:not-registered", reason: "the auto-update is not registered on this host, so no release reaches it", act: TURN_ON_OR_OFF };
  if (state === "stopped") return { target: "auto-update:stopped", reason: "the auto-update is registered on this host and does not run, so no release reaches it", act: TURN_ON_OR_OFF };
  return null;
}

/**
 * The item of an auto-update that has not checked for an hour, or null. With no check on record the hour counts from the instance's start. PURE.
 * @param status the update status file as read
 * @param startedAt when the instance started (ms)
 * @param now the moment it is asked (ms)
 */
function notChecked(status: StatusFile, startedAt: number, now: number): Found | null {
  const last = lastCheckOf(status);
  const since = last ?? startedAt;
  if (now - startedAt < FIRST_UPDATE_MS || !isOldCheck(since, now)) return null;
  const ago = agoWords(since, now);
  const said = last === null ? `has recorded no check since the board started ${ago} ago${unreadWords(status)}` : `last checked ${ago} ago`;
  return { target: "auto-update:not-checked", since, reason: `the auto-update ${said}, and it should check every 10 minutes`, act: READ_THE_LOG };
}

const unreadWords = (status: StatusFile): string => (status.kind === "unreadable" ? ` (its status file cannot be read: ${status.why})` : "");

/**
 * The signal of what was `found`: since when it says, or else since it was first listed. PURE.
 * @param found what is wrong
 * @param listed the source's signals before this look
 * @param now the moment of this look (ms)
 */
function signalOf(found: Found, listed: readonly BoardSignal[], now: number): BoardSignal {
  const before = listed.find(({ target }) => target === found.target)?.since;
  return { kind: KIND, key: null, ...found, since: found.since ?? before ?? now };
}
