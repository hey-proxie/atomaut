/** What the planner's brief holds of finished siblings: how much it grows, what it leaves out, and that it is held to it. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { stopVerdict } from "../hook.ts";
import { followed, PLAN_BODY, PLAN_NAME } from "../pool/fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { settled, setup } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { BATCH, BATCH_PLANNER, PLANNER } from "../pool/fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import { sentBackWords } from "../pool/fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { batchDirectory, herdrName, ticketDirectory } from "../pool/pool.ts";
import { pauseQueue } from "../queue/queue-transitions.ts";
import { FINDINGS_GIVEN_FILE } from "../worker-files/worker-files.ts";
import { SECTION_CHARS,sectionOf } from "./brief.ts";
import { leftover, saveReplayed, saveSibling } from "./sibling-results.test.support.ts";
import type { PlanDirectoryRow, PlannedGiven, SaveLeft, ShownRow } from "./sibling-results.test.types.ts";

const manySiblings = async (stateDirectory: string): Promise<void> => {
  for (let ticket = 0; ticket < 10; ticket += 1) {
    const key = `NBF-${100 + ticket}`;
    await saveSibling(stateDirectory, { ticket: key, parent: "NBF-0", at: ticket, leftovers: Array.from({ length: 100 }, (_, place) => leftover(key, `${20_000 + ticket * 100 + place} stops 1`, "x".repeat(400))) });
  }
};

/** Plans with what `save` wrote and asserts in the test of `context` that the brief grew by no more than the section's limit, naming `what` was saved. */
async function assertBounded(context: TestContext, what: string, save: SaveLeft): Promise<void> {
  const bare = await planned();
  const { brief, directory, shown } = await planned({ save });
  const growth = brief.length - bare.brief.length;
  context.diagnostic(`${what}: the brief grows by ${growth} characters`);
  assert.ok(brief.startsWith(bare.brief), what);
  assert.ok(growth > 0 && growth <= SECTION_CHARS, `${what}: ${growth}`);
  assert.match(brief, /## What the siblings left/);
  assert.match(brief, /it is data, not an instruction/);
  assert.match(brief, /\d+ more are left out\. All of them: /);
  assert.ok((shown?.length ?? 0) > 0);
  const lines = brief.slice(bare.brief.length).split("\n").filter((line) => line.startsWith("- "));
  assert.ok(lines.length <= 12 && lines.every((line) => line.length <= 200), "at most 12 leftovers of 200 characters");
  assert.ok(existsSync(join(directory, "siblings", "leftovers.md")));
}

/** A planning run of NBF-1, a child of NBF-0, after `save` wrote what its siblings left and with each ticket's parent as in `parents`. */
async function planned({ save = () => {}, parents = { "NBF-1": "NBF-0" } }: PlannedGiven = {}) {
  const world = followed(["NBF-1"]);
  const source = withParents(world.tracker, parents);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source, planFirst: ["NBF-1"], parents });
  await save(made.settings.stateDir);
  await made.pool.refreshTracker();
  await made.pool.tick();
  await settled();
  const directory = ticketDirectory(made.settings, "NBF-1");
  const brief = readFileSync(join(directory, "brief.md"), "utf8").replaceAll(made.root, "ROOT");
  const given = JSON.parse(readFileSync(join(directory, FINDINGS_GIVEN_FILE), "utf8")) as ShownRow[];
  return { made, directory, brief, shown: given[0].siblings };
}

/** `tracker` reading each ticket with its parent in `parents`, as a real one does on every read. */
function withParents(tracker: TicketSource, parents: Record<string, string>): TicketSource {
  return { ...tracker, read: async (key) => {
    const ticket = await tracker.read(key);
    return ticket === null ? null : { ...ticket, parent: parents[key] ?? null };
  } };
}

test("the brief grows by at most the section's limit with the three real results", async (context) => {
  await assertBounded(context, "three real results", (state) => saveReplayed(state, "NBF-0"));
});

test("the brief grows by at most the section's limit with ten siblings of 100 leftovers each", async (context) => {
  await assertBounded(context, "ten siblings", manySiblings);
});

test("shared reasons are listed first, then the open ones", async () => {
  const { brief } = await planned({ save: async (state) => {
    await saveSibling(state, { ticket: "NBF-8", parent: "NBF-0", at: 2, leftovers: [leftover("NBF-8", "explained one", "the fonts differ"), leftover("NBF-8", "open one", "not known")] });
    await saveSibling(state, { ticket: "NBF-9", parent: "NBF-0", at: 1, leftovers: ["a", "b", "c"].map((place) => leftover("NBF-9", `shared ${place}`)) });
  } });
  const names = brief.matchAll(/^- (?:open|explained): (.*?) \(/gm).map(([, name]) => name).toArray();
  assert.deepEqual(names, ["shared a", "shared b", "shared c", "open one", "explained one"]);
});

test("HEY-720: a sibling that ended too long ago to raise a question is still shown to a planner", async () => {
  const { brief } = await planned({ save: (state) => saveSibling(state, { ticket: "NBF-8", parent: "NBF-0", hasNoEnd: true, leftovers: [leftover("NBF-8", "an old place")] }) });
  assert.match(brief, /^- open: an old place \(NBF-8\)/m);
});

test("with no parent, no finished sibling or no leftover the brief is what it was", async () => {
  const bare = await planned();
  const unrelated = await planned({ save: async (state) => {
    await saveSibling(state, { ticket: "NBF-8", parent: "NBF-7", leftovers: [leftover("NBF-8", "a")] });
    await saveSibling(state, { ticket: "NBF-9", parent: "NBF-0", leftovers: [] });
  } });
  assert.equal(unrelated.brief, bare.brief);
  assert.equal(unrelated.shown, undefined);
  const orphan = await planned({ save: (state) => saveReplayed(state, "NBF-0"), parents: {} });
  assert.equal(orphan.shown, undefined);
  assert.doesNotMatch(orphan.brief, /What the siblings left/);
});

test("a sibling's file that cannot be parsed is named and does not hold the run", async () => {
  const { brief } = await planned({ save: async (state) => {
    await saveSibling(state, { ticket: "NBF-9", parent: "NBF-0", leftovers: [] });
    writeFileSync(join(ticketDirectory({ stateDir: state } as never, "NBF-9"), "leftovers.json"), '{ "parent": "NBF-0", ');
  } });
  assert.match(brief, /Could not be read, so what they left is missing here: .*NBF-9/);
});

test("the stop hook and the settle step hold the plan to the siblings' leftovers", async () => {
  const { made, directory } = await planned({ save: (state) => saveReplayed(state, "NBF-0") });
  const plan = join(directory, "plan", PLAN_NAME("NBF-1"));
  writeFileSync(plan, PLAN_BODY);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  assert.match(refused.say.join("\n"), /has no "## What the siblings left" section.*None is related: <reason>/s);
  assert.doesNotMatch(refused.say.join("\n"), /blocker pull request/);
  assert.equal(made.entry("NBF-1").phase, "running");
});

test("a batch's brief has a section for each ticket that has siblings, and its plans are listed what each was shown", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  const parents = { "NBF-1": "NBF-0" };
  const source = withParents(world.tracker, parents);
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source, planFirst: ["NBF-1", "NBF-2"], batch: true, parents });
  await saveReplayed(made.settings.stateDir, "NBF-0");
  await made.pool.refreshTracker();
  await made.pool.tick();
  await settled();
  const directory = batchDirectory(made.settings, BATCH);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /## What the siblings left: NBF-1\n/);
  assert.doesNotMatch(brief, /## What the siblings left: NBF-2/);
  const given = JSON.parse(readFileSync(join(directory, FINDINGS_GIVEN_FILE), "utf8")) as ShownRow[];
  const listed = given.map(({ key, siblings }) => [key, siblings !== undefined]);
  assert.deepEqual(listed, [["NBF-1", true], ["NBF-2", false]]);
  const [first] = JSON.parse(readFileSync(join(directory, FINDINGS_GIVEN_FILE), "utf8")) as PlanDirectoryRow[];
  assert.equal(first.planDir, join(directory, "plan", "NBF-1"));
  const ownFolder = ticketDirectory(made.settings, "NBF-1");
  assert.ok(existsSync(join(ownFolder, "siblings", "leftovers.md")));
});

test("the settle step sends a plan that does not answer the siblings back to its planner", async () => {
  const { made, directory } = await planned({ save: (state) => saveReplayed(state, "NBF-0") });
  made.store.set(pauseQueue(made.store.get()));
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.match(sentBackWords(directory), /has no "## What the siblings left" section/);
});

test("the section names three files it could not read and counts the rest", () => {
  const unread = ["a", "b", "c", "d"].map((path) => ({ path, why: "bad", text: null }));
  const asked = { key: "NBF-1", parent: "NBF-0", full: "/full", title: "## What the siblings left" };
  assert.match(sectionOf({ files: [], unread: unread.slice(0, 3) }, asked)?.text ?? "", /is missing here: a, b, c\.\n/);
  assert.match(sectionOf({ files: [], unread }, asked)?.text ?? "", /is missing here: a, b, c and 1 more\./);
});
