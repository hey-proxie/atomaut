import { present } from "../../lib/present.ts";
import type { TraceEvent } from "../store.ts";
import type { LabelRow, TurnSpec, WakeSpec } from "./triage-sample.types.ts";
import { loadLabels } from "./triage-sample-program/wake-labels.ts";

/**
 * The marker count alone would pass on an empty sheet, so the facts on the rows are pinned too. The CLI reads the last seven days from now when given no `--from` or `--to`, which holds none of the fixture's events once the clock has moved past them.
 */
export const FROM = Date.parse("2026-10-07T00:00:00Z");

export const TO = Date.parse("2026-10-08T00:00:00Z");

export const SPAN = TO - FROM;

export const MINUTE = 60_000;

/**
 * Plain code-unit order of two values as text, which the default sort uses.
 * @param a the first value
 * @param b the second value
 */
export const inOrder = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : (String(a) > String(b) ? 1 : 0));

export const made: string[] = [];

export const serial = { count: 0 };

/**
 * A manager wake at `at` ms from FROM. `cause` null is a wake whose ledger line named none.
 * @param options the wake's fields
 * @param options.session the manager the wake is for
 * @param options.cause the cause the ledger line names, or `null` for none
 * @param options.at the wake's time, in milliseconds from FROM
 */
export const wake = ({ session = "ceo", cause, at }: WakeSpec): TraceEvent => {
  serial.count += 1;
  const id = `wake:${session}:${FROM + at}:${serial.count}`;
  return { id, kind: "wake", source: "wake-ledger", at: FROM + at, session, row: 4000 + serial.count, pr: null, repo: null, cause, causeKey: cause === null ? null : `${session}/${cause}/row-${4000 + serial.count}`, wakeId: id, bytes: 1000, deliveryLagMs: 10 } as TraceEvent;
};

export const turn = ({ of, cost, sidechain = false, session = of.session, ordinal = 0 }: TurnSpec) => ({
  id: `turn:${of.id}:${ordinal}`, kind: "turn", source: "transcript", at: of.at + MINUTE, session, row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: of.id,
  model: "claude-fable-5-1", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, costUsd: cost, sidechain,
});

export const SESSIONS = ["ceo", "product-manager", "orchestrator"];

/**
 * `count` wakes of one cause, spread over the day and over the three managers.
 * @param cause the cause the wakes name, or `null` for wakes that name none
 * @param count how many wakes to make
 */
export const wakesOf = (cause: string|null, count: number) => Array.from({ length: count }, (_, i) => wake({ cause, session: SESSIONS[i % SESSIONS.length], at: Math.floor((i * SPAN) / (count + 1)) + MINUTE }));

/**
 * The fixture is 6 causes over the three managers in a window of one day: three common and three rare, 216 wakes. At size 20 a rare cause's share is far under one place, so only the one-place-each rule seats it;
 * at size 151 its share exceeds what it has, so it gives all of it. Places are shared one each first, then in proportion to each cause's wakes, with the largest remainders taking the last places.
 */
export const WAKES = [...wakesOf("answer-owed", 120), ...wakesOf("org-health", 60), ...wakesOf("pr-checks-failing", 30), ...wakesOf("trunk-red", 1), ...wakesOf("chairman-blocked", 2), ...wakesOf(null, 3)];

export const TURNS = WAKES.map((one, i) => turn({ of: one, cost: 0.01 * ((i % 7) + 1) }));

export const EVENTS = [...WAKES, ...TURNS] as TraceEvent[];

export const BASE = { events: EVENTS, from: FROM, to: TO, size: 20 };

export const { rows: SHEET, definitions: DEFINITIONS } = loadLabels();

export const UNREADABLE = [3, 44, 45, 57, 88, 98];

export const asPredictions = () => SHEET.map((row) => ({ position: row.position, label: row.label }));

/** The predictions with `position` answered `label`. */
export const answering = (position: number, label: string|undefined) => asPredictions().map((one) => (one.position === position ? { ...one, label } : one));

/** A readable `wake` row of a class that passes the bar when nothing is missed: `answer-owed` has 14 of them. */
export const A_WAKE = present(SHEET.find((row) => row.cause === "answer-owed" && row.label === "wake" && !row.excluded), "a readable wake row of answer-owed");

/**
 * A sheet of `wakeRows` rows, each a `wake` of the answer-owed class. The frozen sheet has 14 readable answer-owed wakes, too few to reach 20, so the week-2 cases build their own sheets.
 * @param wakeRows how many rows the sheet has
 */
export const sheetOf = (wakeRows: number) => Array.from({ length: wakeRows }, (_, i) => ({ position: i + 1, session: "ceo", cause: "answer-owed", causeKey: `ceo/answer-owed/row-${i}`, cost: "0.01", label: "wake", excluded: false }));

/** The predictions for `rows`, every one right, except that the positions in `wrong` are predicted `digest`. */
export const asAnswered = (rows: Pick<LabelRow, "position" | "label">[], wrong: number[] = []) => rows.map((row) => ({ position: row.position, label: wrong.includes(row.position) ? "digest" : row.label }));
