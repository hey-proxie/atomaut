// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the DORA reader runs on the fake code host's world; nothing here starts `gh` or reaches the network (A11-160, step 8)
import { afterEach, beforeEach, test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import * as retro_0 from "../../org-retro.ts";
import { readRepository } from "../../readings/dora.ts";
import { parseProjectDeclaration } from "../../project/project-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { DoraAsk } from "./org-retro-dora-resumes.types.ts";

const FIRST = "a11ign/first";
const HUNG = "a11ign/hung";
const THIRD = "a11ign/third";
const LAST = "a11ign/last";
const NOW = Date.parse("2026-10-06T01:00:00Z");
const LATER = Date.parse("2026-10-06T01:02:00Z");
const NEXT_DATE = Date.parse("2026-10-07T00:05:00Z");

const declaration = parseProjectDeclaration(JSON.stringify({
  schema: 1,
  tracker: [{ key: "", repo: FIRST, board: { owner: "a11ign", number: 1 } }],
  code: [{ key: "", repo: FIRST }],
  dora: [FIRST, HUNG, THIRD, LAST].map((repository) => ({ repo: repository, release: { kind: "tag" }, releasablePaths: ["src/"] })),
}));
const REPOSITORIES = declaration.dora;

/** The refusal the unreadable repository's reads are answered with. */
const REFUSAL = "HTTP 502: Bad Gateway";

beforeEach(() => {
  const host = createFakeCodeHost();
  for (const repository of [FIRST, HUNG, THIRD, LAST]) {
    host.rowsWorld.reports.dora.releases.set(repository, []);
    host.rowsWorld.reports.dora.issuesEnabled.set(repository, false);
  }
  host.rowsWorld.reports.dora.unreadable.set(HUNG, new Error(REFUSAL));
  substituteCodeHost(host);
});
afterEach(() => forgetActivation());

const TIGHT = { timeoutMs: 400, repositoryMs: 2_000 };

/** A reader that spends `FAKE_COST_MS` of the fake clock per repository, so the budget is about the count and not about how fast this machine spawns. */
const FAKE_COST_MS = 1_000;

const inputsOfAnEmptyOrg = (where: any) => ({ merged: [], mergedRepositories: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: null, dora: where.readDoraReport(where.now) });

function tickWith(stateDirectory: string, now: number, seams: ReturnType<typeof counting>) {
  const said: string[] = [];
  const restReads: number[] = [];
  const orders = retro_0.retrospectiveTick({
    now, stateDir: stateDirectory, log: (line) => { said.push(line); }, readLedger: () => "", readUntiered: () => null,
    read: (where) => retro_0.readWhenDoraIsRead(where, { dora: seams.dora, readRest: ((w: any) => { restReads.push(now); return inputsOfAnEmptyOrg(w); }) as any }),
  });
  return { orders, said, restReads };
}

function counting() {
  const asked: DoraAsk[] = [];
  let fakeNow = 0;
  const readOne = ((input: any) => {
    asked.push({ repo: input.repository.repo, now: input.now });
    fakeNow += FAKE_COST_MS;
    return readRepository({ ...input, limits: TIGHT });
  }) as typeof readRepository;
  return { asked, dora: { repositories: REPOSITORIES, readOne, budgetMs: 2_500, clock: () => fakeNow } };
}
const cacheOf = (directory: string) => JSON.parse(readFileSync(join(directory, retro_0.DORA_CACHE_FILE), "utf8"));
const temporary = () => temporaryDirectory("dora-resumes-");

test("THE CONTROL: a repository whose reads are refused ends its own reading, the others are kept, nothing is offered; the next call resumes and offers with it unknown", () => {
  assert.ok(REPOSITORIES.length >= 3, `the population is derived from the declaration and must be at least three, got ${REPOSITORIES.length}`);
  const directory = temporary();
  const seams = counting();

  const first = tickWith(directory, NOW, seams);
  assert.deepEqual(first.orders, [], "three of four repositories read: there is no partial retrospective");
  assert.equal(first.restReads.length, 0, "the other reads (merged lists, journal, transcripts) are not made on a tick that cannot offer");
  assert.match(first.said.join(""), /3 of 4 repositories \(3 read this tick/);
  assert.deepEqual(Object.keys(cacheOf(directory).readings), [FIRST, HUNG, THIRD], "each repository's reading is in the cache, the refused one among them");
  assert.equal(cacheOf(directory).readings[HUNG].status, "unknown");
  assert.equal(cacheOf(directory).readings[HUNG].reason, "its releases could not be read", "the unknown says which read was refused");

  const second = tickWith(directory, LATER, seams);
  assert.deepEqual(seams.asked.map((a) => a.repo), [FIRST, HUNG, THIRD, LAST], "the second call read only the unread repository");
  assert.equal(second.orders.length, 1, "every declared repository is read: the retrospective is offered");
  assert.match(second.orders[0].prompt, /a11ign\/hung/);
  assert.match(second.orders[0].prompt, /unknown/, "the refused repository is unknown in the report, never 0");
  assert.equal(second.restReads.length, 1);
});

test("every repository is read at the SAME `now`, the first read's, so a report built over several ticks measures one window", () => {
  const directory = temporary();
  const seams = counting();
  tickWith(directory, NOW, seams);
  tickWith(directory, LATER, seams);
  assert.deepEqual([...new Set(seams.asked.map((a) => a.now))], [NOW]);
});

test("at least one repository is read per call whatever the budget, so a budget below one read still finishes the day", () => {
  const directory = temporary();
  const seams = counting();
  seams.dora.budgetMs = 0;
  const reads = REPOSITORIES.map(() => retro_0.resumableDora({ stateDir: directory, now: NOW, ...seams.dora }));
  assert.deepEqual(reads.map((r) => (r.complete ? "complete" : r.readThisTick)), [1, 1, 1, "complete"]);
});

test("a cache from the old shape, `{ date, report }`, or one that is not JSON, is a miss and never an error", () => {
  for (const content of [JSON.stringify({ date: "2026-10-06", report: { date: "2026-10-06", now: NOW, repositories: [] } }), "{ not json", JSON.stringify({ date: "2026-10-06", now: NOW, readings: null })]) assertReadAsMiss(content);
});

function assertReadAsMiss(content: string): void {
  const directory = temporary();
  writeFileSync(join(directory, retro_0.DORA_CACHE_FILE), content);
  const seams = counting();
  const progress = retro_0.resumableDora({ stateDir: directory, now: NOW, ...seams.dora });
  assert.equal(progress.complete, false);
  assert.deepEqual(seams.asked.map((a) => a.repo), [FIRST, HUNG, THIRD], `${content.slice(0, 30)} was read as a miss: the read started at the first repository`);
}

test("yesterday's readings are not today's: a new UTC date reads from the start", () => {
  const directory = temporary();
  const seams = counting();
  retro_0.resumableDora({ stateDir: directory, now: NOW, ...seams.dora });
  const before = seams.asked.length;
  retro_0.resumableDora({ stateDir: directory, now: NEXT_DATE, ...seams.dora });
  assert.deepEqual(seams.asked.slice(before).map((a) => a.repo), [FIRST, HUNG, THIRD]);
});

test("a repository that reads fine is read, not unknown (the fake world is healthy outside the refused repository)", () => {
  const reading = readRepository({ repository: REPOSITORIES[0], now: NOW, limits: TIGHT });
  assert.equal(reading.status, "no release yet");
});

test("a tick KILLED mid-read keeps the repositories it finished: the throw stands for the process dying at `TimeoutStartSec`", () => {
  const directory = temporary();
  const seams = counting();
  const readOne = seams.dora.readOne;
  const dying = ((input: any) => { if (input.repository.repo === THIRD) throw new Error("killed"); return readOne(input); }) as typeof readRepository;
  assert.throws(() => retro_0.resumableDora({ stateDir: directory, now: NOW, ...seams.dora, readOne: dying }), /killed/);
  assert.deepEqual(Object.keys(cacheOf(directory).readings), [FIRST, HUNG], "the two finished before the kill are on disk");
  retro_0.resumableDora({ stateDir: directory, now: LATER, ...seams.dora });
  assert.deepEqual(seams.asked.map((a) => a.repo), [FIRST, HUNG, THIRD, LAST], "the next call did not re-read the first two: it resumed at the repository that was being read");
});
