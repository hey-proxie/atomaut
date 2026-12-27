import type { Reading } from "./index.types.ts";

/**
 * HOW LONG AN ORDER MAY WAIT ON A SESSION THAT IS BUSY BEFORE THE WAIT IS A STALL: FIFTEEN MINUTES (#3448, the chairman, 2026-10-04). ONE number for
 * both of its readers: `wake.ts`'s deferred order (`BUSY_SEAT_DEFERRAL_MS` is this) and a standing seat's queue, whose oldest entry is the same wait
 * seen from the inbox.
 *
 * WHY NOT THE HOUR IT WAS: #3406 sat green and approved for forty minutes behind `orchestrator`, and the hour said nothing for all of them. MEASURED
 * 2026-10-04 from `journalctl --user -u a11ign-work-tick -o short-iso` over 2026-10-02T16:12+01:00 to 2026-10-04T14:12+01:00 (the window `DEFERRED` has
 * existed in, #3029): every run of consecutive ticks deferring one causeKey with `"<seat>" is working` (a gap over 10 minutes ends a run), kept only if a
 * `WOKE <seat> <- <causeKey>` followed within 6 minutes. Of 212 such runs for `ceo`, `product-manager` and `orchestrator`: p50 1.9 min, p90 15.2, p99 46.2,
 * MAX 50.8; 22 ran over 15 minutes. SO THIS IS NOT A PERCENTILE THAT CLEARS THE HEALTHY WAITS: about one in ten waits that ENDED in a turn is raised
 * (roughly eleven a day), which `ceo` is asked about once per two hours as a judgment cause. The chairman's ruling is that a wait past a quarter of an hour
 * is worth a look, and the cost is stated here so the next reader does not mistake the bound for a measurement of health. A tick is 2 minutes: each is good to +-2.
 */
export const ORDER_STALL_MINUTES = 15;
/**
 * A PANE STOPPED AT AN INTERACTIVE PROMPT FOR THIS LONG IS A STALL, NOT AN IDLE SESSION (#3458): the same quarter hour as {@link ORDER_STALL_MINUTES},
 * which is the chairman's ruling about waiting on a seat (#3448) and NOT a percentile of how long a prompt takes to answer. Codex's "Working directory"
 * picker held two restored reviewers for two days (2026-10-02, agent-org #35 and #36) and no signal in the org could see it, because a pane that has not
 * started an agent reports no work and no failure.
 */
export const PANE_PROMPT_MINUTES = ORDER_STALL_MINUTES;

export const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
/** A span is quoted in minutes up to this many and in hours past it, `repeating-lines.ts`'s `spanOf` rule. */
export const HOURS_FROM_MINUTES = 120;
/** How many PRs or rows one prompt names before it says "and N more". */
export const MAX_NAMED = 5;
/**
 * How long a fleet may stay on mixed Windows builds before `ceo` is woken (the chairman's ruling on a11ign/a11ign#4405: "a mixed fleet that stays mixed for more than 4 hours wakes ceo").
 * THE LINE IS THE CONTRACT the control row files the incident with (`fleet-watch` files it on the first mismatch): an OPEN incident issue whose body carries this line on a line of its own
 * IS the stopped line, and a CLOSED one is the fleet reading one build. The constant lives in the filing row; this one copies it, and the test pins the copy.
 */
export const FLEET_BUILD_MIXED_HOURS = 4;
export const FLEET_BUILD_INCIDENT_LINE = "Incident: incident:fleet-build-mixed";
/** The line of a milestone's description that makes it THE primary one (#4231): data `ceo` sets on the milestone, never a number this file knows. A line of its own, so a sentence that mentions it is not it. */
export const PRIMARY_MILESTONE_LINE = /^[ \t]*Primary:[ \t]*yes[ \t]*$/im;
/** The session every signal is offered to. */
export const OFFERED_TO = "ceo";
/** #3942: the first reader of rows (`.claude/rules/org-routing-and-timers.md`), who is told of a row-state signal BEFORE `ceo` is, and in the same tick. */
const FIRST_READER = "product-manager";
export const SIGNALS = Object.freeze({
  NO_MERGE: "no-merge-while-work-exists",
  RED_PR: "red-pr-unattended",
  REFUSED_ROW: "ready-row-refused",
  PRIMARY: "primary-not-at-main",
  FLEET_IDLE: "fleet-idle-while-work-waits",
  COPIES: "copies-drifted",
  OVERDUE: "overdue",
  REVIEW_GATED_UNASKED: "review-gated-unasked",
  STALE_WAIT: "stale-wait",
  WAIT_WITHOUT_REASON: "wait-without-reason",
  ORDER_STALLED: "order-deferred-too-long",
  POOL_LOW: "api-pool-low",
  PANE_AT_PROMPT: "pane-stopped-at-a-prompt",
  TOOL_VERSION: "runner-behind-newest-release",
  NODE_CANNOT_STRIP: "node-cannot-strip",
  TEAM_ACCESS: "team-access-drifted",
  AUTO_OFF_REFUSING: "fleet-auto-off-refusing",
  STATE_LABEL: "row-without-exactly-one-state",
  IDLE_WITH_OPEN_ROWS: "idle-with-open-rows",
  SHELVED_CIRCLE: "row-shelved-against-the-pr-that-waits-on-it",
  RELEASE_FAILED: "release-run-failed",
  FLEET_BUILD_MIXED: "fleet-build-mixed-over-4h",
  RELEASE_BEHIND_MAIN: "release-behind-main",
  BOARD_TRUTH: "board-disagrees-with-reality",
  CLASS_REPEAT: "class-repeat",
  MILESTONE_CLOCK: "primary-milestone-idle",
  CLAIM_REFUSAL_STORM: "claim-refusal-storm",
  FLAG_WITHOUT_SWITCH: "flag-without-a-switch",
  TICK_RECORD_UNWRITTEN: "tick-record-unwritten",
  TICK_WALL_HIGH: "tick-wall-high",
  QUEUE_ENTRY_NO_RUN: "queue-entry-no-run",
  QUEUE_HEAD_AGE: "queue-head-age",
  REQUIRED_RED_ON_5XX: "required-red-on-5xx",
  MANUAL_RERUNS: "manual-reruns",
  SWEEP_OVERDUE: "repository-unread-past-sweep",
});

/** Signals whose first reader is not `ceo`: the order goes to that session as well as to `ceo`, who takes every signal. */
export const FIRST_READERS = (Object.freeze({ [SIGNALS.STATE_LABEL]: FIRST_READER, [SIGNALS.BOARD_TRUTH]: FIRST_READER, [SIGNALS.SHELVED_CIRCLE]: FIRST_READER, [SIGNALS.FLAG_WITHOUT_SWITCH]: FIRST_READER, [SIGNALS.QUEUE_ENTRY_NO_RUN]: FIRST_READER, [SIGNALS.QUEUE_HEAD_AGE]: FIRST_READER, [SIGNALS.REQUIRED_RED_ON_5XX]: FIRST_READER, [SIGNALS.MANUAL_RERUNS]: FIRST_READER }) as Readonly<Record<string, string>>);

export const isoOf = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
export const ageText = (ms: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - ms) / MS_PER_MINUTE));
  return minutes >= HOURS_FROM_MINUTES ? `${Math.round(minutes / MINUTES_PER_HOUR)} h` : `${minutes} min`;
};

export const unknown = (signal: string, why: string): Reading => ({ signal, status: "unknown", detail: why });
export const clear = (signal: string): Reading => ({ signal, status: "clear", detail: "" });
