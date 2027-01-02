/**
 * HEY-188: a repository the board holds was never listed in needs_attention, so HEY-186 sat queued for 3 h 9 min until the stall timeout surfaced it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { A11_231, healthOf, NOW, queueOf } from "../board/board-cases.test.support.ts";
import { attentionItems } from "../needs-attention.ts";
import { laneOf } from "./lanes.ts";
import { repositoryHeldItems } from "./repository-held.ts";

const SINCE = NOW - 3 * 60 * 60 * 1000;
const queued = (key: string, repository: string): ViewEntry => ({ ...A11_231, ticket: { ...A11_231.ticket, key }, phase: "queued", outcome: undefined, finishedAt: undefined, repoHold: { repo: repository, reason: `${repository} is held` } });
const PUSH_HOLD = { atomaut: { kind: "push" as const, reason: "remote: denied", since: SINCE, by: "HEY-184" } };

test("a push hold with two queued runs under it is one repo-held item that names both, since the hold began, in the needs-you lane", () => {
  const items = repositoryHeldItems(queueOf([queued("HEY-186", "atomaut"), queued("HEY-190", "atomaut"), queued("HEY-191", "other")], { repoHolds: PUSH_HOLD }));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "repo-held");
  assert.equal(items[0].since, SINCE);
  assert.equal(items[0].target, "atomaut");
  assert.match(items[0].reason, /it holds 2 queued runs: HEY-186, HEY-190$/);
  assert.match(items[0].act, /release_repo\(repo: "atomaut", confirm: true\).*HEY-184 is Done or its pull request merges/);
  assert.equal(laneOf(items[0]), "needs-you");
});

test("a transfer hold is also listed, with the way to repoint the clone; a hold no queued run is under says so", () => {
  const items = repositoryHeldItems(queueOf([], { repoHolds: { old: { kind: "transfer", reason: "moved", since: SINCE, configured: "a/x", movedTo: "b/y" } } }));
  assert.equal(items.length, 1);
  assert.match(items[0].reason, /it holds no queued run yet$/);
  assert.match(items[0].act, /point the clone's origin at b\/y/);
});

test("no holds, no items; attentionItems lists the item among the rest", () => {
  assert.deepEqual(repositoryHeldItems(queueOf([])), []);
  const listed = attentionItems({ asks: [], queue: queueOf([queued("HEY-186", "atomaut")], { repoHolds: PUSH_HOLD }), health: healthOf({}) }, NOW);
  assert.deepEqual(listed.filter((item) => item.kind === "repo-held").map((item) => [item.key, item.lane]), [[null, "needs-you"]]);
});

const ARCHIVED = (openPulls: number, key = "atomaut") => ({ [key]: { kind: "access" as const, reason: "no access", since: SINCE, configured: "hey-proxie/atomaut", archived: { openPulls } } });
/** The items for `entries` over an archived repository with no open pull request. */
const quietItems = (entries: ViewEntry[]) => {
  const repositoryHolds = ARCHIVED(0);
  return repositoryHeldItems(queueOf(entries, { repoHolds: repositoryHolds }));
};
const ran = (trackerState: string, fields: Partial<ViewEntry> = {}): ViewEntry => ({ ...A11_231, phase: "finished", trackerState, plannedRepo: "atomaut", repoHold: undefined, ...fields });

test("HEY-705: an archived repository nothing waits on puts no item up, a run whose ticket has ended included", () => {
  assert.deepEqual(quietItems([]), []);
  const ended = [ran("completed"), ran("canceled"), ran("duplicate")];
  const elsewhere = ran("started", { plannedRepo: "other" });
  const entries = [...ended, elsewhere];
  assert.deepEqual(quietItems(entries), []);
});

const QUEUED: ViewEntry = { ...queued("HEY-186", "atomaut"), plannedRepo: "atomaut" };
const STARTED = ran("started");
const WAITING = [
  { name: "a queued ticket", entries: [QUEUED], openPulls: 0, waits: /it holds 1 queued run: HEY-186$/ },
  { name: "a run", entries: [STARTED], openPulls: 0, waits: /it holds no queued run yet$/ },
  { name: "an open pull request alone", entries: [], openPulls: 1, waits: /it holds no queued run yet; 1 pull request is open in it$/ },
  { name: "two open pull requests", entries: [], openPulls: 2, waits: /; 2 pull requests are open in it$/ },
];

testEach("HEY-705: the item says the repository is archived and what to do, with", WAITING, ({ entries, openPulls, waits }) => {
  const [item] = repositoryHeldItems(queueOf(entries, { repoHolds: ARCHIVED(openPulls) }));
  assert.match(item.reason, /^atomaut is held: hey-proxie\/atomaut is archived, so nothing can be pushed to it; /);
  assert.match(item.reason, waits);
  assert.equal(item.act, "unarchive hey-proxie/atomaut, or cancel its tickets or plan them again without it, or take atomaut out of clones in the host file");
});

test("HEY-705: an archived repository with no clone here is not told to take one out of clones", () => {
  const [item] = repositoryHeldItems(queueOf([], { repoHolds: ARCHIVED(1, "hey-proxie/atomaut") }));
  assert.equal(item.act, "unarchive hey-proxie/atomaut, or cancel its tickets or plan them again without it");
});

test("HEY-392: a repository the board cannot push to is told how to hand its tickets on, and offers no release", () => {
  const [item] = repositoryHeldItems(queueOf([], { repoHolds: { atomaut: { kind: "access", reason: "no access", since: SINCE, configured: "hey-proxie/atomaut" } } }));
  assert.match(item.reason, /^atomaut is held: this board has no push access to hey-proxie\/atomaut; /);
  assert.match(item.act, /the board whose connection lists hey-proxie\/atomaut in connections\.json/);
  assert.equal(item.act.includes("release_repo"), false);
});
