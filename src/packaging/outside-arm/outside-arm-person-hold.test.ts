// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's world; nothing is spawned and nothing reaches GitHub
/**
 * HEY-305: 23:27:56 to 23:28:49 ON hey-proxie/atomaut#2603, REPLAYED THROUGH THE WORK GATE AND `arm-pr`.
 *
 * A person drafted and dequeued an approved pull request, and the gate marked it ready and queued it again. Each case here has its control: the same pull request with no hold is readied or armed, so a refusal cannot pass by never being reached.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runArmPr } from "../../pulls/arm-pr-program.ts";
import { outsideArmPass, type OutsideArmPr } from "../../pulls/auto-arm-sweep-program.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { performActions } from "../../work-gate/orders.ts";
import { settledVerdictOrder } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { holderOrdersOf } from "../../pulls/pr-hold-state.ts";
import { AT_2328, HEAD, PERSON_READIED } from "../../holds/person-hold.fixtures.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows.ts";
import type { VerdictCase } from "./outside-arm-person-hold.types.ts";

const REPO = "a11ign/a11ign";
const directory = mkdtempSync(join(tmpdir(), "person-hold-"));
after(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => forgetActivation());
const switches = join(directory, "decisions.json");
writeFileSync(switches, '{ "outside.arm": true }');

const APPROVED_DRAFT: OutsideArmPr = { number: 2603, state: "OPEN", isDraft: true, baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", labels: [] };

function pass(held: ReturnType<typeof world>) {
  const said: string[] = [];
  const result = outsideArmPass({ repo: REPO, switchesPath: switches, prs: [APPROVED_DRAFT], log: (line) => { said.push(line); }, arm: (number) => { held.host.rowsWorld.calls.push(`arm ${number}`); markArmed(held, number); return 0; } });
  return { result, said };
}

function world(holdEvents: readonly HoldEvent[], { isDraft = true, unread = false } = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  host.rowsWorld.pulls.set(2603, { number: 2603, body: "Closes: none — a test", headRefName: "agent/x", headRefOid: HEAD, labels: [], isDraft, armed: false, merged: false, mergedAt: null, createdAt: "2026-12-22T23:00:00Z",
    comments: [], baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", holdEvents: [...holdEvents], ejectionUnread: unread });
  const writes = () => host.rowsWorld.calls.filter((call) => /^(arm |armPullAuto|readyPullRequest|markPullReady)/.test(call));
  return { host, writes };
}

function markArmed({ host }: ReturnType<typeof world>, number: number): void {
  Object.assign(host.rowsWorld.pulls.get(number)!, { armed: true });
}

test("HEY-305: the gate's outside pass makes no ready and no arm call on a pull request a person holds, and says who", () => {
  const held = world(AT_2328);
  const { result, said } = pass(held);
  assert.deepEqual(held.writes(), []);
  assert.deepEqual(result.readied, []);
  assert.match(result.left[0]?.why ?? "", /held by DanBeckDev \(taken out of the merge queue at 2026-12-22T23:28:08Z\)/);
  assert.match(said.join("\n"), /#2603 NOT READIED/);
  const lifted = world([...AT_2328, PERSON_READIED]);
  pass(lifted);
  assert.deepEqual(lifted.writes(), ["readyPullRequest #2603", "arm 2603"], "CONTROL: a person marked it ready, so it is readied and armed");
});

test("HEY-305: a hold that cannot be read is a refusal to ready", () => {
  const unread = world(AT_2328, { unread: true });
  assert.deepEqual(pass(unread).result.failed, [2603]);
  assert.deepEqual(unread.writes(), []);
});

test("HEY-305: `arm-pr` does not arm a ready pull request a person took out of the queue", () => {
  const drive = (events: readonly HoldEvent[]) => {
    const queued = world(events, { isDraft: false });
    const { rowsWorld } = queued.host;
    rowsWorld.repo = REPO;
    rowsWorld.rows.set(1, fakeRow(rowsWorld, 1));
    fakePull(rowsWorld, 2603, { body: "Closes #1", author: "worker-1", headRefOid: HEAD, holdEvents: [...events] });
    const said: string[] = [];
    runArmPr({ argv: ["--pr=2603", `--repo=${REPO}`], env: {}, sleep: () => "ok" as const, log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); }, lanes: { lanes: [] } });
    return { writes: queued.writes(), said: said.join("\n") };
  };
  const held = drive(AT_2328);
  assert.deepEqual(held.writes, []);
  assert.match(held.said, /NOT arming #2603 -- #2603 is held by DanBeckDev/);
  const lifted = drive([...AT_2328, PERSON_READIED]);
  assert.deepEqual(lifted.writes, [`armPullAuto ${REPO}#2603`], `CONTROL: the lifted one is armed: ${lifted.said}`);
});

const readyOrder = { session: "product-manager", cause: "draft-convinced-not-ready", causeKey: "k", prompt: "p", action: { kind: "ready", pr: 2603 } };

test("HEY-305: the gate's ready action neither readies a held draft nor asks a session to", () => {
  const held = world(AT_2328);
  const lines: string[] = [];
  const { delivered, performed } = performActions([readyOrder], undefined, (line) => { lines.push(line); });
  assert.deepEqual([delivered, performed, held.writes()], [[], 0, []]);
  assert.match(lines.join(""), /HELD pr-2603 .*held by DanBeckDev/);
  const free = world([]);
  performActions([readyOrder], undefined, () => {});
  assert.deepEqual(free.writes(), ["markPullReady #2603"], "CONTROL: with no hold it is marked ready");
});

test("HEY-305: a convinced draft with a `hold:` label gets no ready-flip and no order, whoever's verify stamp it lacks", () => {
  const found = { verdict: "convinced", by: "reviewer", byIsAuthor: false };
  const heads = { head8: HEAD.slice(0, 8), key: HEAD } as Parameters<typeof settledVerdictOrder>[2];
  for (const verifyStamp of [undefined, { state: "red", reasons: ["stale"] }]) assertHeldByLabel({ found, heads, verifyStamp });
});

function assertHeldByLabel({ found, heads, verifyStamp }: VerdictCase): void {
  const held = world([]);
  const order = settledVerdictOrder({ number: 2603, isDraft: true, labels: [{ name: "hold:board" }], verifyStamp }, found, heads, null);
  const lines: string[] = [];
  assert.deepEqual(performActions([order], undefined, (line) => { lines.push(line); }).delivered, []);
  assert.deepEqual(held.writes(), []);
  assert.match(lines.join(""), /it carries hold:board/);
}

test("HEY-305: no session is asked about the board's own hold", () => {
  const prs = [{ number: 2603, labels: [{ name: "hold:board" }], reviewDecision: null }];
  const asked = holderOrdersOf({ prs, agents: [], declarations: new Map(), memory: {}, now: Date.parse("2026-12-23T00:00:00Z") });
  assert.deepEqual(asked, { orders: [], memory: {} });
});
