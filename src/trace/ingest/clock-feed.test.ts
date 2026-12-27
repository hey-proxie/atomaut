/**
 * The trace store's clock for a pull request and a row, read by the real reader over the REST shapes GitHub gives (`issues/{n}`, `issues/{n}/timeline`): when it was born,
 * since when its clock runs and when it stopped. The weekly report's `median open-to-merge` and the backlog age read the same GitHub fields by another path, and are held
 * equal to the store's here, so the day one of them reads another field this goes RED naming both numbers.
 *
 * POSITIVE CONTROLS, each RED against its mutation: `same` is RED with both numbers when they differ; and the feed ignores everything but the store's records.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { clockFeedOf, openMsOf } from "./clock-feed.ts";
import type { ClaimFlags, FixtureItem, NumberedFixture } from "./clock-feed.types.ts";
import { readGithubEvents } from "../github-reads/github-events.ts";

/**
 * The tool reads its project from the host file when it loads, so the host file is set first and the tool is imported after it, as the org-health test does.
 */
const PROJECT_SCRATCH = mkdtempSync(join(tmpdir(), "clock-feed-project-"));
after(() => rmSync(PROJECT_SCRATCH, { recursive: true, force: true }));
const PROJECT = join(PROJECT_SCRATCH, "project");
cpSync(fileURLToPath(new URL("../../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(PROJECT_SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: PROJECT_SCRATCH, binDir: join(PROJECT_SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(PROJECT_SCRATCH, "workers"), leads: join(PROJECT_SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
process.chdir(PROJECT);

const { claimRecordComment } = await import("../../row-claim-program.ts");
const { mergedStats, median } = await import("../../org-retro/retro-window-and-journal-patterns.ts");
const { agedBacklogOrders } = await import("../../work-gate/causes/rows-backlog.ts");

const REPO = "a11ign/a11ign";
const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-10-04T16:00:00Z");
const iso = (ms: string|number|Date|undefined) => new Date(ms).toISOString();
const ago = (minutes: number) => NOW - minutes * MINUTE_MS;
const WORKER = "a11ign-ai-workers";

/**
 * A claim record at `at`: `released` is the release a holder writes on its way out.
 * @param session the worker session that wrote the record
 * @param at when the record was written, in epoch milliseconds
 * @param options the record's flags
 * @param options.released true for the release a holder writes on its way out, false for a claim
 */
const claim = (session: string, at: number, { released = false }: ClaimFlags = {}) => ({ at, released, session });

/**
 * Every item, once. `claims` oldest first; `closedAt` is a merge for a pull request and a close for a row. The open ones are running, and the stopped ones have a
 * wall-clock that no longer moves.
 */
const ITEMS = [
  { kind: "pr", number: 9001, createdAt: ago(110) },
  { kind: "pr", number: 9002, createdAt: ago(130) },
  { kind: "pr", number: 9003, createdAt: ago(50), closedAt: ago(20) },
  { kind: "pr", number: 9004, createdAt: ago(200), closedAt: ago(120) },
  { kind: "pr", number: 9005, createdAt: ago(100), closedAt: ago(40) },
  { kind: "row", number: 9101, createdAt: ago(30 * 60), claims: [claim("worker-9101", ago(150))] },
  { kind: "row", number: 9102, createdAt: ago(30 * 60), claims: [claim("worker-9102", ago(300)), claim("worker-9102", ago(250), { released: true }), claim("worker-9102", ago(140))] },
  { kind: "row", number: 9103, createdAt: ago(30 * 60), claims: [claim("worker-9103", ago(200)), claim("worker-9103", ago(150), { released: true })] },
  { kind: "row", number: 9104, createdAt: ago(30 * 60), claims: [claim("worker-9104", ago(100))], closedAt: ago(10) },
];
const isOpen = (item: FixtureItem) => item.closedAt === undefined;

const bodyOf = ({ session, released }) => claimRecordComment({ session, branch: `agent/x-${session}`, worktree: `../wt-${session}`, released });

/**
 * The REST answers the store's reader asks for, one item at a time. A pull request's issue record reads a second after its own, so the store must ask `pulls/{n}`, which is what `pr list` reads.
 * @param items the fixture items, each with its kind, number, creation and close times, and claims
 */
function ghFor(items: any[]) {
  return (commandArguments: (string|string[])[]) => {
    const [, number, rest] = /^repos\/[^/]+\/[^/]+\/(?:issues|pulls)\/(\d+)(\/timeline)?/.exec(commandArguments[0]) ?? [];
    const item = items.find((candidate: NumberedFixture) => String(candidate.number) === number);
    assert.ok(item, `a fixture read for an item this test does not hold: ${commandArguments[0]}`);
    const lateIssueRecord = item.kind === "pr" && commandArguments[0].includes("/issues/") ? 1000 : 0;
    if (!rest) return { created_at: iso(item.createdAt + lateIssueRecord), user: { login: WORKER } };
    const comments = (item.claims ?? []).map((record: string|any[], index: number) => ({ id: item.number * 100 + index, event: "commented", created_at: iso(record.at), body: bodyOf(record),
      user: { login: WORKER } }));
    const closing = item.closedAt === undefined ? [] : [{ id: item.number * 100 + 50, event: item.kind === "pr" ? "merged" : "closed", created_at: iso(item.closedAt),
      actor: { login: WORKER } }];
    return [...comments, ...closing];
  };
}

/** What the store holds for every item: the real reader, over the REST fixtures. */
const STORE = readGithubEvents({ rows: ITEMS.filter((i) => i.kind === "row").map((i) => i.number), prs: ITEMS.filter((i) => i.kind === "pr").map((i) => i.number),
  repo: REPO, gh: ghFor(ITEMS) });
const storeClock = (item: FixtureItem | undefined) => clockFeedOf(STORE, { repo: REPO, kind: item.kind, number: item.number });

/**
 * RED with BOTH numbers named when a report's figure is not the store's.
 * @param reportedMs the figure the report states, or null
 * @param storeMs the figure the trace store holds, in milliseconds, or null
 * @param what the label naming the item and the figure in the error
 */
function same(reportedMs: number|null, storeMs: number|null, what: string) {
  if (reportedMs !== storeMs) throw new Error(`${what}: the report says ${reportedMs} and the trace store says ${storeMs}`);
}

const sinceOf = (number: number) => storeClock(ITEMS.find((item) => item.number === number)).since;

test("an open pull request's clock runs from its opening and a row's from its NEWEST claim, and a row whose newest record is a release has none", () => {
  assert.equal(sinceOf(9001), ago(110));
  assert.equal(sinceOf(9002), ago(130));
  assert.equal(sinceOf(9101), ago(150));
  assert.equal(sinceOf(9102), ago(140), "the NEWEST claim, the third record, not the first");
  assert.equal(sinceOf(9103), null, "a row whose newest record is a RELEASE has no age");
});

test("a merged pull request and a closed row have the store's wall-clock, which does not move with `now`", () => {
  const merged = storeClock(ITEMS.find((i) => i.number === 9003));
  assert.deepEqual(merged, { bornAt: ago(50), since: ago(50), stoppedAt: ago(20) });
  assert.equal(openMsOf(merged, NOW), 30 * MINUTE_MS);
  assert.equal(openMsOf(merged, NOW + 1000 * MINUTE_MS), 30 * MINUTE_MS, "a stopped clock is not a function of the time it is asked");
  const closed = storeClock(ITEMS.find((i) => i.number === 9104));
  assert.equal(openMsOf(closed, NOW), 90 * MINUTE_MS, "a row's clock runs from its newest claim to its close");
  const running = storeClock(ITEMS.find((i) => i.number === 9001));
  assert.equal(running.stoppedAt, null);
  assert.equal(openMsOf(running, NOW), 110 * MINUTE_MS, "a running one is the time since it opened");
  const noAge = storeClock(ITEMS.find((i) => i.number === 9103));
  assert.equal(openMsOf(noAge, NOW), null, "no age is null, never zero");
});

test("RED: a clock figure that differs from the store's fails with BOTH numbers named", () => {
  same(5, 5, "control");
  assert.throws(() => same(110 * MINUTE_MS, 110 * MINUTE_MS + 1000, "#9001 since"), /#9001 since: the report says 6600000 and the trace store says 6601000/);
});

test("RED: a feed that read its OWN timestamps rather than the store's is caught, and the real feed follows the store", () => {
  const item = ITEMS.find((i) => i.number === 9001);
  const decoy = { ...item, createdAt: item.createdAt + 1000 };
  const ownStopwatch = Date.parse(iso(decoy.createdAt));
  assert.throws(() => same(ownStopwatch, storeClock(item).since, "#9001 since"), /the report says \d+ and the trace store says \d+/);
  const decoyed = readGithubEvents({ rows: [], prs: [9001], repo: REPO, gh: ghFor([decoy]) });
  assert.equal(clockFeedOf(decoyed, { repo: REPO, kind: "pr", number: 9001 }).since, decoy.createdAt, "the feed follows the STORE: move the store's record and it moves");
});

test("a record of another repository with the same number dates nothing here, and an item the store does not hold has no clock", () => {
  const elsewhere = readGithubEvents({ rows: [], prs: [9001], repo: "someone/else", gh: ghFor([{ ...ITEMS[0], createdAt: ago(10) }]) });
  assert.equal(clockFeedOf([...STORE, ...elsewhere], { repo: REPO, kind: "pr", number: 9001 }).since, ago(110));
  assert.equal(clockFeedOf(elsewhere, { repo: REPO, kind: "pr", number: 9001 }).since, null, "POSITIVE CONTROL: the other repository's records alone date nothing for this one");
  assert.deepEqual(clockFeedOf([], { repo: REPO, kind: "row", number: 1 }), { bornAt: null, since: null, stoppedAt: null });
});

test("#928's `median open-to-merge` (`org-retro.ts` `mergedStats`) is the median of the store's wall-clock for the same pull requests", () => {
  const mergedPrs = ITEMS.filter((i) => i.kind === "pr" && !isOpen(i));
  const read = mergedStats(mergedPrs.map((i) => ({ number: i.number, createdAt: iso(i.createdAt), mergedAt: iso(i.closedAt) })), { since: ago(1000), until: NOW });
  assert.equal(read.count, 3, "POSITIVE CONTROL: three merged pull requests, so there is a median to compare");
  const fromStore = median(mergedPrs.map((i) => openMsOf(storeClock(i), NOW) / MINUTE_MS));
  same(read.medianMinutes, fromStore, "median open-to-merge (minutes)");
  assert.equal(read.medianMinutes, 60, "the middle of 30, 60 and 80");
});

test("#928's `HAS BEEN IN BACKLOG` age (`agedBacklogOrders`) states the same age when the row's filing time is the store's", () => {
  const item = ITEMS.find((i) => i.number === 9101);
  const row = { number: item.number, createdAt: iso(item.createdAt), title: "t", repoKey: null };
  const fromGate = agedBacklogOrders([row], NOW);
  assert.equal(fromGate.length, 1, "POSITIVE CONTROL: a 30-hour row is named, so there is a figure to compare");
  const filed = storeClock(item).bornAt;
  assert.equal(filed, item.createdAt, "the store's `filed` record is the row's `createdAt`");
  const fromStore = agedBacklogOrders([{ ...row, createdAt: iso(filed) }], NOW);
  assert.equal(fromGate[0].prompt, fromStore[0].prompt);
});
