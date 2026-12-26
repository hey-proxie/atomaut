import assert from "node:assert/strict";
import { test } from "node:test";
import { blockingImpactTick, deadlocksAmong, holdingsOf, type Shelved } from "../blocking-impact.ts";
import { B4_PR, B4_ROW, behind, inScratch, KEYED, keyedResolver, MINUTE, STEP, T0 } from "./blocking-impact-fixture.ts";

const edges = (blockedBy: number[]) => ({ blockedBy: { nodes: blockedBy.map((number) => ({ number, state: "OPEN" })) } });

test("a keyed tracker's shelving naming a bare number is attributed to that tracker's claimed row, and unattributed is 0", () => {
  const resolveOpen = keyedResolver({ rows: [], trackers: { [KEYED]: [{ number: 469, session: "worker-agent-org-469" }, { number: 521, session: "worker-agent-org-521" }] } });
  const blocked: Shelved[] = [475, 530, 689].map((number) => ({ number, reason: B4_ROW(469), repo: KEYED }));
  const { holdings, unattributed } = holdingsOf([...blocked, { number: 522, reason: B4_ROW(521), repo: KEYED }], resolveOpen);
  assert.equal(unattributed, 0);
  assert.deepEqual(holdings.get("worker-agent-org-469"), { rows: [475, 530, 689], heldRows: [469], heldIn: KEYED });
  assert.deepEqual(holdings.get("worker-agent-org-521"), { rows: [522], heldRows: [521], heldIn: KEYED });
  assert.equal(holdingsOf(blocked, keyedResolver({ rows: [] })).unattributed, 3, "positive control: without the keyed rows the three are counted unattributed");
});

test("the same bare number with no repo resolves to the home tracker's row, and a keyed one to its own tracker's, never the other's", () => {
  const resolveOpen = keyedResolver({ rows: [{ number: 469, session: "worker-home" }], trackers: { [KEYED]: [{ number: 469, session: "worker-agent-org-469" }] } });
  const { holdings, unattributed } = holdingsOf([{ number: 1001, reason: B4_ROW(469) }, { number: 475, reason: B4_ROW(469), repo: KEYED }], resolveOpen);
  assert.equal(unattributed, 0);
  assert.deepEqual(holdings.get("worker-home"), { rows: [1001], heldRows: [469] }, "the home shelving is what it was: no `heldIn`");
  assert.deepEqual(holdings.get("worker-agent-org-469"), { rows: [475], heldRows: [469], heldIn: KEYED });
  const homeOnly = keyedResolver({ rows: [{ number: 469, session: "worker-home" }] });
  assert.deepEqual(holdingsOf([{ number: 1001, reason: B4_ROW(469) }], homeOnly).holdings.get("worker-home"), { rows: [1001], heldRows: [469] }, "no `trackers` given: exactly the old resolver");
  assert.equal(holdingsOf([{ number: 475, reason: B4_ROW(469), repo: KEYED }], homeOnly).unattributed, 1, "a keyed number is not looked for among the home rows");
});

test("a keyed shelving naming a number no open row of that tracker holds is still unattributed", () => {
  const resolveOpen = keyedResolver({ rows: [{ number: 999, session: "worker-home" }], prs: [{ number: 999, session: "worker-home-pr" }],
    trackers: { [KEYED]: [{ number: 469, session: "worker-agent-org-469" }, { number: 998 }] } });
  const { holdings, unattributed } = holdingsOf([
    { number: 475, reason: B4_ROW(999), repo: KEYED },
    { number: 476, reason: B4_ROW(998), repo: KEYED },
    { number: 477, reason: B4_ROW(469), repo: "a11ign/other" },
  ], resolveOpen);
  assert.equal(unattributed, 3);
  assert.deepEqual(holdings.keys().toArray(), []);
});

test("a keyed tracker's pull-request text stays the home repository's pull request, and `#N in <repo>` is that repository's", () => {
  const resolveOpen = keyedResolver({ rows: [], prs: [{ number: 12, session: "worker-home" }, { number: 12, repo: KEYED, session: "worker-agent-org-12", closes: [700] }],
    trackers: { [KEYED]: [{ number: 12, session: "worker-agent-org-row-12" }] } });
  const { holdings } = holdingsOf([
    { number: 475, reason: B4_PR(12), repo: KEYED },
    { number: 476, reason: `overlaps #12 in ${KEYED}, which already touches: src/work-gate.ts. B4: no two open pull requests touch the same file`, repo: KEYED },
  ], resolveOpen);
  assert.deepEqual(holdings.get("worker-home"), { rows: [475], heldRows: [] }, "a keyed repository's own pull requests are named with their repository, so a bare one is the home's (`prName`)");
  assert.deepEqual(holdings.get("worker-agent-org-12"), { rows: [476], heldRows: [700] });
});

test("a keyed tracker's deadlock is read over that tracker's own edges, and a home row of the same number is not its edge", () => {
  const open = {
    prs: [{ number: 32, repo: KEYED, session: "worker-agent-org-32", closes: [20] }],
    trackers: { [KEYED]: [{ number: 20, ...edges([10]) }, { number: 10 }] },
  };
  const shelved: Shelved[] = [{ number: 10, reason: `overlaps #32 in ${KEYED}, which already touches: src/work-gate.ts. B4`, repo: KEYED }];
  assert.deepEqual(deadlocksAmong(shelved, keyedResolver(open)), [{ shelved: 10, pr: "agent-org#32", path: [20, 10], repo: KEYED }]);
  const homeEdge = keyedResolver({ ...open, trackers: { [KEYED]: [{ number: 20 }, { number: 10 }] }, rows: [{ number: 20, ...edges([10]) }] });
  assert.deepEqual(deadlocksAmong(shelved, homeEdge), [], "negative control: the edge is the home tracker's row 20, not the keyed one's");
  const named = holdingsOf(shelved, keyedResolver(open), new Set([`${KEYED}#10`]));
  assert.equal(named.unattributed, 0);
});

test("a keyed tracker's incident writes its row comment in that tracker, and none when a holder's held rows are in two", () => {
  const keyedBlocked = (count: number): Shelved[] => Array.from({ length: count }, (_, i) => ({ number: 1001 + i, reason: B4_ROW(469), repo: KEYED }));
  const resolveOpen = keyedResolver({ rows: [{ number: 100, session: "worker-agent-org-469" }], trackers: { [KEYED]: [{ number: 469, session: "worker-agent-org-469" }] } });
  inScratch((directory) => {
    const comments: [number, string | undefined][] = [];
    const run = (minute: number, blocked: Shelved[]) => blockingImpactTick({ blocked, resolve: resolveOpen, stateDir: directory, now: T0 + minute * MINUTE,
      comment: (row, _body, repository) => { comments.push([row, repository]); }, log: () => {} });
    for (let minute = 0; minute < 30; minute += STEP) run(minute, keyedBlocked(5));
    const orders = run(30, keyedBlocked(5));
    assert.equal(orders.length, 1);
    assert.equal(orders[0].session, "worker-agent-org-469");
    assert.deepEqual(comments, [[469, KEYED]], "agent-org#469 is written, and a11ign#469 is not");
  });
  inScratch((directory) => {
    const comments: unknown[] = [];
    const mixed = [...keyedBlocked(3), ...behind(100, 2).map((row) => ({ ...row, reason: B4_ROW(100) }))];
    const run = (minute: number) => blockingImpactTick({ blocked: mixed, resolve: resolveOpen, stateDir: directory, now: T0 + minute * MINUTE, comment: (...arguments_) => { comments.push(arguments_); }, log: () => {} });
    for (let minute = 0; minute < 30; minute += STEP) run(minute);
    assert.equal(run(30).length, 1, "positive control: the wake still goes");
    assert.deepEqual(comments, [], "a row number that could be either tracker's is not written");
  });
});
