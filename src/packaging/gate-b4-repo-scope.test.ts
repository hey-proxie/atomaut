// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `work-gate.ts` and `row-claim/file-overlap-rule.ts`, whose default readers spawn `gh`; the claim and the gate's rows read the fake code host's world, the gate's executor is handed a `run` that records its argument lists, and every per-tick read is a stub, so nothing is spawned (#3095)
/**
 * #3095: THE GATE'S B4 PRE-FILTER COMPARES A ROW WITH THE OPEN PULL REQUESTS OF EVERY DECLARED CODE REPOSITORY, AS THE CLAIM DOES.
 *
 * `row-claim` and the spawn check read `lookupOpenPrFiles`, which maps over `homeProjectDeclaration().code` (#2617). The gate read only the
 * scope's own repository, so a row overlapping a pull request in `a11ign/agent-org` was never shelved: offered every tick, refused by the
 * spawn check every tick, and counted as idle time (99 of the 346 `ready-row-unclaimed` lines of 2026-10-02 -- the daily retrospective's
 * measurement, not this file's). A gate that offers what the claim refuses produces an order per tick that cannot be delivered.
 *
 * THE POPULATION IS THE DECLARATION'S, not a list typed here: one pull request and one Ready row per declared code repository, so a third
 * repository is covered the day it is declared. POSITIVE CONTROLS, each named where it is asserted:
 *   - the population holds a KEYED repository (otherwise "for each" would be the primary alone, the defect's own blind spot);
 *   - a row overlapping nothing IS offered, so "shelved" is not what this harness says of every row;
 *   - a row overlapping a PR in the scope's OWN repository is shelved by a refusal that does not name a repository, as before.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { scopesOf } from "../work-gate/vocabulary.ts";
import { readLanes, scopeTick, pullRequestsOfOthers, unreadLanes } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { readOtherScopes } from "../work-gate.ts";
import { fileOverlapReason, lookupOpenPrFiles } from "../row-claim/file-overlap-rule.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { FakeRowPull } from "../plugins/fakes/code-host-rows.ts";
import { gateTickSource, workGateSource } from "../lib/work-gate-source.ts";

type Code = { key: string, repo: string };
const DECLARED_CODE: readonly Code[] = homeProjectDeclaration().code;
const PRIMARY = DECLARED_CODE[0];
const PRIMARY_SCOPE = scopesOf([homeProjectDeclaration()]).find((scope) => scope.key === "")!;

/**
 * The path a row and a pull request of repository `n` collide on: a slash in it, so no root-file read is needed to parse the Region.
 * @param index the position of the repository in the declaration, which numbers its file
 */
const fileOf = (index: number) => `src/collides-${index}.mjs`;
/**
 * A Region entry for that file in the repository `code`: bare for the first repository, `<key>:` otherwise.
 * @param code the declared repository the entry is for
 * @param code.key its key, empty for the primary repository
 * @param index the position of the repository in the declaration, which numbers its file
 */
const entryOf = ({ key }: Code, index: number) => (key === "" ? fileOf(index) : `${key}:${fileOf(index)}`);
const rowBody = (...entries: string[]) => `## Region\n\n\`\`\`\n${entries.join("\n")}\n\`\`\`\n\n## Acceptance\n\n\`\`\`bash\ntrue\n\`\`\`\n\n## Open-check\n\n\`\`\`\ntrue\n\`\`\`\n`;
const READY_ROW_BASE = 9000;
const PR_BASE = 700;
const readyRow = (number: number, ...entries: string[]) => ({ number, title: `row ${number}`, labels: [{ name: "ready" }], body: rowBody(...entries) });
const openPr = (number: number, files: string[]) => ({ number, isDraft: false, headRefOid: "abc", statusCheckRollup: [], author: { login: "a11ign-ai-workers" },
  comments: [], labels: [], body: "", files: files.map((path) => ({ path })), changedFiles: files.length });

/** What each declared repository's open pull requests are (number and the files each changes), or `Error` when the list cannot be read; absent is an empty list. */
type PrsByRepo = Record<string, { number: number; files: string[] }[] | Error>;

afterEach(() => forgetActivation());

/** A fake of the per-tick reads, deliberately partial: the real ones return more fields than these tests read. */
type Readings = NonNullable<NonNullable<Parameters<typeof scopeTick>[1]>["readings"]>;
const NO_READINGS = { code: (prs: unknown[]) => ({ prs, required: null, baseTip: null, unarmed: null }),
  tracker: () => ({ claimedComments: [], epics: [], closedRows: [], closings: null }) } as unknown as Readings;

type Order = { cause: string, discriminator: string };

const offered = (orders: unknown[], row: number) => (orders as Order[]).some((o) => o.cause === "ready-row-unclaimed" && o.discriminator === String(row));

/**
 * What the CLAIM says of the row: `fileOverlapReason` over every declared repository's pull requests, as `row-claim` reads them.
 * @param row the Ready row, whose Region names the files it changes
 */
function claimReason(row: ReturnType<typeof readyRow>) {
  const others = lookupOpenPrFiles({ run: noGh, log: () => {} });
  const mine = declaredRegionFiles(row.body, { rootFiles: new Set() });
  assert.ok(others !== null && mine !== null, "the claim's own reads must succeed for its verdict to be a comparison");
  return fileOverlapReason(mine, others, { rowNumber: row.number }).reason;
}

const noGh = (args: string[]): string => { throw new Error(`the claim reads the fake code host's world: no gh is run for ${args.join(" ")}`); };

/** One row and one pull request per declared repository, row `i` naming exactly the file PR `i` touches. */
function population() {
  const rows = DECLARED_CODE.map((code, i) => readyRow(READY_ROW_BASE + i, entryOf(code, i)));
  const prs: PrsByRepo = Object.fromEntries(DECLARED_CODE.map((code, i) => [code.repo, [{ number: PR_BASE + i, files: [fileOf(i)] }]]));
  return { rows, prs };
}

/** The primary's tick and the other scopes it was composed with, as `primaryTick` returns them. */
type PrimaryTick = ReturnType<typeof primaryTick>;

/**
 * The row of declared repository `index` overlaps its pull request, so the gate shelves it with the reason the rule gives, and does not offer it.
 *
 * @param args the named fields of the step
 * @param args.tick the primary's tick, whose `blocked` and `orders` are read
 * @param args.row the Ready row whose Region names the file of repository `index`
 * @param args.row.number the Ready row's number
 * @param args.code the declared repository the row overlaps
 * @param args.index the position of that repository in the declaration
 */
function assertOverlapShelved({ tick, row, code, index }: { tick: PrimaryTick["tick"]; row: { number: number }; code: Code; index: number }): void {
  const shelved = tick.blocked.find((b: { number: number }) => b.number === row.number);
  assert.ok(shelved, `row ${row.number} overlaps PR ${PR_BASE + index} in ${code.repo} and must be shelved`);
  assert.equal(offered(tick.orders, row.number), false, `and not offered as ready-row-unclaimed (${code.repo})`);
  const expected = fileOverlapReason([entryOf(code, index)], [{ number: PR_BASE + index, files: [fileOf(index)], changedFiles: 1,
    ...(code.key === "" ? {} : { repo: code.repo, repoKey: code.key }) }], { rowNumber: row.number }).reason;
  assert.equal(shelved.reason, expected, `the gate's reason is the rule's own, naming ${code.key === "" ? "#N" : `#N in ${code.repo}`}`);
}

/**
 * With the pull-request list of `code` unreadable, its row is offered, the refusal names that repository, and the rows of the others stay shelved.
 *
 * @param args the named fields of the step
 * @param args.rows the Ready rows, each with its number and body
 * @param args.prs each declared repository's open pull requests
 * @param args.code the keyed declared repository whose list is unreadable
 * @param args.index the position of that repository in the declaration
 */
function assertUnreadableRepoFailsOpen({ rows, prs, code, index }: { rows: { number: number; body: string }[]; prs: PrsByRepo; code: Code; index: number }): void {
  const run = fakeWorld(rows, { ...prs, [code.repo]: new Error(`HTTP 502 reading ${code.repo}`) });
  const { tick, others } = primaryTick(run);
  assert.equal(offered(tick.orders, rows[index].number), true, `the gate fails open: with ${code.repo} unreadable, row ${rows[index].number} is offered and the claim decides`);
  assertRefusalNamesRepo(others, code);
  assertIntactRowsShelved({ tick, rows, code });
}

/**
 * The refusal of the other scopes' ticks names the repository whose pull-request list could not be read.
 *
 * @param others the other scopes, each with the lanes read for it
 * @param code the declared repository whose list is unreadable
 */
function assertRefusalNamesRepo(others: PrimaryTick["others"], code: Code): void {
  const ticks = others.map(({ scope, read }) => scopeTick(scope, { drain: false, read, readings: NO_READINGS }));
  const refused = unreadLanes({ prs: [], readyRows: [], others: ticks });
  assert.ok(refused.some((line) => line.includes(code.repo)), `and the refusal names the repository: ${JSON.stringify(refused)}`);
}

/**
 * Every row whose repository IS readable is still shelved while `code` is unreadable.
 *
 * @param args the named fields of the step
 * @param args.tick the primary's tick, whose `blocked` is read
 * @param args.rows the Ready rows, one per declared repository
 * @param args.code the declared repository whose list is unreadable
 */
function assertIntactRowsShelved({ tick, rows, code }: { tick: PrimaryTick["tick"]; rows: { number: number }[]; code: Code }): void {
  const intact = DECLARED_CODE.map((c, j) => ({ c, j })).filter(({ c }) => c.repo !== code.repo);
  for (const { j } of intact) {
    assert.ok(tick.blocked.some((b: { number: number }) => b.number === rows[j].number), `POSITIVE CONTROL: row ${rows[j].number}, whose repository IS readable, is still shelved`);
  }
}

/**
 * THE PRIMARY'S TICK, composed as `main` composes it: its own lanes, the OTHER scopes' lanes read once, and their pull requests as siblings.
 * @param run the fake world's `run`, which answers the gate's reads
 */
function primaryTick(run: ReturnType<typeof fakeWorld>) {
  const others = readOtherScopes(run);
  const lanes = { ...readLanes(PRIMARY_SCOPE, run), siblingPrs: pullRequestsOfOthers(others) };
  return { tick: scopeTick(PRIMARY_SCOPE, { drain: false, read: lanes, readings: NO_READINGS }), others };
}

/**
 * The world the claim AND the gate read: one table of pull requests per declared repository, laid in the fake code host (the first repository's are the world's own pull requests, another's are `rules.otherRepos`),
 * and the Ready rows in the tracker's. The CLAIM's reader asks the code host (`openPullsWithFilesOf`); the gate's own executor still reads the open list through the `run` it is handed, which answers the list of the
 * repository it was aimed at from the same table (the code host's stand-in for the list's arguments, which the call records) and cannot be shown a different world.
 * @param rows the Ready rows, each with its number and body, laid in the tracker
 * @param prs each declared repository's open pull requests, or an Error where its list cannot be read
 */
function fakeWorld(rows: { number: number; body: string }[], prs: PrsByRepo) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = PRIMARY.repo;
  for (const row of rows) world.rows.set(row.number, { number: row.number, title: `row ${row.number}`, body: row.body, state: "OPEN", labels: ["ready"], createdAt: "2026-10-01T00:00:00Z", closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null });
  for (const [repo, listed] of Object.entries(prs)) {
    if (listed instanceof Error) { world.rules.listRefused.set(repo, listed); continue; }
    layPullsOf(world, repo, listed);
  }
  substituteCodeHost(host);
  const calls: { args: string[]; repo: string | undefined }[] = [];
  const run = (args: string[], aimed?: string) => {
    calls.push({ args, repo: aimed });
    const repo = aimed ?? PRIMARY.repo;
    if (args[0] === "fake-open-pull-list") return openPullListJson(prs, repo);
    return "[]";
  };
  return Object.assign(run, { host, calls });
}

/**
 * Lays the open pull requests of `repo` in the fake world: the world's own table for the primary, `rules.otherRepos` for another.
 * @param world the fake code host's rows world
 * @param repo the declared repository the pull requests are in
 * @param listed the pull requests the list of `repo` answers
 */
function layPullsOf(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], repo: string, listed: { number: number; files: string[] }[]): void {
  const held = repo === PRIMARY.repo ? world.pulls : world.rules.otherRepos.set(repo, new Map()).get(repo)!;
  for (const pr of listed) {
    held.set(pr.number, { number: pr.number, body: "", headRefName: `agent/pr-${pr.number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [], author: "a11ign-ai-workers", files: pr.files } satisfies FakeRowPull);
  }
}

/**
 * What the fake open-pull list answers for `repo`: its pull requests as the list prints them, or a throw when that list is refused.
 *
 * @param prs each declared repository's open pull requests, or an Error where its list cannot be read
 * @param repo the repository the list was aimed at
 */
function openPullListJson(prs: PrsByRepo, repo: string): string {
  const answer = prs[repo] ?? [];
  if (answer instanceof Error) throw answer;
  return JSON.stringify(answer.map((pr) => openPr(pr.number, pr.files)));
}

test("the population is the declaration's, and POSITIVE CONTROL: it holds a repository besides the primary's", () => {
  assert.ok(DECLARED_CODE.length >= 2, "with one declared repository 'every declared repository' is the scope's own, and this file would prove nothing");
  assert.ok(DECLARED_CODE.some((code) => code.key !== ""), "a KEYED repository is the pair the gate was blind to");
});

test("DONE-WHEN 1: a row overlapping a pull request in ANY declared repository is shelved, with the reason `fileOverlapReason` gives", () => {
  const { rows, prs } = population();
  const run = fakeWorld(rows, prs);
  const { tick } = primaryTick(run);
  for (const [index, code] of DECLARED_CODE.entries()) {
    assertOverlapShelved({ tick, row: rows[index], code, index });
  }
});

test("DONE-WHEN 2: the gate's B4 answer and the claim's agree, row by row, over the whole population", () => {
  const { rows, prs } = population();
  const run = fakeWorld(rows, prs);
  const { tick } = primaryTick(run);
  const pairs = rows.map((row) => ({ row: row.number,
    gate: tick.blocked.find((b: { number: number }) => b.number === row.number)?.reason ?? null, claim: claimReason(row) }));
  assert.ok(pairs.length >= 2 && pairs.every((p) => p.claim !== null), "POSITIVE CONTROL: the claim refuses EVERY row of this population, so agreement is not two nulls");
  assert.deepEqual(pairs.map((p) => p.gate), pairs.map((p) => p.claim), "one verdict per row, whichever repository its pull request is in");
});

test("POSITIVE CONTROL: a row overlapping no pull request in any declared repository IS still offered", () => {
  const { rows, prs } = population();
  const clear = readyRow(READY_ROW_BASE + 99, "src/collides-nothing.mjs");
  const { tick } = primaryTick(fakeWorld([...rows, clear], prs));
  assert.equal(offered(tick.orders, clear.number), true, "the harness can offer a row, so 'shelved' above is the filter's doing");
  assert.equal(tick.blocked.some((b: { number: number }) => b.number === clear.number), false);
});

test("POSITIVE CONTROL: a row overlapping a pull request in the SCOPE'S OWN repository is shelved exactly as before", () => {
  const { rows, prs } = population();
  const { tick } = primaryTick(fakeWorld(rows, prs));
  const own = tick.blocked.find((b: { number: number }) => b.number === rows[0].number);
  assert.match(own!.reason, new RegExp(`overlaps #${PR_BASE}, which already touches`), "the first repository's PR is named by its bare number");
  assert.doesNotMatch(own!.reason, / in [\w.-]+\/[\w.-]+/, "and names no repository, which is what every refusal said before a second one was declared");
});

test("DONE-WHEN 4: a declared repository whose pull-request list cannot be read does NOT shelve, and the tick says WHICH repository", () => {
  const { rows, prs } = population();
  const keyed = DECLARED_CODE.map((code, index) => ({ code, index })).filter(({ code }) => code.key !== "");
  for (const { code, index } of keyed) {
    assertUnreadableRepoFailsOpen({ rows, prs, code, index });
  }
  assert.ok(keyed.length > 0, "POSITIVE CONTROL for the loop above: it ran over at least one keyed repository");
});

test("the PRIMARY's own tick (`main`, which `scopeTick` does not run) reads the same siblings, and reads each other scope ONCE", () => {
  const source = workGateSource();
  const main = gateTickSource(source);
  assert.ok(main.length > 0, "POSITIVE CONTROL: `main` was found, so the two matches below are searches of it");
  assert.match(main, /comparablePrFiles\(\[\.\.\.openPrs, \.\.\.pullRequestsOfOthers\(otherScopes\)\]\)/, "main's B4 list holds the other repositories' pull requests");
  assert.match(main, /otherScopeTicks\(\{ drain, home: homeRowsOf\(allOpen\) \}, otherScopes, openPrs\)/, "and the other scopes are ticked from the lanes it already read");
  assert.equal((main.match(/readLanesAfterOutageCheck\(/g) ?? []).length, 1, "which are read exactly once");
  assert.doesNotMatch(main, /readOtherScopes\(/, "and not a second time on their own");
});
