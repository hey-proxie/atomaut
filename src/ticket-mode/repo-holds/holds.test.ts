/**
 * HEY-109: the pure rules of the board's hold on a repository.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { isAccessRefusal } from "../pool-settle/pool-push-check.ts";
import type { Entry, Queue, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { heldRepositoryOf, holdRepository, holdWords, releaseRepos, releaseRepository, releaseSettledPushHolds, repositoryHoldReason, reposOfEntry } from "./holds.ts";

const PUSH: RepositoryHold = { kind: "push", reason: "remote: denied", since: 10, by: "NBF-1" };
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: 20, configured: "a/x", movedTo: "b/y" };
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const queueOf = (keys: readonly string[], over: Partial<Entry> = {}, held?: Queue["repoHolds"]): Queue => {
  const queue = resumeQueue(enqueue(emptyQueue(3), keys.map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  return { ...queue, entries: queue.entries.map((entry) => ({ ...entry, blockers: [], blockersReadAt: 100, paths: [], ...over })), ...(held !== undefined && { repoHolds: held }) };
};

test("holdRepository records a hold by clone key, and keeps the first `since` while a hold of the same kind stands", () => {
  const first = holdRepository(emptyQueue(3), "x", PUSH);
  assert.deepEqual(first.repoHolds, { x: PUSH });
  const again = holdRepository(first, "x", { ...PUSH, reason: "remote: denied again", since: 99, by: "NBF-2" });
  assert.deepEqual(again.repoHolds?.x, { ...PUSH, reason: "remote: denied again", by: "NBF-2" }, "the hold began at 10, whoever set it last");
  assert.equal(holdRepository(first, "x", TRANSFER).repoHolds?.x.since, 20, "a hold of the other kind says something else, and begins when it was set");
});

test("releaseRepository clears one repository and the last release leaves no field; releasing what is not held is the same queue", () => {
  const both = holdRepository(holdRepository(emptyQueue(3), "x", PUSH), "y", TRANSFER);
  assert.deepEqual(Object.keys(releaseRepository(both, "x").repoHolds ?? {}), ["y"]);
  assert.equal("repoHolds" in releaseRepository(releaseRepository(both, "x"), "y"), false);
  assert.equal(releaseRepository(both, "z"), both);
});

test("releaseRepos clears only the holds of the kind named", () => {
  const both = holdRepository(holdRepository(emptyQueue(3), "x", PUSH), "y", TRANSFER);
  assert.deepEqual(Object.keys(releaseRepos(both, ["x", "y"], "push").repoHolds ?? {}), ["y"], "a passing push check does not clear a transfer");
});

test("an entry's repositories are its planner's, its project's, its worktrees', and the prefixes of the files its plan names", () => {
  const entry = { plannedRepo: "a", projectRepo: "b", repos: ["c"], paths: ["d:src/x.ts", "unprefixed.ts"], stepPaths: { "1": ["e:y.ts", "a:z.ts"] } } as unknown as Entry;
  assert.deepEqual(reposOfEntry(entry), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(reposOfEntry({ plannedRepo: null, projectRepo: null, repos: [] } as unknown as Entry), []);
});

test("heldRepositoryOf finds the first held repository an entry works in, and nothing when none is held or none is known", () => {
  const entry = { plannedRepo: null, projectRepo: "b", repos: ["c"] } as unknown as Entry;
  assert.deepEqual(heldRepositoryOf(entry, { repoHolds: { c: PUSH, b: TRANSFER } }), { repo: "b", hold: TRANSFER });
  assert.equal(heldRepositoryOf(entry, { repoHolds: { other: PUSH } }), undefined);
  assert.equal(heldRepositoryOf(entry, {}), undefined);
  assert.equal(heldRepositoryOf({ plannedRepo: null, projectRepo: null, repos: [] } as unknown as Entry, { repoHolds: { b: PUSH } }), undefined, "a run whose repository is not known yet plans first");
  assert.equal(heldRepositoryOf({ ...entry, talk: true } as Entry, { repoHolds: { b: PUSH } }), undefined, "a talk session is a person at a terminal");
});

test("holdWords says what holds the repository and how it is cleared", () => {
  assert.equal(holdWords("x", PUSH), "x is held: a run's push was refused twice (remote: denied); a passing push check or release_repo clears it, and so does NBF-1 being Done or its pull request merging");
  assert.equal(holdWords("x", { ...PUSH, by: undefined }), "x is held: a run's push was refused twice (remote: denied); a passing push check or release_repo clears it", "a hold with no ticket claims no self-clearing");
  assert.equal(holdWords("x", TRANSFER), "x is held: its origin a/x now redirects to b/y; move its tickets to the board that owns b/y, or point the clone's origin at it");
});

test("nextStarts leaves a queued run of a held repository queued, starts one of another, and starts a run of the repository once it is released", () => {
  const held = queueOf(["NBF-1", "NBF-2"], {}, { x: PUSH });
  const withRepos: Queue = { ...held, entries: [{ ...held.entries[0], plannedRepo: "x" }, { ...held.entries[1], plannedRepo: "y" }] };
  assert.deepEqual(nextStarts(withRepos, { load: 0, cores: 4, now: 100 }).map((entry) => entry.ticket.key), ["NBF-2"]);
  assert.deepEqual(nextStarts(releaseRepository(withRepos, "x"), { load: 0, cores: 4, now: 100 }).map((entry) => entry.ticket.key), ["NBF-1", "NBF-2"]);
  assert.equal(repositoryHoldReason(withRepos.entries[0], withRepos), holdWords("x", PUSH));
  assert.equal(repositoryHoldReason(withRepos.entries[1], withRepos), null);
});

test("a held repository does not hold a talk session, and a run already running is not a queued run to hold", () => {
  const held = queueOf(["NBF-1"], { plannedRepo: "x", talk: true }, { x: PUSH });
  assert.equal(nextStarts(held, { load: 0, cores: 4, now: 100 }).length, 1);
  const running: Queue = { ...held, entries: [{ ...held.entries[0], talk: false, phase: "running" }] };
  assert.equal(repositoryHoldReason(running.entries[0], running), null);
});

test("a push refusal does not replace a transfer hold, and a transfer found over a push hold replaces it", () => {
  const moved = holdRepository(emptyQueue(3), "x", TRANSFER);
  assert.equal(holdRepository(moved, "x", PUSH), moved, "a push hold over a transfer could never be cleared by a passing push check, since nothing would run");
  const pushed = holdRepository(emptyQueue(3), "x", PUSH);
  assert.deepEqual(holdRepository(pushed, "x", TRANSFER).repoHolds?.x, TRANSFER);
});

test("a held repository does not hold the planner's round for a wait cycle, which nextStarts starts whatever the repository", () => {
  const queue = queueOf(["NBF-1"], { plannedRepo: "x", cycleRound: { id: "c1", sentence: "a waits on b", edges: [] } } as unknown as Partial<Entry>, { x: PUSH });
  assert.equal(heldRepositoryOf(queue.entries[0], queue), undefined);
  assert.equal(repositoryHoldReason(queue.entries[0], queue), null);
  assert.deepEqual(nextStarts(queue, { load: 0, cores: 4, now: 100 }).map((entry) => entry.ticket.key), ["NBF-1"]);
});

test("a failed check holds a repository only for the access reason, and not when it could not read the checkout's branch", () => {
  assert.equal(isAccessRefusal("x: remote: Permission to a/x.git denied to the-workers[bot]."), true);
  assert.equal(isAccessRefusal("x: could not read its branch: fatal: detected dubious ownership: Permission denied"), false);
  assert.equal(isAccessRefusal("the push did not answer in 120 seconds"), false);
});

test("HEY-188: releaseSettledPushHolds releases a push hold whose ticket is Done, and one whose ticket has a merged pull request", () => {
  const held = { x: PUSH, y: { ...PUSH, by: "NBF-2" } };
  const done = { ...queueOf(["NBF-1", "NBF-2"], {}, held) };
  const completed = { ...done, entries: done.entries.map((entry) => (entry.ticket.key === "NBF-1" ? { ...entry, trackerState: "completed" } : entry)) };
  assert.deepEqual(Object.keys(releaseSettledPushHolds(completed).repoHolds ?? {}), ["y"], "NBF-1 is Done, NBF-2 is not");
  const merged = { ...done, entries: done.entries.map((entry) => (entry.ticket.key === "NBF-2" ? { ...entry, opened: [{ repo: "o/r", url: "u" }], pullStates: { u: "merged" as const } } : entry)) };
  assert.deepEqual(Object.keys(releaseSettledPushHolds(merged).repoHolds ?? {}), ["x"], "NBF-2's pull request merged");
});

test("HEY-188: releaseSettledPushHolds keeps a hold whose ticket is open with an open pull, one with no `by`, one whose ticket is not on the queue, and a transfer hold; it then returns the same queue", () => {
  const open = queueOf(["NBF-1"], { opened: [{ repo: "o/r", url: "u" }], pullStates: { u: "open" as const } }, { a: PUSH, b: { ...PUSH, by: undefined }, c: { ...PUSH, by: "GONE-1" }, d: TRANSFER });
  assert.equal(releaseSettledPushHolds(open), open);
  const doneTransfer = { ...open, entries: open.entries.map((entry) => ({ ...entry, trackerState: "completed" })) };
  assert.deepEqual(Object.keys(releaseSettledPushHolds(doneTransfer).repoHolds ?? {}).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["b", "c", "d"], "only the hold NBF-1 set is released; a transfer hold is never");
});

test("HEY-705: an archived repository's hold says so, and where its origin redirects", () => {
  const hold: RepositoryHold = { kind: "access", reason: "no access", since: 1, configured: "a/old", movedTo: "b/new", archived: { openPulls: 0 } };
  assert.equal(holdWords("web", hold), "web is held: b/new is archived, so nothing can be pushed to it (its origin a/old now redirects there)");
});

test("HEY-211: heldRepositoryOf holds a work run of a held repository, and not a planning run of it", () => {
  const work = { ...queueOf(["NBF-1"]).entries[0], projectRepo: "b" } as Entry;
  assert.deepEqual(heldRepositoryOf(work, { repoHolds: { b: TRANSFER } }), { repo: "b", hold: TRANSFER });
  assert.equal(heldRepositoryOf({ ...work, plan: { dir: "/plan" } } as unknown as Entry, { repoHolds: { b: TRANSFER } }), undefined);
});
