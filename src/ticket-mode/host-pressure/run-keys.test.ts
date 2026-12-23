// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue is made in memory
/** HEY-143: a live run's scope is named by its role, its repository and each label of its ticket */
import assert from "node:assert/strict";
import { test } from "node:test";
import { herdrName } from "../pool-herdr.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { runKeysOf, ticketRunKeys } from "./run-keys.ts";

const ticket = (key: string, labels: string[]) => ({ key, description: "", projectSummary: "github.com/me/atomaut", labels: labels.map((name) => ({ name })) }) as unknown as Entry["ticket"];
const entry = (key: string, over: Partial<Entry> = {}, labels: string[] = ["Feature"]): Entry => ({ ticket: ticket(key, labels), ...over }) as Entry;

const QUEUE = {
  entries: [
    entry("HEY-1"),
    entry("HEY-2", { talk: true }),
    entry("HEY-3", { review: {} as Entry["review"] }),
    entry("HEY-4", { plan: {} as Entry["plan"] }),
    entry("HEY-5", { batch: "batch-7" }),
    entry("HEY-6", {}, []),
    entry("HEY-7", {}, ["Feature", "Bug"]),
  ],
  writers: [{ id: "w1" } as WriterRun, { id: "w2", mode: "verify" } as unknown as WriterRun],
  publish: { id: "p1" },
} as unknown as Queue;

const keys = (unit: string): string[] => runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: true }, unit);
const keysWithNoPlanner = (unit: string): string[] => runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: false }, unit);

test("HEY-143: the role is what the board starts, and the kind is the repository with each label", () => {
  assert.deepEqual(keys("agent-org-run-HEY_1"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_2"), ["run:talk:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_3"), ["run:round:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_4"), ["run:plan:atomaut/Feature"]);
  assert.deepEqual(keysWithNoPlanner("agent-org-run-HEY_4"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-batch_7"), ["run:worker:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-HEY_6"), ["run:worker:atomaut"]);
  assert.deepEqual(keys("agent-org-run-HEY_7"), ["run:worker:atomaut/Feature", "run:worker:atomaut/Bug"]);
});

test("HEY-143: a run with no ticket is keyed by its role alone, and a unit the queue names no run for by none", () => {
  const paneUnit = (id: string): string => runUnitName(herdrName(id));
  assert.deepEqual(keys(paneUnit("writer-w1")), ["run:writer"]);
  assert.deepEqual(keys(paneUnit("writer-w2")), ["run:verifier"]);
  assert.deepEqual(keys(paneUnit("publish-p1")), ["run:publish"]);
  assert.deepEqual(keys("agent-org-run-HEY_99"), []);
});

test("HEY-143: a reviewer's unit is keyed by what the pool started it as, which the queue does not name", () => {
  const reviewers = new Map([["agent-org-run-reviewer_atomaut_7", ["run:reviewer:atomaut/Feature"]]]);
  assert.deepEqual(runKeysOf({ queue: QUEUE, clones: ["atomaut"], plans: true, reviewers }, "agent-org-run-reviewer_atomaut_7"), ["run:reviewer:atomaut/Feature"]);
  assert.deepEqual(keys("agent-org-run-reviewer_atomaut_7"), []);
});

/** A ticket with `labels` whose project, with `projectSummary`, names no address, as most of this host's do. */
const bare = (labels: string[], projectSummary: string | null = ""): Entry["ticket"] => ({ key: "A11-673", description: "", projectSummary, labels: labels.map((name) => ({ name })) }) as unknown as Entry["ticket"];
const placed = (over: Partial<Entry>, labels: string[] = ["Ticket mode"], projectSummary: string | null = ""): Entry => ({ ticket: bare(labels, projectSummary), repos: [], ...over }) as Entry;
const CLONES = ["control", "announcement-emulator", "atomaut"];

test("HEY-172: a run is keyed by the repository the board placed it in, not only its project", () => {
  assert.deepEqual(ticketRunKeys("worker", placed({ plannedRepo: "control" }, ["Ticket mode"], null), CLONES), ["run:worker:control/Ticket mode"]);
  assert.deepEqual(ticketRunKeys("worker", placed({ projectRepo: null, plannedRepo: "announcement-emulator" }, ["Feature"], "Foresay dev loop"), CLONES), ["run:worker:announcement-emulator/Feature"]);
  assert.deepEqual(ticketRunKeys("worker", placed({ projectRepo: null, repos: ["atomaut"] }), CLONES), ["run:worker:atomaut/Ticket mode"]);
  assert.deepEqual(ticketRunKeys("worker", placed({ paths: ["atomaut:src/x.ts"] }), CLONES), ["run:worker:atomaut/Ticket mode"]);
  assert.deepEqual(ticketRunKeys("worker", placed({ plannedRepo: "elsewhere", repos: ["atomaut"] }), CLONES), ["run:worker:atomaut/Ticket mode"]);
  assert.deepEqual(ticketRunKeys("worker", placed({}), CLONES), ["run:worker:unknown/Ticket mode"]);
});

test("HEY-172: the reviewer of a held pull request is keyed the same way, and the ticket's own repository is the fallback", () => {
  assert.deepEqual(ticketRunKeys("reviewer", placed({ plannedRepo: "control" }, ["Ticket mode"], null), CLONES), ["run:reviewer:control/Ticket mode"]);
  assert.deepEqual(ticketRunKeys("worker", placed({}, ["Feature"], "github.com/me/atomaut"), CLONES), ["run:worker:atomaut/Feature"]);
});

test("HEY-284: a stand-off's deciding round is keyed as decide, and its worker's round stays a round", () => {
  const roundAt = (stage: string): Queue => ({ entries: [entry("HEY-8", { review: [] as unknown as Entry["review"], standoff: { stage } as Entry["standoff"] })] }) as unknown as Queue;
  const keysAt = (stage: string): string[] => runKeysOf({ queue: roundAt(stage), clones: ["atomaut"], plans: true }, "agent-org-run-HEY_8");
  assert.deepEqual([keysAt("planner"), keysAt("worker")], [["run:decide:atomaut/Feature"], ["run:round:atomaut/Feature"]]);
});
