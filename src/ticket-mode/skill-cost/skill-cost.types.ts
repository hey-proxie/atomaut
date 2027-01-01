import type { Tokens, Turn } from "../outcomes/index.types.ts";

/** What a skill's input and output were spent on, in units. */
export type Parts = { instructions: number; carried: number; code: number; output: number; helpers: number };

/** The tokens and the units of one group of turns that one model answered. */
export type Spend = { tokens: Tokens; parts: Parts };

/** Spend by the model that answered. */
export type ModelSpend = Record<string, Spend>;

/** What stood between a review and the one before it: nothing the transcript shows, an edit, or a shell command that may have edited. */
export type Before = "none" | "change" | "shell";

/** One call of a skill, and everything spent from it to its end. */
export type Span = {
  skill: string;
  /** Which call of this skill in its session this is, from 1. */
  nth: number;
  /** For a later call: what stood between it and the one before. */
  before?: Before;
  /** A skill called inside `create-ticket`: its row holds its own text only, already counted in `create-ticket`'s. */
  isNested?: true;
  spend: ModelSpend;
  /** The input and output units of the turns after the first edit or test run, helpers left out. */
  fixingUnits: number;
};

/** One firing of the Stop hooks. */
export type StopFiring = {
  isSentBack: boolean;
  hooks: { name: string; ms: number }[];
  /** The tokens the next turn's context holds beyond the last turn's context, its output and the new input's estimate; absent when no turn followed. */
  added?: number;
};

/** One ticket session's cost. */
export type SessionCost = {
  ticket: string;
  session: string;
  /** Everything the session spent, its helpers included. */
  total: ModelSpend;
  spans: Span[];
  helpers: { count: number; units: number };
  stops: StopFiring[];
  /** Files of the session that could not be read, each with why: its figures are then lower than what was spent. */
  unread: string[];
};

/** A session's cost, or why its transcript could not be read. */
export type SessionRead = SessionCost | { ticket: string; session: string; unreadable: string };

/** One transcript of a ticket session on disk. */
export type SessionFile = { ticket: string; session: string; file: string; modified: number };

/** What to read: the newest `sessions`, of `tickets` when any are named, changed since `since`. */
export type Selection = { sessions: number; tickets: readonly string[]; since?: number };

/** One row of a table: a skill or a ticket, by model. */
export type Row = { name: string; model: string; spend: Spend };

/** One skill's row over all sessions read. */
export type SkillRow = Row & { isNested: boolean; sessions: number; calls: number };

/** One measured cause of cost, in units. */
export type Cause = { name: string; units: number; note: string };

/** What one Stop hook took. */
export type HookTime = { name: string; firings: number; medianMs: number; p95Ms: number };

/** The Stop hooks' firings over all sessions read. */
export type StopReport = {
  firings: number;
  silent: number;
  sentBack: number;
  hooks: HookTime[];
  /** The median tokens added to the next turn, and the firings that had one. */
  addedSilent: { count: number; median: number };
  addedSentBack: { count: number; median: number };
};

/** A skill's row while sessions are added to it: `seen` holds the sessions that used it. */
export type SkillTally = Omit<SkillRow, "sessions"> & { seen: Set<string> };

/** One span of the session it was read from. */
export type SessionSpan = { session: string; span: Span };

/** One model's spend in one call of a skill, and the session it was made in. */
export type SessionRow = { session: string; row: Omit<SkillRow, "sessions" | "calls"> };

/** One figure of a session's helpers. */
export type HelperFigure = (helpers: SessionCost["helpers"]) => number;

/** What the command was asked. */
export type Options = Selection & { json: boolean };

/** The folder's helpers, as read. */
export type Helpers = { helpers: Turn[][]; unread: string[] };

/** A file's text, or why it could not be read. */
export type FileText = { text: string } | { unreadable: string };

/** What the command prints. */
export type Report = {
  sessions: number;
  totalUnits: number;
  skills: SkillRow[];
  tickets: Row[];
  causes: Cause[];
  laterReviews: Record<Before, { count: number; units: number }>;
  stops: StopReport;
  unread: string[];
};
