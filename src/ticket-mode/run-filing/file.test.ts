// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is in memory; nothing reaches a network
/**
 * HEY-285: every new-ticket request failed for hours because the run filed with tool names the tracker's server had renamed. The board now files what the run writes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { RunFiling } from "../../plugins/contracts/tracker.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readCreatedKeys } from "./writer.ts";
import { fileRunTickets } from "./file.ts";
import { writtenTicketsOf } from "./tickets.ts";
import type { WrittenTicket } from "./tickets.types.ts";
import type { TrackerOptions, FiledTicket, FileRunOptions } from "./file.types.ts";

/**
 * Checks that a second ticket given `over` files nothing, not even the first, and says why.
 * @param over the second ticket's fields
 * @param reason why the board refuses them
 */
async function assertNothingFiled(over: Record<string, unknown>, reason: string): Promise<void> {
  const { source, writes } = tracker();
  const filed = await file(source, runDirectory(), { tickets: [ticket("a"), ticket("b", over)] });
  assert.deepEqual([filed, writes], [{ keys: [], problem: `the board could not file its tickets: ${reason}` }, []]);
}

/** A tracker that records each write in order, and files each id once, as the contract says. `failAt` makes the create of that title throw once. */
function tracker({ failAt }: TrackerOptions = {}) {
  const writes: unknown[][] = [];
  const filed = new Map<string, FiledTicket>();
  let failing = failAt;
  const runFiling: RunFiling = {
    async resolve(ticket) {
      const unknown = ticket.labels.find((label) => label !== "Goal: speed");
      if (unknown !== undefined) throw new Error(`team A11 has no label named ${unknown}`);
      return { team: ticket.team ?? "A11", input: { ...ticket } };
    },
    async create({ input, team }, { id, parentId }) {
      const already = filed.get(id);
      if (already !== undefined) return already;
      if (input.title === failing) {
        failing = undefined;
        throw new Error("fetch failed");
      }
      const made = { key: `A11-${filed.size + 1}`, url: "u" };
      filed.set(id, made);
      writes.push(["create", made.key, input.title, team, parentId === null ? null : filed.get(parentId)?.key]);
      return made;
    },
  };
  const source: TicketSource = { ...createFakeTracker([fakeTicket("A11-90")]), runFiling,
    addBlockers: async (key, blockers) => void writes.push(["blocks", blockers, key]),
    link: async (key, other, kind) => (writes.push([kind, key, other]), { added: true }),
    attachPlan: async (key, files, state) => (writes.push(["attach", key, files.map((file) => basename(file)), state]), null) };
  return { source, writes, filed };
}

const written = (tickets: unknown[]): readonly WrittenTicket[] => {
  const read = writtenTicketsOf(tickets);
  assert.ok(typeof read !== "string", String(read));
  return read;
};
const ticket = (ref: string, over: Record<string, unknown> = {}) => ({ ref, title: `Title ${ref}`, description: "What and why.", priority: "medium", ...over });
const EPIC_AND_CHILD = [ticket("child", { parent: "epic", blockedBy: ["epic", "A11-90"], relatedTo: ["A11-90"] }), ticket("epic", { labels: ["Goal: speed"], attach: ["plan.md"] })];

/** A run's folder holding `plan.md` to attach. */
function runDirectory(): string {
  const directory = temporaryDirectory("run-filing-");
  mkdirSync(join(directory, "attach"));
  writeFileSync(join(directory, "attach", "plan.md"), "# Plan\n");
  return directory;
}

const file = (source: TicketSource, directory: string, { tickets, stopped = () => false }: FileRunOptions) => fileRunTickets({ source, dir: directory, tickets: written(tickets), team: null, stopped });

test("HEY-285: an epic with a child, a blocker and a plan is filed in order, the parent first, each key recorded", async () => {
  const { source, writes } = tracker();
  const directory = runDirectory();
  assert.deepEqual(await file(source, directory, { tickets: EPIC_AND_CHILD }), { keys: ["A11-1", "A11-2"], problem: null });
  assert.deepEqual(writes, [
    ["create", "A11-1", "Title epic", "A11", null],
    ["create", "A11-2", "Title child", "A11", "A11-1"],
    ["blocks", ["A11-1", "A11-90"], "A11-2"],
    ["related", "A11-2", "A11-90"],
    ["attach", "A11-1", ["A11-1-plan.md"], null],
  ]);
  assert.deepEqual(readCreatedKeys(directory), ["A11-1", "A11-2"]);
});

test("HEY-285: a label the tracker lacks, or a named ticket it does not hold, files nothing", async () => {
  await assertNothingFiled({ labels: ["Nope"] }, "team A11 has no label named Nope");
  await assertNothingFiled({ relatedTo: ["A11-404"] }, "the tracker has no ticket A11-404");
});

test("HEY-285: a board that stopped between two creates files each ticket once", async () => {
  const { source, writes, filed } = tracker({ failAt: "Title child" });
  const directory = runDirectory();
  const first = await file(source, directory, { tickets: EPIC_AND_CHILD });
  assert.deepEqual(first, { keys: ["A11-1"], problem: "the board could not file its tickets: fetch failed. Filed A11-1; not filed: \"Title child\"" });
  const again = await file(source, directory, { tickets: EPIC_AND_CHILD });
  assert.deepEqual([again.keys, again.problem, filed.size], [["A11-1", "A11-2"], null, 2]);
  assert.deepEqual(writes.filter(([kind]) => kind === "create").map(([, key]) => key), ["A11-1", "A11-2"]);
  assert.deepEqual(readCreatedKeys(directory), ["A11-1", "A11-2"]);
});

test("HEY-285: a run stopped while its tickets are filed files no more", async () => {
  const { source, filed } = tracker();
  let asked = 0;
  const stoppedRun = await file(source, runDirectory(), { tickets: EPIC_AND_CHILD, stopped: () => (asked += 1) > 1 });
  assert.deepEqual(stoppedRun.keys, ["A11-1"]);
  assert.equal(filed.size, 1);
});

test("HEY-285: an attachment that is a link, or is not there, files nothing; a tracker with no runFiling files nothing", async () => {
  const { source, writes } = tracker();
  const linked = runDirectory();
  symlinkSync("/etc/hostname", join(linked, "attach", "link.md"));
  const linkedRun = await file(source, linked, { tickets: [ticket("a", { attach: ["link.md"] })] });
  assert.match(linkedRun.problem ?? "", /attach\/link\.md is not there as a plain file$/);
  const goneRun = await file(source, runDirectory(), { tickets: [ticket("a", { attach: ["gone.md"] })] });
  assert.match(goneRun.problem ?? "", /attach\/gone\.md is not there/);
  const unfiledRun = await file(createFakeTracker([]), runDirectory(), { tickets: [ticket("a")] });
  assert.match(unfiledRun.problem ?? "", /cannot file a run's tickets$/);
  assert.deepEqual(writes, []);
});

test("HEY-285: a record of the ids that cannot be read files nothing, and a link left where the record is written is not followed", async () => {
  const { source, writes } = tracker();
  const broken = runDirectory();
  writeFileSync(join(broken, "filing.json"), "[]");
  const brokenRun = await file(source, broken, { tickets: [ticket("a")] });
  assert.match(brokenRun.problem ?? "", /filing\.json is not the record of the ids$/);
  assert.deepEqual(writes, []);
  const planted = runDirectory();
  const target = join(planted, "elsewhere");
  writeFileSync(target, "kept");
  symlinkSync(target, join(planted, "filing.json.tmp"));
  const plantedRun = await file(source, planted, { tickets: [ticket("a")] });
  assert.equal(plantedRun.problem, null);
  assert.equal(readFileSync(target, "utf8"), "kept");
});

test("HEY-285: the written tickets are read strictly", () => {
  const refusals: Array<[unknown, RegExp]> = [
    [[], /at least one ticket/],
    [Array.from({ length: 26 }, (_, index) => ticket(`t${index}`)), /at most/],
    [[ticket("a", { parentId: "A11-1" })], /the field "parentId"/],
    [[ticket("A11-1")], /no ref/],
    [[ticket("a"), ticket("a")], /two tickets have the ref a/],
    [[ticket("a", { priority: 2 })], /priority 2/],
    [[ticket("a", { parent: "nobody" })], /neither a ticket key nor the ref/],
    [[ticket("a", { parent: "b" }), ticket("b", { parent: "a" })], /parent in a ring/],
    [[ticket("a", { blockedBy: ["b"] }), ticket("b", { blockedBy: ["a"] })], /block each other/],
    [[ticket("a", { attach: ["../x.md"] })], /not the name of a \.md file/],
    [[ticket("a", { labels: "Goal" })], /labels is not a list/],
  ];
  for (const [tickets, reason] of refusals) assert.match(String(writtenTicketsOf(tickets)), reason);
});

test("HEY-285: a file named twice in one ticket's attach is attached once", async () => {
  const { source, writes } = tracker();
  const filed = await file(source, runDirectory(), { tickets: [ticket("a", { attach: ["plan.md", "plan.md"] })] });
  assert.equal(filed.problem, null);
  assert.deepEqual(writes.filter(([write]) => write === "attach"), [["attach", "A11-1", ["A11-1-plan.md"], null]]);
});
