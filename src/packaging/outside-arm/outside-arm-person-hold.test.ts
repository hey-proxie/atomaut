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
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { holderOrdersOf } from "../../pulls/pr-hold-state.ts";
import { AT_2328, HEAD, PERSON_READIED } from "../../holds/person-hold.fixtures.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows.ts";

const REPO = "a11ign/a11ign";
const directory = mkdtempSync(join(tmpdir(), "person-hold-"));
after(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => forgetActivation());
const switches = join(directory, "decisions.json");
writeFileSync(switches, '{ "outside.arm": true }');

function world(holdEvents: readonly HoldEvent[], { isDraft = true, unread = false } = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  host.rowsWorld.pulls.set(2603, { number: 2603, body: "Closes: none — a test", headRefName: "agent/x", headRefOid: HEAD, labels: [], isDraft, armed: false, merged: false, mergedAt: null, createdAt: "2026-12-22T23:00:00Z",
    comments: [], baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", holdEvents: [...holdEvents], ejectionUnread: unread });
  const writes = () => host.rowsWorld.calls.filter((call) => /^(arm |armPullAuto|readyPullRequest|markPullReady)/.test(call));
  return { host, writes };
}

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

test("HEY-305: no session is asked about the board's own hold", () => {
  const prs = [{ number: 2603, labels: [{ name: "hold:board" }], reviewDecision: null }];
  const asked = holderOrdersOf({ prs, agents: [], declarations: new Map(), memory: {}, now: Date.parse("2026-12-23T00:00:00Z") });
  assert.deepEqual(asked, { orders: [], memory: {} });
});
