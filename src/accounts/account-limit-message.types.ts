/** A spent allowance as one session said it: the message, and when the allowance returns. */
export type SpentAllowance = Readonly<{ text: string; until: number; }>;

/** A reply's text, and the moment it was written (epoch ms). */
export type ReplyText = Readonly<{ text: string; at: number; }>;

/** The parts of a limit message's reset time, as its words give them. */
export interface ResetWords {
  monthName: string;
  dayOfMonth: string;
  hour: number;
  minute: number;
  timeZone: string;
}

/** A calendar date in a zone: the year, the month (0-based) and the day. */
export type WallDate = { year: number; month: number; day: number; };

/** A wall-clock time in a zone: a calendar date and a time of day. */
export type WallClock = WallDate & { hour: number; minute: number; };

/** The last thing said in a transcript: who said it, the text, and when it was written (epoch ms). */
export type SaidLine = { role: string; text: string; at: number; unanswered?: true; };

/** The message content of a transcript entry, as far as this module reads it. */
export interface TranscriptMessage {
  content?: unknown;
}

/** One block of a message whose content is a list: its text is read when `type` is "text". */
export interface ContentBlock {
  type?: string;
  text?: string;
}

/** A parsed transcript line, as far as this module reads it. */
export interface TranscriptEntry {
  type: string;
  isSidechain?: boolean;
  timestamp?: string;
  message?: TranscriptMessage;
  /** Set on the reply Claude Code writes itself for a request that failed, with the failure's kind and HTTP status when it had one. */
  isApiErrorMessage?: boolean;
  error?: string;
  apiErrorStatus?: number;
}
