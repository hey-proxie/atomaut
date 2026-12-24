// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake, the writer queue is the real pure one in memory, the tracker is a stub and the state directory is temporary
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Ticket } from "../../ticket-source/source.ts";
import { board, REPO, JOB_URL, DEPENDENCY_EPIC } from "./board-fixture.ts";

test("A11-267: a request carries the team of the epic, on the writer run and in its text, so the writer is never left to infer one", async () => {
  const rig = board({ epic: { key: DEPENDENCY_EPIC, title: "Dependencies", team: "OPS" } as Ticket });
  await rig.majorAndGroup();
  assert.equal(rig.writers().length, 2, "a major and a red group");
  for (const run of rig.writers()) {
    assert.equal(run.team, "OPS");
    assert.ok(run.request.includes("- **Team:** `OPS`. The board set it on this request: file the ticket in it."), "the request's own text names the team");
  }
});

test("A11-267: the team is read from the epic each sweep, so a team the epic moves to is the next request's", async () => {
  const rig = board();
  rig.major({ number: 9 });
  await rig.sweep();
  assert.equal(rig.writers()[0]!.team, "A11");
  rig.setEpic({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "OPS" } as Ticket);
  rig.major({ number: 10, title: "deps: bump @z/w from 1.0.0 to 2.0.0", body: "", headRefName: "dependabot/npm_and_yarn/z/w-2.0.0" });
  await rig.sweep();
  assert.equal(rig.writers()[1]!.team, "OPS");
});

async function assertEpicAsksNothing(epic: Ticket | null | "throws", why: RegExp): Promise<void> {
  const rig = board({ epic });
  await rig.majorAndGroup();
  assert.equal(rig.writers().length, 0, `nothing is asked for: ${String(why)}`);
  assert.deepEqual(rig.state().tickets, {}, "and nothing is recorded as requested, so the next sweep asks");
  assert.deepEqual(rig.host.checksAndClaims.reruns, [[JOB_URL]], "the rest of the sweep goes on: the red group is rerun once");
  assert.equal(rig.logs.filter((line) => /the team of A11-251 is not known/.test(line) && why.test(line)).length, 1, "said once");
}

test("A11-267: an epic the tracker cannot read, does not have, or that names no team asks for nothing, says why once, and the next sweep asks", async () => {
  for (const [epic, why] of [["throws", /the tracker is down/], [null, /the tracker has no such ticket/], [{ key: DEPENDENCY_EPIC, title: "x", team: "" } as Ticket, /it names no team/]] as const) await assertEpicAsksNothing(epic, why);
});

test("A11-267: once the epic can be read again, the sweep asks for what it had left, in the epic's team", async () => {
  const rig = board({ epic: "throws" });
  rig.major({ number: 9 });
  await rig.sweep();
  assert.equal(rig.writers().length, 0);
  rig.setEpic({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "A11" } as Ticket);
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  assert.equal(rig.writers()[0]!.team, "A11");
});

test("A11-267: a repository the code host cannot list is still said while the epic cannot be read, so an outage of the tracker hides nothing else", async () => {
  const rig = board({ epic: "throws", repositories: () => ["o/never-given", REPO] });
  rig.major({ number: 9 });
  await rig.sweep();
  assert.ok(rig.logs.some((line) => /o\/never-given's pull requests could not be listed/.test(line)));
  assert.equal(rig.writers().length, 0);
});
