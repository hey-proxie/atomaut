import type { QueueView } from "../api/types.ts";
import type { PollState } from "../api/use-poll.types.ts";

/** What the instance says of the update: the version it runs, the breaking release that drains, and the version a running update is moving to. An older instance leaves out what it does not know. */
export type UpdateInfo = Partial<QueueView["update"]>;

/** The kind of release: a normal one, or a breaking one that waits for the live runs to finish. */
export type Release = "normal" | "breaking";

/** An update the page has reason to think is under way: which kind, the version the instance ran and the one it is moving to. */
export type Underway = Readonly<{ release: Release; from: string; to: string }>;

/** The run of failed polls the page is in, from when the first one failed, with what the last good read said of the update. */
export type Outage = Readonly<{ since: number; known: UpdateInfo | null }>;

/** The page's back on the version it moved to: that version as it was read, and which kind of release it was. */
export type Back = Readonly<{ to: string; release: Release }>;

/** What the page remembers across polls: the outage it is in, and the Back it has reached (kept until the page reloads). */
export type Track = Readonly<{ outage: Outage | null; back: Back | null }>;

/** One queue poll as the model sees it: its state, the `update` of its (last good) data, and when it was seen. */
export type Read = Readonly<{ state: PollState; update: UpdateInfo | null; at: number }>;

/** The screen the page shows. */
export type UpdateView =
  | Readonly<{ kind: "none" }>
  | (Underway & Readonly<{ kind: "updating"; slow: boolean }>)
  | (Back & Readonly<{ kind: "back" }>);

/** The screen the page shows when there is an update to show: every view but `none`. */
export type ShownUpdateView = Exclude<UpdateView, Readonly<{ kind: "none" }>>;

/** The view of an update that is under way, which the Updating screen and the report read. */
export type UpdatingView = Extract<UpdateView, Readonly<{ kind: "updating" }>>;
