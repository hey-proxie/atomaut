/**
 * HEY-609: a finding that a rule of `tickets.filing.gather` matches stays held for that rule and is never filed by the pass, and every other one is filed as today
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { testEach } from "../../../lib/test-each.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { loadSignals } from "../../board-signals/store.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { OwningBoardDependencies } from "../../repo-holds/owning-board.ts";
import type { OriginRun } from "../../reviewer-port/reviewer-port.types.ts";
import type { GatherRule } from "../../settings/index.types.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE } from "../agent-filing/found.ts";
import { loadHeld } from "../held/held.ts";
import { loadMarks, saveMarks, withReleased } from "../held/marks.ts";
import { loadLedger, saveLedger } from "../ledger.ts";
import { filingsRoute } from "../route.ts";
import type { FilingsView } from "../route.types.ts";
import { syncBoardFiling } from "../sweep.ts";
import type { BoardGiven, Filing, Guide, Written } from "./gathered.test.types.ts";
import { gatherRuleFor } from "./gathered.ts";
import { A11IGN_RULE, FILED_AS_TODAY, TEN } from "./gathered-titles.test.support.ts";
import type { TenFinding } from "./gathered-titles.test.support.types.ts";

const NOW = Date.UTC(2026, 11, 30, 1);
const DAY = 24 * 60 * 60 * 1000;
const EMULATOR = "a11ign/announcement-emulator";

const origins = new Map<string, string>();
const originRun: OriginRun = async (path) => ({ status: 0, stdout: `${origins.get(path) ?? ""}\n` });

const idOf = ({ run, title }: Written) => `found:${run}:${findingHash(title)}`;
const ticketed = (key: string) => present(TEN.find((each) => each.key === key), key);
const ONE = ticketed("A11-1141");

/** A board whose finished runs wrote the findings of `given`, each found `ageDays` ago, under its rules. */
function boardOf(given: BoardGiven = {}) {
  const { findings = TEN, rules = [A11IGN_RULE], dailyCap = 10, ageDays = 0, staleDays } = given;
  const stateDirectory = temporaryDirectory("gathered-");
  const runs = [...new Set(findings.map(({ run }) => run))];
  const tracker = createFakeTracker([...runs, "A11-900"].map((key) => fakeTicket(key, { team: "A11", title: `The ticket ${key}` })));
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const queue = { repoHolds: {} as Record<string, unknown>, runLog: {} as Record<string, unknown>, entries: runs.map((key) => ({ ticket: { key }, phase: "finished", repos: ["emulator"] } as unknown as Entry)) };
  const clones = { emulator: cloneOf(EMULATOR), worker: cloneOf("a11ign/screenreader-worker") };
  const filing = { afterHours: 6, dailyCap, ...(rules.length > 0 && { gather: rules as GatherRule[] }), ...(staleDays !== undefined && { staleDays }) };
  const settings = { stateDir: stateDirectory, filing, clones };
  const codeHost = { readPullMerge: async () => ({ state: "merged" }) };
  let now = NOW;
  const context = { deps: { originRun }, source: tracker, codeHost, store: { get: () => queue }, settings, now: () => now } as unknown as PoolContext;
  const owning: OwningBoardDependencies = { read: () => ({ connections: [], refusal: null, migrated: null }), connect: () => { throw new Error("unused"); }, forward: async () => { throw new Error("unused"); } };
  for (const run of runs) writeFound(ticketDirectory(settings as never, run), findings.filter((each) => each.run === run), ageDays);
  const route = (method: string, path: string, body: unknown = {}) => {
    const [pathname, query = ""] = path.split("?", 2);
    return present(filingsRoute({ stateDir: stateDirectory, now: () => now }, { method, path: pathname, body, query: new URLSearchParams(query) }), path);
  };
  const filedIds = () => Object.keys(loadLedger(stateDirectory).filed).toSorted((a, b) => a.localeCompare(b));
  return {
    stateDir: stateDirectory, tracker, settings, route, filedIds,
    pass: () => syncBoardFiling(context, () => {}, owning),
    later: (ms: number) => { now += ms; },
    log: (runLog: Record<string, unknown>) => { queue.runLog = runLog; },
    removeRules: () => { delete (settings.filing as Filing).gather; },
    leave: () => { queue.entries = []; },
    hold: (repositoryHolds: Record<string, unknown>) => { queue.repoHolds = repositoryHolds; },
    release: (id: string) => { saveMarks(stateDirectory, withReleased(loadMarks(stateDirectory), id, now)); },
    gathered: () => loadHeld(stateDirectory).filter(({ why }) => why === "gathered").map(({ id }) => id).toSorted((a, b) => a.localeCompare(b)),
    reasons: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held").map(({ reason }) => reason),
    whys: () => loadHeld(stateDirectory).map(({ why }) => why),
    description: (key = "FAKE-1") => tracker.ticketOf(key)?.description ?? "",
  };
}

/** `found` written in the run's `folder` as its `found-on-path.json`, `ageDays` ago. */
function writeFound(folder: string, found: readonly Written[], ageDays: number): void {
  mkdirSync(folder, { recursive: true });
  const written = found.map((each) => Object.fromEntries(Object.entries(each).filter(([key]) => key !== "run" && key !== "key")));
  writeFileSync(join(folder, FOUND_FILE), JSON.stringify(written));
  const writtenAt = new Date(NOW - ageDays * DAY);
  utimesSync(join(folder, FOUND_FILE), writtenAt, writtenAt);
}

/** A folder that is a clone of `slug`, as far as `originRun` says. */
function cloneOf(slug: string): string {
  const directory = temporaryDirectory("gathered-clone-");
  origins.set(directory, `https://github.com/${slug}.git`);
  return directory;
}

const idsOf = (findings: readonly TenFinding[]) => findings.map(idOf).toSorted((a, b) => a.localeCompare(b));
const SEVEN = TEN.filter(({ key }) => !FILED_AS_TODAY.includes(key));
const THREE = TEN.filter(({ key }) => FILED_AS_TODAY.includes(key));

test("HEY-609: of the ten titles, a11ign's rule gathers the seven that name a saved page and the other three are filed", async () => {
  const board = boardOf();
  await board.pass();
  assert.equal(SEVEN.length, 7);
  assert.deepEqual(board.gathered(), idsOf(SEVEN));
  assert.deepEqual(board.filedIds(), idsOf(THREE));
});

test("HEY-609: a host without the setting files all ten", async () => {
  const board = boardOf({ rules: [] });
  await board.pass();
  assert.deepEqual(board.filedIds(), idsOf(TEN));
  assert.deepEqual(board.gathered(), []);
});

test("HEY-609: a gathered finding takes no place under the cap, on that pass or a day later", async () => {
  const board = boardOf({ findings: [...SEVEN, ticketed("A11-1140")], dailyCap: 1 });
  await board.pass();
  assert.deepEqual(board.filedIds(), idsOf([ticketed("A11-1140")]));
  assert.deepEqual(board.gathered(), idsOf(SEVEN));
  board.later(DAY);
  await board.pass();
  assert.deepEqual(board.filedIds(), idsOf([ticketed("A11-1140")]));
  assert.deepEqual(board.gathered(), idsOf(SEVEN));
});

test("HEY-609: filings lists the gathered ones alone, each a group of its own with the rule's name", async () => {
  const board = boardOf({ dailyCap: 0 });
  await board.pass();
  const [status, view] = board.route("GET", "/api/filings?state=gathered");
  assert.equal(status, 200);
  const { groups } = view as FilingsView;
  assert.deepEqual(groups.map(({ id }) => id).toSorted((a, b) => a.localeCompare(b)), idsOf(SEVEN));
  assert.deepEqual(groups.map(({ members, rule, state }) => [members.length, rule, state]), SEVEN.map(() => [1, "saved page", "held"]));
});

test("HEY-609: filing_merge of the seven into a ticket files nothing and records each under it", async () => {
  const board = boardOf({ findings: SEVEN });
  await board.pass();
  assert.equal(board.route("POST", "/api/filings/merge", { ids: idsOf(SEVEN), into: "A11-900" })[0], 200);
  await board.pass();
  assert.equal(board.tracker.ticketOf("FAKE-1"), undefined);
  assert.deepEqual(board.filedIds(), idsOf(SEVEN));
  assert.deepEqual(Object.values(loadLedger(board.stateDir).filed).map(({ key }) => key), SEVEN.map(() => "A11-900"));
  assert.deepEqual((board.route("GET", "/api/filings?state=gathered")[1] as FilingsView).groups, []);
});

test("HEY-609: filing_merge of the seven into one of them files one ticket with a line for each other", async () => {
  const board = boardOf({ findings: SEVEN });
  await board.pass();
  assert.equal(board.route("POST", "/api/filings/merge", { ids: idsOf(SEVEN), into: idOf(ONE) })[0], 200);
  await board.pass();
  assert.equal(board.tracker.ticketOf("FAKE-1")?.title, ONE.title);
  assert.equal(board.tracker.ticketOf("FAKE-2"), undefined);
  assert.equal(board.description().match(/^Also found as /gm)?.length, 6);
});

test("HEY-609: a released gathered finding is filed, past the cap", async () => {
  const board = boardOf({ findings: [ONE], dailyCap: 0 });
  await board.pass();
  board.release(idOf(ONE));
  await board.pass();
  assert.deepEqual(board.filedIds(), [idOf(ONE)]);
});

test("HEY-609: it stays gathered once its run has left the queue, and is filed once the rule is removed", async () => {
  const board = boardOf({ findings: [ONE] });
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.gathered(), [idOf(ONE)]);
  board.removeRules();
  await board.pass();
  assert.deepEqual(board.filedIds(), [idOf(ONE)]);
});

/** ONE with no repository of its own, so the run's clone says which it is about. */
const UNNAMED = { run: ONE.run, title: ONE.title, description: ONE.description };

test("HEY-609: a finding that names no repository goes by its run's, and keeps it once the run has left the queue", async () => {
  const board = boardOf({ findings: [UNNAMED] });
  await board.pass();
  assert.deepEqual(board.gathered(), [idOf(ONE)]);
  board.leave();
  await board.pass();
  await board.pass();
  assert.deepEqual(board.gathered(), [idOf(ONE)]);
  assert.deepEqual(board.filedIds(), []);
});

testEach("HEY-609: a rule narrowed after its run left the queue releases the finding", [
  { name: "another repository", rule: { ...A11IGN_RULE, repository: "a11ign/screenreader-worker" } },
  { name: "another pattern", rule: { ...A11IGN_RULE, title: "nothing", description: "nothing" } },
], async ({ rule }) => {
  const board = boardOf({ findings: [UNNAMED] });
  await board.pass();
  board.leave();
  (board.settings.filing as Filing).gather = [rule];
  await board.pass();
  assert.deepEqual(board.filedIds(), [idOf(ONE)]);
});

testEach("HEY-609: the rule comes before a finding seen once and before another board's", [
  { name: "seen on one page", more: { single: "page" }, rule: A11IGN_RULE },
  { name: "about a repository that is not this board's", more: { repository: "acme/shop" }, rule: { ...A11IGN_RULE, repository: "acme/shop" } },
], async ({ more, rule }) => {
  const board = boardOf({ findings: [{ ...ONE, ...more }], rules: [rule] });
  await board.pass();
  assert.deepEqual(board.whys(), ["gathered"]);
});

test("HEY-609: an escalation finding is held for a person before any rule", async () => {
  const board = boardOf({ findings: [{ ...ONE, escalation: "access" } as TenFinding] });
  await board.pass();
  assert.deepEqual(board.whys(), ["escalation"]);
});

test("HEY-609: a finding that names a ticket is related to it, not gathered", async () => {
  const board = boardOf({ findings: [{ ...ONE, existing: "A11-900" } as TenFinding] });
  await board.pass();
  assert.deepEqual(board.whys(), []);
  assert.deepEqual(board.filedIds(), [idOf(ONE)]);
});

test("HEY-609: a gathered finding whose step has happened is dropped", async () => {
  const board = boardOf({ findings: [{ ...ONE, step: { after: "https://github.com/a/b/pull/7", needs: "merged" } } as TenFinding] });
  await board.pass();
  assert.deepEqual(board.whys(), []);
  assert.deepEqual(Object.keys(loadLedger(board.stateDir).dropped ?? {}), [idOf(ONE)]);
});

test("HEY-609: a finding whose send to another board is unconfirmed is not gathered", async () => {
  const board = boardOf({ findings: [ONE] });
  saveLedger(board.stateDir, { ...loadLedger(board.stateDir), unconfirmed: { [idOf(ONE)]: "acme/shop" } });
  await board.pass();
  assert.deepEqual(board.gathered(), []);
});

/** The board a test drives. */
type Board = ReturnType<typeof boardOf>;

const LINE = /^Found \d+ days? ago, on \d{4}-\d\d-\d\d: check first that it still happens\.\n\n/;

testEach("HEY-609: a finding's ticket says its age once it is older than staleDays", [
  { name: "3 days, the default", ageDays: 3, staleDays: undefined, isSaid: true },
  { name: "1 day, the default", ageDays: 1, staleDays: undefined, isSaid: false },
  { name: "3 days, a limit of 4", ageDays: 3, staleDays: 4, isSaid: false },
  { name: "3 days, a limit of 3, which it is not older than", ageDays: 3, staleDays: 3, isSaid: false },
], async ({ ageDays, staleDays, isSaid }) => {
  const board = boardOf({ findings: [ONE], rules: [], ageDays, staleDays });
  await board.pass();
  assert.equal(LINE.test(board.description()), isSaid);
  assert.ok(board.description().includes(ONE.description));
});

test("HEY-609: the guide's example is a11ign's rule, and it gathers the seven and none of the three", () => {
  const guide = readFileSync(new URL("../../../../docs/guide/configuration.md", import.meta.url), "utf8");
  const example = present(guide.matchAll(/```json\n([\s\S]*?)```/g).map(([, block]) => block).find((block) => block.includes("\"gather\"")), "the guide's gather example");
  const settings = parseTicketSettings({ clones: { r: "/r" }, ...(JSON.parse(example) as Guide) });
  const rules = present(settings.filing.gather, "the example's rules");
  assert.deepEqual(rules, [A11IGN_RULE]);
  const gathered = TEN.filter((each) => gatherRuleFor(rules, { ...each, repositories: [each.repository] }, (name) => name) !== undefined);
  assert.deepEqual(gathered, SEVEN);
});

const RULE = { name: "n", repository: "Acme/Shop", title: "Page 1[0-9]", description: "saved page" };
const named = (repository: string) => (repository === "shop" ? "acme/shop" : repository.toLowerCase());
const about = (over: Readonly<Record<string, unknown>>) => ({ title: "other", description: "other", repositories: ["acme/shop"], ...over });

testEach("HEY-609: a rule matches by its repository, and by its title or its description in any case", [
  { name: "the title", finding: about({ title: "page 12 is wrong" }), isMatch: true },
  { name: "the description", finding: about({ description: "the Saved Page" }), isMatch: true },
  { name: "a clone key", finding: about({ title: "page 12", repositories: ["shop"] }), isMatch: true },
  { name: "one of several repositories", finding: about({ title: "page 12", repositories: ["acme/other", "ACME/shop"] }), isMatch: true },
  { name: "another repository", finding: about({ title: "page 12", repositories: ["acme/other"] }), isMatch: false },
  { name: "neither pattern", finding: about({}), isMatch: false },
], ({ finding, isMatch }) => {
  assert.equal(gatherRuleFor([RULE], finding, named)?.name, isMatch ? "n" : undefined);
});

test("HEY-609: a rule with one pattern matches by that one alone, and a repository that names none matches nothing", () => {
  const titled = { name: "t", repository: "acme/shop", title: "page" };
  assert.equal(gatherRuleFor([titled], about({ description: "page" }), named), undefined);
  assert.equal(gatherRuleFor([titled], about({ title: "page" }), () => undefined), undefined);
});

const TRANSFER = { kind: "transfer", reason: "moved", since: NOW, configured: "a11ign/announcement-emulator", movedTo: "acme/emulator" };

testEach("HEY-609: a gathered finding of a moved repository is not filed here once its run has left the queue", [
  { name: "released", let: (board: Board) => { board.release(idOf(ONE)); } },
  { name: "the rule removed", let: (board: Board) => { board.removeRules(); } },
], async ({ let: change }) => {
  const board = boardOf({ findings: [UNNAMED] });
  board.hold({ emulator: TRANSFER });
  await board.pass();
  assert.deepEqual(board.gathered(), [idOf(ONE)]);
  board.leave();
  await board.pass();
  change(board);
  await board.pass();
  assert.deepEqual(board.whys(), ["moved"]);
  assert.match(board.reasons().join(','), /^for another board/);
  assert.deepEqual(board.filedIds(), []);
});

testEach("HEY-609: a finding that names no repository goes by the pull requests in its run's log", [
  { name: "opened", kind: "pr-opened" },
  { name: "merged", kind: "merged" },
], async ({ kind }) => {
  const board = boardOf({ findings: [UNNAMED], rules: [{ ...A11IGN_RULE, repository: "acme/pulled" }] });
  board.log({ [ONE.run]: [{ kind, url: "https://github.com/acme/pulled/pull/1" }] });
  await board.pass();
  assert.deepEqual(board.gathered(), [idOf(ONE)]);
});

test("HEY-609: gathered findings whose titles differ only in a page number are each a group of their own", async () => {
  const alike = [ONE, { run: "A11-1023", title: ONE.title.replace("18141", "18142"), description: ONE.description }];
  const board = boardOf({ findings: alike });
  await board.pass();
  const { groups } = board.route("GET", "/api/filings?state=gathered")[1] as FilingsView;
  assert.deepEqual(groups.map(({ members }) => members.length), [1, 1]);
});
