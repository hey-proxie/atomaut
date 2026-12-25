/** This file is pure and imports no React. */
import type { PollState } from "../api/use-poll.types.ts";
import type { QueueView } from "../api/types.ts";

/** How long the queue poll must have failed, from its first failure of the outage, before Updating says it is taking longer than usual. A restart takes 10 to 30 s. */
export const SLOW_AFTER_MS = 60_000;

/** How long Back stays before the page reloads itself onto the new version's code. */
export const BACK_AFTER_MS = 5_000;

/** What the instance says of the update: the version it runs, the breaking release that drains, and the version a running update is moving to. An older instance leaves out what it does not know. */
export type UpdateInfo = Partial<QueueView["update"]>;

export type Release = "normal" | "breaking";

/** An update the page has reason to think is under way: which kind, the version the instance ran and the one it is moving to. */
export type Underway = Readonly<{ release: Release; from: string; to: string }>;

/** The run of failed polls the page is in, from when the first one failed, with what the last good read said of the update. */
export type Outage = Readonly<{ since: number; known: UpdateInfo | null }>;

/** The page's back on the version it moved to: that version as it was read, and which kind of release it was. */
export type Back = Readonly<{ to: string; release: Release }>;

/** What the page remembers across polls: the outage it is in, and the Back it has reached (kept until the page reloads). */
export type Track = Readonly<{ outage: Outage | null; back: Back | null }>;

export const IDLE: Track = { outage: null, back: null };

/** One queue poll as the model sees it: its state, the `update` of its (last good) data, and when it was seen. */
export type Read = Readonly<{ state: PollState; update: UpdateInfo | null; at: number }>;

/**
 * What the page remembers after a poll. A `reconnecting` poll starts an outage, or continues the one it is in; a good read ends it, and is a Back when the version changed; any other state (loading, an error
 * the server answered with, an unreachable SSH connection) ends it with no screen. Back stays until a new outage starts. Returns `track` itself when nothing changed. PURE.
 * @param track what the page remembers before the poll
 * @param read the poll as the model sees it
 * @param read.state the poll's state
 * @param read.update the `update` of the poll's last good data, if any
 * @param read.at when the poll was seen, in milliseconds
 */
export function trackAfter(track: Track, { state, update, at }: Read): Track {
  if (state === "reconnecting") return track.outage !== null ? track : { outage: { since: at, known: update }, back: null };
  if (state === "ready" || state === "empty") {
    if (track.outage === null) return track;
    return { outage: null, back: backAfter(track.outage.known, update) ?? track.back };
  }
  return track.outage === null ? track : { ...track, outage: null };
}

/**
 * The Back a first good read makes, or null: the version it reports is not the one the page knew, which is the page's proof that the instance moved. PURE.
 * @param known the update the page knew before the outage, if any
 * @param update the update the first good read after the outage reports, if any
 */
function backAfter(known: UpdateInfo | null, update: UpdateInfo | null): Back | null {
  const [before, after] = [known?.version ?? null, update?.version ?? null];
  if (before === null || after === null || before === after) return null;
  return { to: after, release: known?.note === undefined || known.note === null ? "normal" : "breaking" };
}

/**
 * Whether an outage has lasted long enough to be Slow, at `now`. PURE.
 * @param outage the outage the page is in
 * @param outage.since when its first failed poll was, in milliseconds
 * @param now the current time in milliseconds
 */
export const isSlow = ({ since }: Outage, now: number): boolean => now - since >= SLOW_AFTER_MS;

/** The screen the page shows. */
export type UpdateView =
  | Readonly<{ kind: "none" }>
  | (Underway & Readonly<{ kind: "updating"; slow: boolean }>)
  | (Back & Readonly<{ kind: "back" }>);

export const NO_UPDATE: UpdateView = { kind: "none" };

/**
 * The screen for what the page remembers, at `now`: Back once reached, Updating through an outage that has a reason, else none. PURE. Updating shows through an outage only when the last good read
 * showed an update underway, so a plain restart keeps the quiet Reconnecting line.
 * @param track what the page remembers
 * @param track.outage the outage the page is in, if any
 * @param track.back the Back the page has reached, if any
 * @param now the current time in milliseconds
 */
export function viewOf({ outage, back }: Track, now: number): UpdateView {
  if (back !== null) return { kind: "back", ...back };
  const underway = outage === null ? null : underwayOf(outage.known);
  return outage === null || underway === null ? NO_UPDATE : { kind: "updating", ...underway, slow: isSlow(outage, now) };
}

/**
 * The update an instance's answer says is under way, or null: the target is the drain note's, else `next`, and the version the instance runs is where it moves from. Without both, or when they
 * are the same version (a drain record that outlives the swap), there is nothing to show "from vX to vY" for. PURE.
 * @param update what the instance says of the update, when it says anything
 */
export function underwayOf(update: UpdateInfo | null | undefined): Underway | null {
  const note = update?.note ?? null;
  const from = update?.version ?? null;
  const to = note?.target ?? update?.next ?? null;
  if (from === null || to === null || from === to) return null;
  return { release: note === null ? "normal" : "breaking", from, to };
}
