/** The defaults of the ticket settings: what a reader answers when the host file names no value for a setting. */
import type { IdleFillSettings, OperatorSettings } from "./index.types.ts";

/**
 * Whether the answerer is on when `tickets.autoAnswer` is absent (A11-438). It turns on only by evidence: true only when the stored replay of past answered questions (`evals/auto-answer/result.json`) meets the bar
 * (`auto-answer-replay.ts`) for runs' own questions, and a test holds the two together.
 */
export const IS_AUTO_ANSWER_ON_BY_DEFAULT = false;

/**
 * Whether a reviewer's `needs a decision` is tried when `tickets.autoAnswerReviews` is absent (HEY-52). It turns on only by evidence, as {@link IS_AUTO_ANSWER_ON_BY_DEFAULT} does: true only when the reviewers' asks of the stored replay meet the bar by themselves.
 */
export const IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT = false;

/** The confidence an automatic answer needs when `tickets.autoAnswerThreshold` is absent (A11-438). */
export const DEFAULT_AUTO_ANSWER_THRESHOLD = 0.9;

/**
 * Whether the readiness score is on when `tickets.readiness` is absent (A11-443). It turns on only by evidence: true only when the stored check of past tickets against their runs
 * (`evals/readiness/result.json`) shows a clear link (`readiness-check.ts`), and a test holds the two together.
 */
export const IS_READINESS_ON_BY_DEFAULT = false;

/**
 * The tokens a worker eval run spends before it stops (A11-431): ten tickets at the 90th percentile of a first round on this board's outcome log on 2026-11-16 (29M tokens, cache
 * reads included, of 104 runs), rounded up.
 */
export const DEFAULT_EVAL_TOKEN_CAP = 300_000_000;

/** Whether `atomaut eval run --live` may spend the account's credits when `tickets.evalLive` is absent (HEY-637). A person turns it on. */
export const IS_EVAL_LIVE_ON_BY_DEFAULT = false;

/** The live attempts at an improvement in any 7 days, when `tickets.improvements.perWeek` names none (HEY-642). */
export const DEFAULT_IMPROVEMENTS_PER_WEEK = 1;

/** How many hours with no new event make a run, or a pull request, stalled when `tickets.stallTimeoutHours` names none (A11-552). */
export const DEFAULT_STALL_TIMEOUT_HOURS = 3;

/** The idle fill's defaults, when `tickets.idleFill` names none of a key (A11-559): on, and 10 runs a UTC day. */
export const DEFAULT_IDLE_FILL: IdleFillSettings = Object.freeze({ enabled: true, perDay: 10 });

/** The operator run's defaults, when `tickets.operator` names none of a key (A11-555): on, 24 runs a UTC day, 8 actions a run, Haiku, and $0.50 a session. */
export const DEFAULT_OPERATOR: OperatorSettings = Object.freeze({ enabled: true, runsPerDay: 24, actionsPerRun: 8, model: "haiku", maxBudgetUsd: 0.5 });

/** The minutes a queued run waits on overlap before it holds a reservation, when `tickets.overlapReserveMinutes` names none (A11-556). */
export const DEFAULT_OVERLAP_RESERVE_MINUTES = 30;

/** The hours a detector item is listed with no ticket before the board files one for it, when `tickets.filing.afterHours` names none (A11-554). */
export const DEFAULT_FILING_AFTER_HOURS = 6;

/** The tickets the board and the workers file together per UTC day, when `tickets.filing.dailyCap` names none (A11-554). */
export const DEFAULT_FILING_DAILY_CAP = 10;

/** The age in days past which a finding's ticket says how old it is, when `tickets.filing.staleDays` names none (HEY-609). */
export const DEFAULT_STALE_DAYS = 2;
