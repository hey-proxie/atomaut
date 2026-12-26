import type { Turn } from "../accounts/token-audit.types.ts";

/** A claim of an open row: the row, the session that holds it, the time of the claim, and the open row itself. */
export type ClaimAnchor = { row: number; session: string; at: number; record: any; };

/** The time of a claim and the session that made it, as the window arithmetic reads a claim. */
export type ClaimTime = { session: string; at: number; };

/** A claimed row past the call threshold: its number, its session and the calls counted. */
export type RowCallSignal = { row: number; session: string; calls: number; };

/** The order the call-count signal makes, naming every row past the threshold. */
export type RowCallCountOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The options of `rowCallCountSignals`: the comments of every claimed row, the threshold, the clock and the clearing-time reader. */
export type RowCallCountOptions = {
  /** The comments on every claimed row, `{ number, comments }[]`, read once by the caller. */
  claimedComments?: any[] | null;
  /** The calls past which a row is a split candidate. */
  threshold?: number;
  /** The time the windows are read at, in epoch ms. */
  now?: number;
  /** The clearing time of a row's last wait, or null when it is not read. */
  waitClearedAt?: (row: any) => number | null;
};

/** What the window arithmetic is handed for one claim: the counter of a session's calls from a time, the threshold and the clearing reader. */
export type WaitCounting = {
  count: (since: number) => number;
  threshold: number;
  waitClearedAt: (row: any) => number | null;
};

/** What `signalOfAnchor` is handed: every claim, the comments by row, the turns, the clock, the threshold and the clearing reader. */
export type SignalContext = {
  anchors: ClaimAnchor[];
  byRow: Map<number, any[]>;
  turns: Turn[];
  now: number;
  threshold: number;
  waitClearedAt: (row: any) => number | null;
};

/** The options of `liveClaudeTurns`: the folder of transcripts, the clock, and the age past which a transcript is not read. */
export type LiveTurnsOptions = { root?: string; now?: number; horizonMs?: number; };
