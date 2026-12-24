import assert from "node:assert/strict";
import { aggregate, type Move } from "../aggregate.ts";
import { PRICES, type TraceEvent } from "../store.ts";
import type { PullRequest, RowReading } from "../../readings/wakes-per-row.ts";

/**
 * Every source is a fixture: nothing here reads the real store, the home directory or GitHub. The two weeks are there so that "never pooled" can fail: an open row would move a figure if an average let it in.
 */
export const ROW_REPO = "a11ign/a11ign";
export const at = (iso: string) => Date.parse(iso);
export const WEEK_A = at("2026-09-21T00:00:00Z");
export const WEEK_B = at("2026-09-28T00:00:00Z");
export const NOW = at("2026-10-06T00:00:00Z");
/** The store's first transcripts start at the start of week A, so both weeks are complete. */
export const HELD_FROM = at("2026-09-21T00:00:00Z");
/**
 * The value a lookup found: a lookup that found nothing fails the test here, as reading a field of nothing would.
 * @param value the result of the lookup
 */
export const present = <T>(value: T | null | undefined): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("the lookup found nothing");
  return value;
};
export const assertNear = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

const SONNET = "claude-sonnet-5-5";
let serial = 0;
/** A 1-hour cache write costs twice the input rate, as store.ts prices it. */
const WRITE_1H_FACTOR = 2;
export type TurnFields = Omit<Partial<TraceEvent>, "row" | "tokens" | "model" | "costUsd"> & { when: string; session: string; cost: number | null; row?: number | null; tokens?: number[]; model?: string; };
/**
 * A turn event in the store's shape. `tokens` is [input, output, cacheRead, cacheWrite1h]; `cost` null is an unpriced turn.
 * A report prices a turn from `PRICES` and ignores the cost on its line, so a fixture that wants a turn to cost `cost` dollars gives it a model of its own with a flat rate
 * per token, and the line carries the SAME figure (the stored cost agrees with `PRICES`, as one stored at the current price does).
 * @param fields the turn's fields, as the store shapes them
 * @param fields.when the time the turn ended, as an ISO string
 * @param fields.session the session that took the turn
 * @param fields.row the row the turn worked on, or null
 * @param fields.cost the dollars the turn cost, or null when it is unpriced
 * @param fields.tokens the token counts, in the order given above
 * @param fields.model the model the turn ran on
 * @param fields.rest the other fields of the turn, copied as they are
 */
export const turn = ({ when, session, row = null, cost, tokens = [1, 1, 1, 0], model, ...rest }: TurnFields): TraceEvent => {
  const weight = tokens[0] + tokens[1] + tokens[2] + tokens[3] * WRITE_1H_FACTOR;
  const own = `fixture-${(serial += 1)}:`;
  if (cost !== null && model === undefined) PRICES.push({ prefix: own, input: cost * 1e6 / weight, output: cost * 1e6 / weight, cacheRead: cost * 1e6 / weight, verified: false });
  return {
    id: `turn:${serial}`, kind: "turn", source: "transcript", at: at(when), session, row, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, model: model ?? (cost === null ? "<synthetic>" : own),
    tokens: { input: tokens[0], output: tokens[1], cacheRead: tokens[2], cacheWrite5m: 0, cacheWrite1h: tokens[3] }, costUsd: cost, wallClockMs: 1000, sidechain: false, ...rest,
  };
};
export const wake = ({ id, when, session, causeKey, extra = {} }: { id: string; when: string; session: string; causeKey: string; extra?: Partial<TraceEvent>; }): TraceEvent => ({
  id, kind: "wake", source: "wake-ledger", at: at(when), session, row: null, pr: null, repo: null, cause: "x", causeKey, wakeId: id, ...extra,
});
export const github = (kind: TraceEvent["kind"], when: string, extra: Partial<TraceEvent>): TraceEvent => ({
  id: `gh:${(serial += 1)}`, kind, source: "github", at: at(when), session: "github", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, ...extra,
});
export const pull = ({ number, row, openedIso, mergedIso }: { number: number; row: number; openedIso: string; mergedIso: string; }): PullRequest => ({ repo: ROW_REPO, number, createdAt: openedIso, mergedAt: mergedIso, body: `Closes #${row}` });

export const PULLS = [
  pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" }), pull({ number: 1102, row: 102, openedIso: "2026-09-22T09:00:00Z", mergedIso: "2026-09-24T10:00:00Z" }),
  pull({ number: 1201, row: 201, openedIso: "2026-09-29T08:00:00Z", mergedIso: "2026-09-29T14:00:00Z" }), pull({ number: 1202, row: 202, openedIso: "2026-09-30T08:00:00Z", mergedIso: "2026-10-01T15:00:00Z" }),
];

const WEEK_A_TURNS = [
  turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 100, 700, 100] }),
  turn({ when: "2026-09-22T11:00:00Z", session: "worker-101", row: 101, cost: 2, tokens: [10, 50, 800, 0] }),
  turn({ when: "2026-09-23T10:00:00Z", session: "worker-102", row: 102, cost: 5, tokens: [20, 10, 400, 0] }),
  turn({ when: "2026-09-23T11:00:00Z", session: "worker-102", row: 102, cost: null, tokens: [5, 5, 100, 0], model: "<synthetic>" }),
  turn({ when: "2026-09-22T12:00:00Z", session: "ceo", cost: 4, tokens: [10, 10, 900, 0] }),
  turn({ when: "2026-09-22T13:00:00Z", session: "product-manager", cost: 2, tokens: [10, 10, 400, 0] }),
  turn({ when: "2026-09-22T14:00:00Z", session: "unnamed:abc.jsonl", cost: 1, tokens: [10, 10, 100, 0] }),
  turn({ when: "2026-09-22T15:00:00Z", session: "product-manager", cost: 0.5, tokens: [10, 10, 300, 0], touchedRows: [101] }),
];

/** The Sonnet turn is priced at the real Sonnet rates, its re-read part included, as costOf prices it. */
export const WEEK_B_TURNS = [
  turn({ when: "2026-09-29T09:00:00Z", session: "worker-201", row: 201, cost: 9.6, tokens: [10, 10, 10, 0] }),
  turn({ when: "2026-09-29T09:50:00Z", session: "reviewer-1201", pr: 1201, cost: 0.1 }),
  turn({ when: "2026-09-29T11:00:00Z", session: "reviewer-1201", pr: 1201, cost: 0.3 }),
  turn({ when: "2026-10-01T09:00:00Z", session: "worker-202", row: 202, cost: 19.6, tokens: [10, 10, 10, 0] }),
  turn({ when: "2026-10-01T12:00:00Z", session: "worker-202", row: 202, cost: 0.4 }),
  turn({ when: "2026-09-30T10:00:00Z", session: "worker-301", row: 301, cost: 100, tokens: [10, 10, 10, 0] }),
  turn({ when: "2026-09-29T08:05:00Z", session: "product-manager", cost: 0.2, wakeId: "wake:pm:1" }),
  turn({ when: "2026-09-29T09:05:00Z", session: "product-manager", cost: 0.5, wakeId: "wake:pm:2" }),
  turn({ when: "2026-09-29T10:05:00Z", session: "product-manager", cost: 0.017, model: SONNET, tokens: [1000, 500, 100000, 0], wakeId: "wake:pm:3" }),
  turn({ when: "2026-09-30T12:05:00Z", session: "ceo", cost: 0.007, model: SONNET, tokens: [500, 100, 50000, 0] }),
];

export const EVENTS: TraceEvent[] = [
  ...WEEK_A_TURNS, ...WEEK_B_TURNS,
  github("claimed", "2026-09-22T08:00:00Z", { row: 101, claimant: "worker-101" }), github("claimed", "2026-09-20T09:00:00Z", { row: 102, claimant: "worker-102" }),
  github("claimed", "2026-09-29T08:00:00Z", { row: 201, claimant: "worker-201" }), github("claimed", "2026-09-30T09:00:00Z", { row: 202, claimant: "worker-202" }),
  wake({ id: "wake:w101:1", when: "2026-09-22T09:59:00Z", session: "worker-101", causeKey: "worker-101/ready-row-unclaimed/row-101", extra: { row: 101 } }),
  wake({ id: "wake:w101:2", when: "2026-09-22T11:59:00Z", session: "worker-101", causeKey: "worker-101/blocker-cleared/row-101", extra: { row: 101 } }),
  wake({ id: "wake:ceo:1", when: "2026-09-22T12:00:00Z", session: "ceo", causeKey: "ceo/row-call-count-signal/101", extra: { row: 101 } }),
  wake({ id: "wake:w102:1", when: "2026-09-22T09:59:00Z", session: "worker-102", causeKey: "worker-102/ready-row-unclaimed/row-102", extra: { row: 102 } }),
  wake({ id: "wake:w102:2", when: "2026-09-23T09:59:00Z", session: "worker-102", causeKey: "worker-102/blocker-cleared/row-102", extra: { row: 102 } }),
  wake({ id: "wake:w201:1", when: "2026-09-29T07:59:00Z", session: "worker-201", causeKey: "worker-201/ready-row-unclaimed/row-201", extra: { row: 201 } }),
  wake({ id: "wake:w202:1", when: "2026-09-30T08:59:00Z", session: "worker-202", causeKey: "worker-202/ready-row-unclaimed/row-202", extra: { row: 202 } }),
  wake({ id: "wake:w202:2", when: "2026-10-01T08:59:00Z", session: "worker-202", causeKey: "worker-202/blocker-cleared/row-202", extra: { row: 202 } }),
  wake({ id: "wake:pm:1", when: "2026-09-29T08:00:00Z", session: "product-manager", causeKey: "product-manager/row-off-board/x" }),
  wake({ id: "wake:pm:2", when: "2026-09-29T09:00:00Z", session: "product-manager", causeKey: "product-manager/row-off-board/x" }),
  wake({ id: "wake:pm:3", when: "2026-09-29T10:00:00Z", session: "product-manager", causeKey: "product-manager/claim-report/y" }),
  { id: "compaction:ceo:1", kind: "compaction", source: "transcript", at: at("2026-09-30T12:00:00Z"), session: "ceo", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null },
  github("reviewed", "2026-09-29T10:00:00Z", { pr: 1201, state: "CHANGES_REQUESTED", actor: "reviewer-1201" }), github("reviewed", "2026-09-29T12:00:00Z", { pr: 1201, state: "APPROVED", actor: "reviewer-1201" }),
  github("added_to_merge_queue", "2026-10-01T10:00:00Z", { pr: 1202 }), github("removed_from_merge_queue", "2026-10-01T11:00:00Z", { pr: 1202, outcome: "unmerged" }),
  github("added_to_merge_queue", "2026-10-01T13:00:00Z", { pr: 1202 }),
  github("ci_run", "2026-10-01T09:30:00Z", { pr: 1202, name: "gate", startedAt: at("2026-10-01T09:30:00Z"), completedAt: at("2026-10-01T09:40:00Z") }),
  github("ci_run", "2026-10-01T12:30:00Z", { pr: 1202, name: "gate", startedAt: at("2026-10-01T12:30:00Z"), completedAt: at("2026-10-01T12:45:00Z") }),
];

export const reading = (fields: { row: number; measured: boolean; wakes?: number; unmeasured?: string; }): RowReading => ({ repo: ROW_REPO, workerWakes: 0, reviewerWakes: 0, afterOpened: 0, afterMerged: 0, stale: 0, bytes: 0, causes: {}, mergedAt: 0, ...fields, wakes: fields.wakes ?? 0 });
/** wakes-per-row's reading of each week, as `measure` returns its rows. */
export const READINGS = new Map<number, RowReading[]>([
  [WEEK_A, [reading({ row: 101, measured: true, wakes: 2 }), reading({ row: 102, measured: true, wakes: 3 })]],
  [WEEK_B, [reading({ row: 201, measured: false, unmeasured: "worker-201: a transcript is unreadable" }), reading({ row: 202, measured: true, wakes: 1 })]],
]);

export const report = (overrides: Partial<Parameters<typeof aggregate>[0]> = {}) => aggregate({
  events: EVENTS, pulls: PULLS, rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "test fixture" }, readings: READINGS, unreadable: ["/x/broken.jsonl"], openRows: [301], ...overrides,
});
export const weekOf = (result: { held?: { from: number|null; basis: string; }; since?: number; now?: number; moves?: Move[]; open?: { row: number; status: "open"|"outside"; turns: number; tokens: number; dollars: number|null; floor: boolean; }[]; outside?: { row: number; status: "open"|"outside"; turns: number; tokens: number; dollars: number|null; floor: boolean; }[]; openKnown?: boolean; weeks: any; }, start: number) => result.weeks.find((week: { start: any; }) => week.start === start);

export const AGENT_ORG = "a11ign/agent-org";
export const inRepo = ({ repo, number, row, openedIso, mergedIso }: { repo: string; number: number; row: number; openedIso: string; mergedIso: string; }): PullRequest => ({ repo, number, createdAt: openedIso, mergedAt: mergedIso, body: `Closes ${ROW_REPO}#${row}` });
