/**
 * HEY-627: a run whose record a crash emptied is still the board's way to answer its open pull request, so the dismissal that asks for it (the MCP tool's) reads the code host too. Every test runs the
 * real pool over the contract's in-memory tracker and code host; the card's Dismiss, which does not ask, is unchanged.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import { KEY, stoppedBoard } from "../../plan-stops/stopped-board.test.support.ts";
import { closed, logged, parkedNeedsHuman, run, seedPullAt, world } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import type { Asked, Host } from "./dismiss-open-pull.types.ts";

const REFUSE = { refuseOpenPull: true } as const;
const UNREAD = "NBF-1's pull requests could not be read from the code host, so it was not dismissed: try again, or use the card's Dismiss";

/** How many times `made`'s code host was asked who names a ticket. */
const asks = (made: Awaited<ReturnType<typeof emptiedRecord>>): number => made.codeHost.calls.filter((call) => call.startsWith("pullsNaming")).length;

/** NBF-1 parked on a question with nothing on record, its ticket moved by the board, over a code host that `host` shapes; `person` is a pull request of a reviewed repository, open unless `asked` says otherwise. */
async function emptiedRecord(asked: Asked = {}) {
  await loadReviewerGate();
  const made = world();
  const repositories = reviewedRepositoriesOf(made.settings.clones, await warmOrigins(made.settings.clones, programStandIns().originRun));
  for (const repository of repositories) made.codeHost.seedRepository(repository);
  const person = `https://github.com/${repositories[0]}/pull/2311`;
  seedPullAt(made.codeHost, person, { body: asked.body ?? "Closes NBF-1", state: asked.state ?? "open" });
  parkedNeedsHuman(made, { held: false, linked: false, body: "none" });
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), movedFrom: { from: "Todo", to: "In Progress" } }] });
  return { ...made, person, repository: repositories[0] };
}


/** The run of `made` is as it was: on the board, its workspace open and its ticket not moved. */
function assertKept(made: Awaited<ReturnType<typeof emptiedRecord>>): void {
  assert.deepEqual([run(made).phase, run(made).workspace, run(made).movedFrom, closed(made), made.tracker.ticketOf("NBF-1")?.status], ["finished", "w1", { from: "Todo", to: "In Progress" }, [], "In Progress"]);
}

testEach("HEY-627: the dismissal that asks is refused for an open pull request only the code host knows of, and changes nothing", [
  { name: "a Closes line", body: "Closes NBF-1" },
  { name: "a Refs line", body: "Refs NBF-1\n\nPartial: step 1 of 2: the rest" },
], async ({ body }) => {
  const made = await emptiedRecord({ body });
  await assert.rejects(made.pool.dismiss("NBF-1", REFUSE), { message: `NBF-1 has an open pull request (${made.repository} #2311), and dismissing the run would leave it with nothing to answer it: close or merge it first` });
  assertKept(made);
});

testEach("HEY-627: the dismissal that asks goes through when the host lists no open pull request of the ticket", [
  { name: "a merged one", state: "merged" as const, body: "Closes NBF-1" },
  { name: "a closed one", state: "closed" as const, body: "Closes NBF-1" },
  { name: "one that only mentions the key", state: "open" as const, body: "Holds step 2 until NBF-1 merges" },
], async ({ state, body }) => {
  const made = await emptiedRecord({ state, body });
  await made.pool.dismiss("NBF-1", REFUSE);
  assert.deepEqual([made.store.get().entries, asks(made)], [[], 1]);
});

testEach("HEY-627: the dismissal that asks is refused when the host could not be asked", [
  { name: "it answers null", pullsNaming: async () => null },
  { name: "the read throws", pullsNaming: async () => { throw new Error("rate limited"); } },
], async ({ pullsNaming }: Host) => {
  const made = await emptiedRecord();
  made.codeHost.pullsNaming = pullsNaming;
  const lines = await logged(() => assert.rejects(made.pool.dismiss("NBF-1", REFUSE), { message: UNREAD }));
  assert.match(lines.join(""), /NBF-1: the pull requests that name it could not be listed/);
  assertKept(made);
});

test("HEY-627: a code host with no pullsNaming, which is optional, holds no dismissal back", async () => {
  const made = await emptiedRecord();
  (made.codeHost as CodeHost).pullsNaming = undefined;
  await made.pool.dismiss("NBF-1", REFUSE);
  assert.deepEqual(made.store.get().entries, []);
});

test("HEY-627: a pull request open on the run's record is refused without asking the host, and one the record holds merged is not found again", async () => {
  const held = await emptiedRecord();
  held.store.set({ ...held.store.get(), entries: [{ ...run(held), review: [{ repo: "atomaut", url: held.person }] }] });
  await assert.rejects(held.pool.dismiss("NBF-1", REFUSE), /has an open pull request/);
  assert.equal(asks(held), 0);
  const merged = await emptiedRecord();
  merged.store.set({ ...merged.store.get(), entries: [{ ...run(merged), review: [{ repo: "atomaut", url: merged.person }], pullStates: { [merged.person]: "merged" } }] });
  await merged.pool.dismiss("NBF-1", REFUSE);
  assert.deepEqual(merged.store.get().entries, []);
});

test("HEY-627: a host that answers null says so in the log, and Respond on the same record is refused for having no pull request", async () => {
  const made = await emptiedRecord();
  made.codeHost.pullsNaming = async () => null;
  const lines = await logged(() => assert.rejects(made.pool.respond("NBF-1"), /no pull request/));
  assert.match(lines.join(""), /so none is told to its worker or answered by Respond/);
});

test("HEY-627: a run taken off the board while the host is being asked is left at that", async () => {
  const made = await emptiedRecord({ state: "merged" });
  made.codeHost.pullsNaming = async () => {
    made.store.set({ ...made.store.get(), entries: [] });
    return [];
  };
  await made.pool.dismiss("NBF-1", REFUSE);
  assert.deepEqual([made.store.get().entries, closed(made)], [[], []]);
});

test("HEY-627: a run a publish run takes up while the host is being asked is not dismissed", async () => {
  const made = await emptiedRecord({ state: "merged" });
  made.codeHost.pullsNaming = async () => {
    made.store.set({ ...made.store.get(), publish: { phase: "running", keys: ["NBF-1"] } as unknown as Queue["publish"] });
    return [];
  };
  await assert.rejects(made.pool.dismiss("NBF-1", REFUSE), /are being published/);
  assertKept(made);
});

testEach("HEY-627: the run is read again once the host has answered, and judged as it is then", [
  { name: "queued again", change: { phase: "queued" as const }, refusal: /NBF-1 is queued, not finished/ },
  { name: "started", change: { phase: "running" as const }, refusal: /NBF-1 is still running/ },
  { name: "given a pull request", change: { review: [{ repo: "atomaut", url: "https://github.com/x/atomaut/pull/9" }] }, refusal: /has an open pull request \(x\/atomaut #9\)/ },
], async ({ change, refusal }) => {
  const made = await emptiedRecord({ state: "merged" });
  const read = made.codeHost.pullsNaming.bind(made.codeHost);
  made.codeHost.pullsNaming = async (key, repositories) => {
    made.store.set({ ...made.store.get(), entries: [{ ...run(made), ...change }] });
    return read(key, repositories);
  };
  await assert.rejects(made.pool.dismiss("NBF-1", REFUSE), refusal);
  assert.deepEqual([made.store.get().entries.length, closed(made)], [1, []]);
});

test("HEY-627: the card's Dismiss takes the run off with a pull request open, and asks the code host nothing", async () => {
  const made = await emptiedRecord();
  await made.pool.dismiss("NBF-1");
  assert.deepEqual([made.store.get().entries, asks(made), closed(made).length], [[], 0, 1]);
});

test("HEY-627: the MCP tool's dismiss is refused for an open pull request only the code host knows of, and the run stays", async () => {
  const made = stoppedBoard({ over: { phase: "finished", finishedAt: 1, workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human", reason: "which?" } } });
  seedPullAt(made.codeHost, "https://github.com/a11ign/agent-org/pull/2311", { body: `Closes ${KEY}`, state: "open" });
  const answer = await made.tool("dismiss", { key: KEY, confirm: true });
  assert.deepEqual(answer, { text: `${KEY} has an open pull request (a11ign/agent-org #2311), and dismissing the run would leave it with nothing to answer it: close or merge it first`, isError: true });
  assert.deepEqual([made.entry()?.phase, made.entry()?.workspace, made.closes()], ["finished", "w1", []]);
});
