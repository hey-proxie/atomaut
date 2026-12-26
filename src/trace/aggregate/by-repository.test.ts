// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, renderAggregate } from "../aggregate.ts";
import { ROW_REPO, WEEK_A, NOW, HELD_FROM, turn, pull, AGENT_ORG, inRepository, present } from "./aggregate-fixture.ts";

test("BY REPOSITORY: a row is in the repository of its LAST merged pull request, each repository has its own rows, and one with no merged row prints nothing", () => {
  const pulls = [
    pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" }), pull({ number: 1102, row: 102, openedIso: "2026-09-22T09:00:00Z", mergedIso: "2026-09-24T10:00:00Z" }),
    inRepository({ repo: AGENT_ORG, number: 31, row: 201, openedIso: "2026-09-22T09:00:00Z", mergedIso: "2026-09-25T10:00:00Z" }),
    pull({ number: 1103, row: 103, openedIso: "2026-09-22T09:00:00Z", mergedIso: "2026-09-22T12:00:00Z" }), inRepository({ repo: AGENT_ORG, number: 32, row: 103, openedIso: "2026-09-23T09:00:00Z", mergedIso: "2026-09-26T10:00:00Z" }),
  ];
  const events = [
    turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 10, 80, 0] }), turn({ when: "2026-09-22T11:00:00Z", session: "worker-102", row: 102, cost: 3, tokens: [10, 10, 180, 0] }),
    turn({ when: "2026-09-22T12:00:00Z", session: "worker-201", row: 201, cost: 7, tokens: [10, 10, 30, 0] }),
    turn({ when: "2026-09-22T13:00:00Z", session: "worker-103", row: 103, cost: 2, tokens: [10, 10, 30, 0] }),
  ];
  const [week] = aggregate({ events, pulls, rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks;
  assert.deepEqual(week.byRepo.map((cut) => [cut.repo, cut.rows]), [[ROW_REPO, 2], [AGENT_ORG, 2]], "rows 201 and 103 are agent-org's (103's last merge was there), 101 and 102 the primary's");
  const primary = present(week.byRepo.find((cut) => cut.repo === ROW_REPO));
  assert.deepEqual([primary.tokens.n, primary.tokens.p50, primary.tokens.p90], [2, 100, 200], "P50 and P90 are nearest-rank over the repository's own rows: 100 and 200 tokens");
  assert.deepEqual([primary.dollars.p50, primary.dollars.p90], [1, 3]);
  const [empty] = aggregate({ events, pulls: [pulls[0]], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks;
  assert.deepEqual(empty.byRepo.map((cut) => cut.repo), [ROW_REPO], "a repository with no merged row has no entry, and so no figure of 0");
});

test("FIRST-TURN SIZE: the first turn of each per-row transcript, never a standing seat's, a subagent's or a later turn", () => {
  const events = [
    turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 5, 900, 90], transcript: "w1" }),
    turn({ when: "2026-09-22T10:30:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 5, 5000, 0], transcript: "w1" }),
    turn({ when: "2026-09-22T09:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [1, 1, 99999, 0], transcript: "w1", sidechain: true }),
    turn({ row: null, when: "2026-09-22T11:00:00Z", session: "reviewer-1101", pr: 1101, cost: 1, tokens: [30, 5, 2970, 0], transcript: "r1" }),
    turn({ when: "2026-09-22T12:00:00Z", session: "ceo", row: 101, cost: 1, tokens: [10, 5, 7777, 0], transcript: "c1" }),
  ];
  const [week] = aggregate({ events, pulls: [pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks;
  const { firstTurn } = week.byRepo[0];
  assert.deepEqual([firstTurn.n, firstTurn.p50, firstTurn.p90], [2, 1000, 3000], "two first turns, 1000 and 3000: the worker's and the reviewer's");
  const none = aggregate({ events: [events[4]], pulls: [pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } }).weeks[0].byRepo[0].firstTurn;
  assert.deepEqual(none, { n: 0, p50: null, p90: null }, "a row with only a standing seat's turn has no first turn, which is not 0");
  const standingReport = aggregate({ events: [events[4]], pulls: [pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" } });
  assert.match(renderAggregate(standingReport), /FIRST-TURN SIZE: not held/);
});
