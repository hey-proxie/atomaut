/**
 * HEY-555: a follow-up of an archived ticket is filed, has its plan and names the archived one; any other refusal still fails the request.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { RunFiling } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { agentIs } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { leaveOutcome, WRITER, writerSettled, writing } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import type { QueuedWritten } from "../pool/pool-seams.types.ts";
import { writerStatus } from "../queue/queue-entries-and-outcomes.ts";
import type { ArchivedWorld, Recorded, RecordingSource, Refusal } from "./archived.test.types.ts";
import { fileRunTickets } from "./file.ts";
import { writtenTicketsOf } from "./tickets.ts";

const ARCHIVED = "A11-90";
const OPEN = "A11-91";
const SECTION = "## Archived tickets\n\nThese tickets are archived, so the tracker takes no relation to them:\n\n";
const urlOf = (key: string): string => `https://tracker.example.invalid/${key}`;
const named = (label: string): string => `- ${label} [${ARCHIVED}](${urlOf(ARCHIVED)})`;
const archivedRefusal = (): Error => Object.assign(new Error("Linear answered 200: issue archived"), { ticketArchived: true });

/**
 * A tracker that holds an archived A11-90 and an open A11-91, and refuses with `refusal` whatever needs the archived one.
 * @param refusal what a write that needs the archived ticket is refused with
 */
function archivedWorld(refusal: Refusal = archivedRefusal): ArchivedWorld {
  const held = createFakeTracker([ARCHIVED, OPEN].map((key) => fakeTicket(key, { url: urlOf(key), team: "A11" })));
  const filed = new Map<string, string>();
  const blockers: string[] = [];
  const attached: string[] = [];
  const descriptions = new Map<string, string>();
  const parents: (string | null)[] = [];
  const need = (keys: readonly string[]): void => { if (keys.includes(ARCHIVED)) throw refusal(); };
  const record = ({ id, key, input, team }: Recorded): void => {
    filed.set(id, key);
    descriptions.set(key, String(input.description));
    parents.push(input.parent === null ? `"${String(input.title)}" under none in ${team}` : String(input.parent));
  };
  const runFiling: RunFiling = {
    resolve: async (ticket) => ({ team: ticket.team ?? (ticket.parent === null ? "DEFAULT-TEAM" : "PARENT-TEAM"), input: { title: ticket.title, description: ticket.description, parent: ticket.parent } }),
    create: async ({ input, team }, { id }) => {
      if (input.parent === ARCHIVED) need([ARCHIVED]);
      const key = filed.get(id) ?? `A11-${filed.size + 1}`;
      if (!filed.has(id)) record({ id, key, input, team });
      return { key, url: urlOf(key) };
    },
  };
  const source: TicketSource = { ...held, runFiling,
    read: async (key) => (descriptions.has(key) ? fakeTicket(key, { url: urlOf(key), description: descriptions.get(key) }) : held.read(key)),
    updateTicketText: async (key, { description }) => void descriptions.set(key, present(description, "the description")),
    addBlockers: async (_key, keys) => { need(keys); blockers.push(...keys); },
    link: async (_key, other) => { need([other]); return { added: true }; },
    attachPlan: async (_key, files) => (attached.push(...files.map((file) => basename(file))), null) };
  return { source, filed, blockers, attached, descriptions, parents };
}

const written = (over: Record<string, unknown>) => ({ ref: "a", title: "A", description: "What and why.", priority: "low", attach: ["plan.md"], ...over });

async function file(source: TicketSource, over: Record<string, unknown>, directory = runDirectory()) {
  const tickets = writtenTicketsOf([written(over)]);
  assert.ok(typeof tickets !== "string", String(tickets));
  return fileRunTickets({ source, dir: directory, tickets, team: null, stopped: () => false });
}

/** A run's folder holding `plan.md` to attach. */
function runDirectory(): string {
  const directory = temporaryDirectory("run-filing-archived-");
  mkdirSync(join(directory, "attach"));
  writeFileSync(join(directory, "attach", "plan.md"), "# Plan\n");
  return directory;
}

test("HEY-555: a ticket related to an archived one is filed, has its plan and names the archived one with a link", async () => {
  const world = archivedWorld();
  assert.deepEqual(await file(world.source, { relatedTo: [ARCHIVED] }), { keys: ["A11-1"], problem: null });
  assert.deepEqual(world.attached, ["A11-1-plan.md"]);
  assert.equal(world.descriptions.get("A11-1"), `What and why.\n\n${SECTION}${named("Related to")}\n`);
});

test("HEY-555: one archived blocker does not cost the others", async () => {
  const world = archivedWorld();
  const filed = await file(world.source, { blockedBy: [ARCHIVED, OPEN] });
  assert.deepEqual([filed.problem, world.blockers], [null, [OPEN]]);
  assert.equal(world.descriptions.get("A11-1"), `What and why.\n\n${SECTION}${named("Blocked by")}\n`);
});

test("HEY-555: a ticket under an archived parent is filed once, without it, in the parent's team, and names it", async () => {
  const world = archivedWorld();
  assert.deepEqual(await file(world.source, { parent: ARCHIVED, relatedTo: [ARCHIVED] }), { keys: ["A11-1"], problem: null });
  assert.deepEqual([world.filed.size, world.parents], [1, [`"A" under none in PARENT-TEAM`]]);
  assert.equal(world.descriptions.get("A11-1"), `What and why.\n\n${SECTION}${named("Part of")}\n${named("Related to")}\n`);
});

test("HEY-555: a filing repeated after a restart files one ticket and names the archived one once, though the tracker rewrote the line", async () => {
  const world = archivedWorld();
  const directory = runDirectory();
  await file(world.source, { relatedTo: [ARCHIVED], attach: [] }, directory);
  const rewritten = `Text.\n\n${SECTION}* Related to [${ARCHIVED}](<${urlOf(ARCHIVED)}>)\n\n## Decisions\n\n* one\n`;
  world.descriptions.set("A11-1", rewritten);
  const again = await file(world.source, { relatedTo: [ARCHIVED], attach: [] }, directory);
  assert.deepEqual([again.problem, world.filed.size, world.descriptions.get("A11-1")], [null, 1, rewritten]);
});

test("HEY-555: a line added to a section already there goes into it, before what follows", async () => {
  const world = archivedWorld();
  const other = "- Related to [A11-7](https://tracker.example.invalid/A11-7)";
  const description = `Text.\n\n${SECTION}${other}\n\n## Notes\n\nkept`;
  const filed = await file(world.source, { description, relatedTo: [ARCHIVED] });
  assert.equal(filed.problem, null);
  assert.equal(world.descriptions.get("A11-1"), `Text.\n\n${SECTION}${other}\n${named("Related to")}\n\n## Notes\n\nkept\n`);
});

testEach("HEY-555: any other refusal still fails the filing", [
  { name: "a relation", over: { relatedTo: [ARCHIVED] }, refusal: "Access denied" },
  { name: "a blocker", over: { blockedBy: [ARCHIVED] }, refusal: "Access denied" },
  { name: "the archived words without the marker", over: { relatedTo: [ARCHIVED] }, refusal: "Linear answered 200: issue archived" },
  { name: "a parent", over: { parent: ARCHIVED }, refusal: "Access denied" },
], async ({ over, refusal }) => {
  const world = archivedWorld(() => new Error(refusal));
  const filed = await file(world.source, over);
  assert.match(filed.problem ?? "", new RegExp(`^the board could not file its tickets: ${refusal}`));
});

testEach("HEY-555: a tracker that cannot edit a description fails with its refusal, after the files are attached", [
  { name: "a relation", over: { relatedTo: [ARCHIVED] } }, { name: "a blocker", over: { blockedBy: [ARCHIVED] } },
], async ({ over }) => {
  const world = archivedWorld();
  const filed = await file(withoutKeys(world.source, "updateTicketText"), over);
  assert.match(filed.problem ?? "", /issue archived/);
  assert.deepEqual(world.attached, ["A11-1-plan.md"]);
});

testEach("HEY-555: a ticket the tracker no longer holds when it is to be named fails the filing and says which", [
  { name: "the new ticket", gone: "A11-1", problem: /A11-1 was filed, and the tracker does not hold it/ },
  { name: "the archived one", gone: ARCHIVED, problem: /the tracker has no ticket A11-90/ },
], async ({ gone, problem }) => {
  const world = archivedWorld();
  const read = async (key: string) => (key === gone && world.filed.size > 0 ? null : world.source.read(key));
  const filed = await file({ ...world.source, read }, { relatedTo: [ARCHIVED] });
  assert.match(filed.problem ?? "", problem);
});

/** A writer run over `source` that leaves one ticket related to the archived one, with a request to queue it, run to its end. */
async function writerRun(source: TicketSource) {
  const queued: string[][] = [];
  const queueWritten = async (keys: readonly string[]): Promise<QueuedWritten> => (queued.push([...keys]), { queued: keys.length });
  const queueAfter = { agent: "claude" } as never;
  const fixture = writing({ request: { id: "arch", queueAfter }, tickets: WRITER, tracker: source, queueWritten });
  await fixture.pool.tick();
  leaveOutcome(fixture.dir, { kind: "tickets", tickets: [written({ relatedTo: [ARCHIVED], attach: [] })] });
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
  return { run: fixture.run(), queued };
}

test("HEY-555: a writer run with an archived relation ends done, with nothing in Needs you, and its ticket is queued", async () => {
  const { run, queued } = await writerRun(archivedWorld().source);
  assert.deepEqual([writerStatus(run), run.failure, run.tickets.map(({ key }) => key), queued], ["done", undefined, ["A11-1"], [["A11-1"]]]);
});

testEach("HEY-555: a writer run refused for another reason ends with the failure", [
  { name: "another refusal", refusal: "Access denied" }, { name: "the archived words without the marker", refusal: "Linear answered 200: issue archived" },
], async ({ refusal }) => {
  const { run } = await writerRun(archivedWorld(() => new Error(refusal)).source);
  assert.equal(run.failure, `the board could not file its tickets: ${refusal}. Filed A11-1; each ticket is filed, and a relation or a file may be missing`);
});

test("HEY-555: a tracker whose addBlockers reads the tracker it is called on still records each blocker", async () => {
  const world = archivedWorld();
  const recorded: string[] = [];
  const source: RecordingSource = { ...world.source, recorded,
    async addBlockers(this: RecordingSource, _key: string, keys: readonly string[]) {
      if (keys.includes(ARCHIVED)) throw archivedRefusal();
      this.recorded.push(...keys);
    } };
  const filed = await file(source, { blockedBy: [ARCHIVED, OPEN] });
  assert.deepEqual([filed.problem, recorded], [null, [OPEN]]);
});
