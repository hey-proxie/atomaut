// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` or file outside a temp directory is touched; the reads are the fake code host's world, and the source tree is only read (a11ign/agent-org#1674, A11-160)
/**
 * The `unread` stamp keeps a refused day from ending a streak: without it, 10-10 and 10-11 would be two days and an incident would file.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, afterEach, test } from "node:test";
import { FAILURE_LEDGER_FILE, parseFailureLedger } from "../../failures/failure-ledger.ts";
import { APPROVED_UNQUEUED_KIND, READING_ROW, type MergedPr, type OpenPr, type ReviewRead, postApprovedUnqueued } from "../../pulls/approved-unqueued-program.ts";
import { forgetActivation, seeded as seededIn, type Seed } from "../../plugins/fakes/pulls/approved-unqueued-world.test.support.ts";

const MIN = 60_000;
const NOW = Date.parse("2026-10-11T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
const REPO = "o/home";
const SRC = fileURLToPath(new URL("../..", import.meta.url));
/** The words `gh-conditional.ts` refuses a read past the tick's cap with (`BUDGET_REFUSAL` in `unpark-satisfied.ts`). */
const BUDGET_MESSAGE = "gate-budget: refused `gh api graphql` at 53/60 points";

const approvedAgo = (minutes: number): ReviewRead[] => [{ state: "APPROVED", submittedAt: ago(minutes) }];
/**
 * An approved, undrafted, unheld pull request approved 16 minutes ago and not armed: listed once it is past 15 minutes.
 */
const pr = (): OpenPr => ({
  repo: REPO, number: 7, title: "a change", isDraft: false, reviewDecision: "APPROVED", labels: [], reviews: approvedAgo(16),
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
});
/** A merged pull request approved 200 minutes before `NOW` and queued 197 minutes before it: 3 minutes approval-to-queue. */
const measured: MergedPr = { number: 1, mergedAt: ago(196), reviews: approvedAgo(200), queuedAt: [ago(197)] };

/**
 * Yesterday's comment as the reading writes it: the key line for 2026-10-10 with count 2, then the day's one row, whose last cell is `cell`.
 * @param cell the text of the row's last cell, as `readRepositoryP90` writes it (a refusal names the budget)
 */
const dayReading = (cell: string) => `<!-- approved-unqueued: 2026-10-10 count=2 -->\n### Approved pull requests left unqueued, 2026-10-10 (UTC)\n\n`
  + `| o/home | unknown | 0 of 0 | ${cell} |`;

afterEach(() => forgetActivation());
/**
 * The fake code host's world: the comments are the row's, every write lands in them, and a refused merged read is the world's `mergedWindowOf` failing for budget as the gate's cap does.
 * @param world the fixture's pull requests, comments and merged list
 */
const seeded = (world: Seed = {}) => {
  const gh = seededIn({ repo: REPO, now: NOW, readingRow: READING_ROW }, world);
  const refuseMerged = () => { gh.held.failures.set("mergedWindowOf", new Error(BUDGET_MESSAGE)); };
  const allowMerged = () => { gh.held.failures.delete("mergedWindowOf"); };
  return { ...gh, refuseMerged, allowMerged };
};

/** A private directory for the failure ledger, removed after the file's tests. */
const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });
const scratch = (): string => {
  const directory = mkdtempSync(join(tmpdir(), "approved-unqueued-budget-"));
  made.push(directory);
  return directory;
};
const ledgerIn = (directory: string) => {
  try {
    return parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"));
  } catch {
    return [];
  }
};

test("a day whose p90 read was refused is asked again by the next tick with budget: the comment is EDITED to carry the p90, and its count is unchanged", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr()], merged: [measured] });
  gh.refuseMerged();
  const first = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  assert.deepEqual([first.posted, (first as any).how, (first as any).count], [true, "created", 1]);
  assert.match(gh.comments()[0].body, /count=1 -->/);
  assert.match(gh.comments()[0].body, /\| o\/home \| unknown \| 0 of 0 \| not read \(gate-budget: refused /);

  gh.allowMerged();
  const again = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW + 2 * MIN, run: gh.run, logPath });
  assert.deepEqual([again.posted, (again as any).how, (again as any).count], [true, "edited", 1], "asked again, not `already-posted`");
  assert.equal(gh.comments().length, 1, "still one comment for the day");
  assert.match(gh.comments()[0].body, /^<!-- approved-unqueued: 2026-10-11 count=1 -->/, "the key's count is unchanged");
  assert.match(gh.comments()[0].body, /\| o\/home \| 3\.0 \| 1 of 1 \| within \|/);
  assert.doesNotMatch(gh.comments()[0].body, /gate-budget/);
});

test("twin: a day whose comment carries no refusal is `already-posted` on the next tick, and that tick reads nothing", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr()], merged: [measured] });
  postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  const before = gh.calls.length;
  const again = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW + 2 * MIN, run: gh.run, logPath });
  assert.deepEqual([again.posted, (again as any).why], [false, "already-posted"]);
  assert.deepEqual(gh.calls.slice(before).map((call) => call.op), ["keyedCommentsOf"], "only the comments are read");
  assert.deepEqual(gh.writes().filter((call) => call.op === "postRowComment").length, 1);
});

test("a day still refused when the NEXT day's tick runs is stamped `unread` in its key, and that ends its streak", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr()], comments: [{ id: 5, body: dayReading(`not read (${BUDGET_MESSAGE})`) }] });
  gh.refuseMerged();
  const result = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  assert.equal(result.incidents, 0);
  assert.deepEqual(ledgerIn(directory), []);
  assert.match(gh.comments()[0].body, /^<!-- approved-unqueued: 2026-10-10 count=unread -->/, "yesterday is stamped unread");
  assert.match(gh.comments()[0].body, /\| o\/home \| unknown \| 0 of 0 \| not read \(gate-budget: refused /, "the text is kept as it was");
  assert.match(gh.comments()[1].body, /^<!-- approved-unqueued: 2026-10-11 count=1 -->/);

  postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW + 2 * MIN, run: gh.run, logPath });
  const stamped = gh.writes().filter((call) => call.op === "editComment" && call.request.id === 5);
  assert.equal(stamped.length, 1, "yesterday is stamped once, not on every tick");
});

test("twin: the same day with NO refusal in it is not stamped, and its streak of two days files one incident", () => {
  const directory = scratch();
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const gh = seeded({ prs: [pr()], comments: [{ id: 5, body: dayReading("not read") }] });
  gh.refuseMerged();
  const result = postApprovedUnqueued({ prs: [pr()], repos: [REPO], repo: REPO, now: NOW, run: gh.run, logPath });
  assert.equal(result.incidents, 1);
  assert.equal(ledgerIn(directory)[0]?.classKey, APPROVED_UNQUEUED_KIND);
  assert.deepEqual(gh.writes().filter((call) => call.op === "editComment"), []);
  assert.match(gh.comments()[0].body, /^<!-- approved-unqueued: 2026-10-10 count=2 -->/);
});

test("the daily readers that key a comment by day are derived from the tree, and each is named with whether it has a budget-refusal path", () => {
  const files = readdirSync(SRC, { recursive: true }).map(String).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const readers = files.flatMap((file) => {
    const text = readFileSync(join(SRC, file), "utf8");
    const markers = new Set(text.matchAll(/<!-- ([a-z][a-z0-9-]*): /g).map((match) => match[1])).values().toArray();
    const writesDay = text.split("\n").some((line) => !/^\s*(\/\/|\*)/.test(line) && line.includes("-->") && /\bday\b/i.test(line));
    if (!writesDay || markers.length === 0) return [];
    const isBudgetPath = /BUDGET_REFUSAL|budgetRefusedIn|gate-budget: refused/.test(text);
    return markers.map((marker) => ({ file, marker, budgetPath: isBudgetPath }));
  });
  console.log(`daily-keyed readers (${readers.length}):\n${readers.map((row) => `  ${row.file} <!-- ${row.marker} --> budget-refusal path: ${row.budgetPath ? "yes" : "NO"}`).join("\n")}`);
  assert.ok(readers.some((row) => row.marker === "approved-unqueued" && row.budgetPath), "positive control: this reader is found, and has its path");
  assert.ok(readers.length >= 2, "more than this one reader is found, so the walk is not empty");
});
