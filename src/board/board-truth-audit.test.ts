// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `board-truth-audit.ts` reaches `gh` only through the code host's rows and `herdr` only through the reader `readBoardFacts` is given; every one this file calls is the fake code host or an injected fake, and the live read was run by hand and is pasted on the pull request (a11ign/a11ign#4043) a11ign/a11ign#4043: the board is read against reality, and every row whose state disagrees is named with the field to fix. Fixtures only: nothing here reaches GitHub or herdr.
/** The tick's own repository is the only one read for open rows, since a second declared tracker is read beside it, with its own open-list read. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CLAIM_FRESH_MS, DUPLICATE_SIMILARITY, QUESTIONS, boardTruthAudit, boardTruthTable, closesOf, readBoardFacts, similarity, wordsOf } from "./board-truth-audit.ts";
import { declaredRowsFromBody } from "../close-rows-for-merged-pr.ts";
import { boardTruthReading } from "../org-health/board-truth-and-access-readings.ts";
import { orgHealthOrders, orgHealthReadings } from "../org-health/fleet-build-readings.ts";
import { SIGNALS } from "../org-health/thresholds.ts";
import { STALL_UNTOLD_RELEASE_MS } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { forgetActivation } from "../plugins/active.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { BOARD, DAY, MINUTE, NOW, claimRecord, edged, facts, found, held, mergedPull, requestsOf, row, tracker } from "../board-truth-audit/board-truth.test.support.ts";

afterEach(() => forgetActivation());

const tableFor = (over: Parameters<typeof facts>[0]) => boardTruthTable(boardTruthAudit(facts(over)), DAY);
const minutesAgoAt = (minutesAgo: any) => new Date(NOW - minutesAgo * MINUTE).toISOString();
const secondsAgoAt = (secondsAgo: any) => new Date(NOW - secondsAgo * 1000).toISOString();
const waitOn = (state: string): any => ({ items: { "#50": { state, labels: [], resolvedAt: NOW, changedAt: NOW } } });
const epic = (body: string) => row(4425, ["epic", "out-of-release", "lane:any"], { subIssuesSummary: { total: 18, completed: 18 }, body });
const merged = (body: string) => facts({ repo: "a11ign/agent-org", openRows: [row(10, ["ready"]), row(1204, ["backlog"])], mergedPrs: [{ number: 579, body }] });
const flipped = (flag: number) => `Flip the flag of agent-org#${flag} (class a11ign#928)`;

function assertRowJudgedWhenMergeDateUnread(audit: ReturnType<typeof boardTruthAudit>, unreadable: unknown): void {
  assert.deepEqual(audit.findings.map((f) => f.number), [10], `mergedAt ${String(unreadable)} is judged`);
  assert.equal(audit.merging, 0);
}

test("emptiness control: the seeded board is found on all eight questions, so the empty results below are readings", () => {
  const roadmapped = row(517, ["ready"], { body: "the work" });
  const roadmaps: Record<number, any> = Object.fromEntries([...BOARD.openRows, roadmapped].map((r) => [r.number, { ref: `a/b#${r.number}`, items: [], parent: null }]));
  roadmaps[517] = { ref: "a/b#517", items: [{ project: "a11ign/2", value: null }], parent: { ref: "a/epic#4437", items: [{ project: "a11ign/2", value: "Self-healing org" }], parent: null } };
  const audit = boardTruthAudit(facts(({ ...BOARD, openRows: [...BOARD.openRows, roadmapped], roadmaps, liveSessions: ["ceo"] } as any)));
  assert.deepEqual([...new Set(audit.findings.map((f) => f.question))].toSorted(compareCodeUnits), Object.values(QUESTIONS).toSorted(compareCodeUnits));
  assert.deepEqual(audit.unread, []);
});

test("(1) an epic whose children are all closed is found (#2899, 13 of 13); one with a child open, one with none, and a non-epic are not", () => {
  assert.deepEqual(found({ openRows: [row(2899, ["epic"], { subIssuesSummary: { total: 13, completed: 13 } })] }, QUESTIONS.EPIC_DONE), [2899]);
  assert.deepEqual(found({ openRows: [row(3409, ["epic"], { subIssuesSummary: { total: 19, completed: 18 } })] }, QUESTIONS.EPIC_DONE), []);
  assert.deepEqual(found({ openRows: [row(1, ["epic"], { subIssuesSummary: { total: 0, completed: 0 } })] }, QUESTIONS.EPIC_DONE), []);
  assert.deepEqual(found({ openRows: [row(2, ["ready"], { subIssuesSummary: { total: 2, completed: 2 } })] }, QUESTIONS.EPIC_DONE), []);
});

test("(1b) an epic left open by a wait that is not yet true is not found (a11ign/agent-org#840, a11ign#4425); an already-true wait, a passed date, no line and an unread condition still are", () => {
  assert.deepEqual(found({ openRows: [epic("Waiting-for: closed #50")], waitFacts: waitOn("open") }, QUESTIONS.EPIC_DONE), [], "the wait still stands");
  assert.deepEqual(found({ openRows: [epic("Not-before: 2026-10-15")] }, QUESTIONS.EPIC_DONE), [], "the date is still ahead");
  assert.deepEqual(found({ openRows: [epic("Waiting-for: closed #50")], waitFacts: waitOn("closed") }, QUESTIONS.EPIC_DONE), [4425], "the wait came true, so the epic is flagged again");
  assert.deepEqual(found({ openRows: [epic("Not-before: 2026-10-07")] }, QUESTIONS.EPIC_DONE), [4425], "the date has passed");
  assert.deepEqual(found({ openRows: [epic("no wait line here")] }, QUESTIONS.EPIC_DONE), [4425], "no line at all");
  assert.deepEqual(found({ openRows: [epic("Waiting-for: closed #50")], waitFacts: null }, QUESTIONS.EPIC_DONE), [4425], "a condition nobody read is not held, so it is never silence");
  assert.deepEqual(found({ openRows: [epic("Waiting-for: closed #50")], waitFacts: { items: {} } }, QUESTIONS.EPIC_DONE), [4425], "a reference the facts do not hold is unknown, not held");
});

test("(2) an open row a merged PR closes is found; one a PR names with `Closes: none`, an unmerged-PR-free row, and a cross-repo reference are not", () => {
  assert.deepEqual(found({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #10" }] }, QUESTIONS.CLOSER_MERGED), [10]);
  assert.deepEqual(found({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes: none -- a docs change" }] }, QUESTIONS.CLOSER_MERGED), []);
  assert.deepEqual(found({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #11" }] }, QUESTIONS.CLOSER_MERGED), []);
  assert.deepEqual(found({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes other/repo#10" }] }, QUESTIONS.CLOSER_MERGED), []);
});

test("(2) a merged PR that names its row by repository closes that row of this tracker, and no row of another repository (a11ign/agent-org#1280)", () => {
  assert.deepEqual(found(merged("Closes a11ign/agent-org#1204"), QUESTIONS.CLOSER_MERGED), [1204], "agent-org#1204 is open and its PR merged: the qualified line names it");
  assert.deepEqual(found(merged("Closes A11IGN/agent-org#1204"), QUESTIONS.CLOSER_MERGED), [1204], "GitHub reads the owner and name case-insensitively");
  assert.deepEqual(found(merged("Closes #10, a11ign/agent-org#1204 and #1205"), QUESTIONS.CLOSER_MERGED), [10, 1204], "a list may mix the two forms; #1205 is open nowhere here");
  assert.deepEqual(found(merged("Closes #1204"), QUESTIONS.CLOSER_MERGED), [1204], "unqualified still means a row of the tracker the PR is read for");
  assert.deepEqual(found(merged("Closes other/repo#1204"), QUESTIONS.CLOSER_MERGED), [], "a row number in another repository never closes this tracker's row");
});

test("(2) the copied `Closes` parser reads every body as `declaredRowsFromBody` does", () => {
  const bodies = ["Closes #10", "Closes: #10, #11", "closes #10 and #11", "Closes: none -- a docs change", "Closes other/repo#10", "Closes #10, other/repo#11", "Acceptance: x\nCloses #4\nCloses #5", "", "prose Closes #10 mid-line", undefined];
  for (const body of bodies) assert.deepEqual(closesOf(body ?? null), declaredRowsFromBody(body ?? null), JSON.stringify(body));
  assert.deepEqual(closesOf("Closes: #10, #11"), [10, 11], "the pin is not vacuous: it reads two rows");
});

test("(3) a claim nobody holds is found; a live holder and a fresh claim record each keep it", () => {
  const claimed = (age: number) => row(11, ["in-progress", "session:worker-11"], { comments: [claimRecord(11, age)] });
  assert.deepEqual(found({ openRows: [claimed(600)], liveSessions: ["ceo"] }, QUESTIONS.NO_CLAIMANT), [11]);
  assert.deepEqual(found({ openRows: [claimed(600)], liveSessions: ["ceo", "worker-11"] }, QUESTIONS.NO_CLAIMANT), []);
  assert.deepEqual(found({ openRows: [claimed(10)], liveSessions: ["ceo"] }, QUESTIONS.NO_CLAIMANT), []);
  assert.deepEqual(found({ openRows: [row(11, ["in-progress"])], liveSessions: ["ceo"] }, QUESTIONS.NO_CLAIMANT), [11], "no `session:` label and no record is no claimant");
});

test("(3) the #3425 shape: `ready` carrying `no-code-left` is found, routed to its owner; the same label on an `in-progress` row is not", () => {
  const shaped = boardTruthAudit(facts({ openRows: [row(3425, ["ready", "lane:any", "no-code-left"])] })).findings;
  assert.deepEqual(shaped.map((f) => [f.number, f.question]), [[3425, QUESTIONS.NO_CLAIMANT]]);
  assert.match(shaped[0].field, /no-code-left/);
  assert.deepEqual(found({ openRows: [row(3418, ["in-progress", "session:worker-3418", "no-code-left"])], liveSessions: ["worker-3418"] }, QUESTIONS.NO_CLAIMANT), []);
  assert.deepEqual(found({ openRows: [row(3426, ["ready", "lane:any"])] }, QUESTIONS.NO_CLAIMANT), [], "a plain ready row has nothing left over");
});

test("(3) the freshness bound is the claim-stall's untold-release bound", () => {
  assert.equal(CLAIM_FRESH_MS, STALL_UNTOLD_RELEASE_MS);
});

test("(4) a parked row whose `Waiting-for:` is already true is found; one still waiting, and a `ready` row with the same line, are not", () => {
  const parked = row(12, ["parked"], { body: "Waiting-for: closed #50" });
  assert.deepEqual(found({ openRows: [parked], waitFacts: waitOn("closed") }, QUESTIONS.WAIT_TRUE), [12]);
  assert.deepEqual(found({ openRows: [parked], waitFacts: waitOn("open") }, QUESTIONS.WAIT_TRUE), []);
  assert.deepEqual(found({ openRows: [row(12, ["ready"], { body: "Waiting-for: closed #50" })], waitFacts: waitOn("closed") }, QUESTIONS.WAIT_TRUE), []);
});

test("(4) a `Not-before:` that has passed on a backlog row is found; a future one is not", () => {
  assert.deepEqual(found({ openRows: [row(15, ["backlog"], { body: "Not-before: 2026-10-07" })] }, QUESTIONS.WAIT_TRUE), [15]);
  assert.deepEqual(found({ openRows: [row(15, ["backlog"], { body: "Not-before: 2026-10-09" })] }, QUESTIONS.WAIT_TRUE), []);
  assert.deepEqual(found({ openRows: [row(15, ["backlog"], { body: "Not-before: 2026-10-08T13:00:00Z" })] }, QUESTIONS.WAIT_TRUE), []);
  assert.deepEqual(found({ openRows: [row(15, ["backlog"], { body: "Not-before: 2026-10-08T11:00:00Z" })] }, QUESTIONS.WAIT_TRUE), [15]);
});

test("(5) a row with no state label and one with two are found; one with exactly one is not", () => {
  assert.deepEqual(found({ openRows: [row(13, ["lane:any"])] }, QUESTIONS.STATE_LABEL), [13]);
  assert.deepEqual(found({ openRows: [row(16, ["backlog", "parked"])] }, QUESTIONS.STATE_LABEL), [16]);
  assert.deepEqual(found({ openRows: [row(17, ["parked", "lane:any"])] }, QUESTIONS.STATE_LABEL), []);
});

test("#4116: an open row whose closing PR merged 1 minute ago is NOT found and is counted `merging`; merged 10 minutes ago it IS found (the control), and an unreadable merge time never hides it", () => {
  const withPr = (pr: Record<string, any>) => boardTruthAudit(facts({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #10", ...pr }] }));
  const young = withPr({ mergedAt: minutesAgoAt(1) });
  assert.deepEqual(young.findings, []);
  assert.equal(young.merging, 1);
  const old = withPr({ mergedAt: minutesAgoAt(10) });
  assert.deepEqual(old.findings.map((f) => f.number), [10], "CONTROL: with the grace gone the first case is red");
  assert.equal(old.merging, 0);
  for (const unreadable of [undefined, null, "not a date"]) {
    assertRowJudgedWhenMergeDateUnread(withPr({ mergedAt: unreadable }), unreadable);
  }
  const both = boardTruthAudit(facts({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #10", mergedAt: minutesAgoAt(1) }, { number: 901, body: "Closes #10", mergedAt: minutesAgoAt(30) }] }));
  assert.deepEqual(both.findings.map((f) => f.number), [10], "a row an older merge also closes is raised, not withheld");
  assert.equal(both.merging, 0);
});

test("#4116: the grace applies to a keyed tracker's code-repository merges too, and its rows are counted in the same `merging`", () => {
  const mergedAt = new Date(NOW - MINUTE).toISOString();
  const other = { key: "agent-org", repo: "a/org", facts: facts({ openRows: [row(7, ["ready"])], mergedPrs: [{ number: 380, body: "Closes #7", mergedAt }] }) };
  const audit = boardTruthAudit(facts({ others: [other] }));
  assert.deepEqual(audit.findings, []);
  assert.equal(audit.merging, 1);
  const stale = { ...other, facts: facts({ openRows: [row(7, ["ready"])], mergedPrs: [{ number: 380, body: "Closes #7", mergedAt: new Date(NOW - 10 * MINUTE).toISOString() }] }) };
  assert.deepEqual(boardTruthAudit(facts({ others: [stale] })).findings.map((f) => `${f.key}#${f.number}`), ["agent-org#7"]);
});

test("#4116: the table says `N merging, not judged` beside the count only when N is above 0, and with 0 the output is today's", () => {
  const mergedAt = new Date(NOW - MINUTE).toISOString();
  const withMerge = tableFor({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #10", mergedAt }] });
  assert.match(withMerge, /\*\*0 disagree\*\*, 1 merging, not judged$/);
  assert.doesNotMatch(withMerge, /\| #10 \|/, "the withheld row has no line");
  const bothNotes = tableFor({ openRows: [row(10, ["ready"]), row(4047, [], { createdAt: new Date(NOW - 13_000).toISOString() })],
    mergedPrs: [{ number: 900, body: "Closes #10", mergedAt }] });
  assert.match(bothNotes, /\*\*0 disagree\*\*, 1 filing, not judged, 1 merging, not judged$/);
  const none = tableFor({ openRows: [row(10, ["ready"])], mergedPrs: [{ number: 900, body: "Closes #10" }] });
  assert.doesNotMatch(none, /merging/, "CONTROL: none withheld, nothing said");
  assert.equal(boardTruthTable({ findings: [], unread: [] }, DAY), `### Board against reality, ${DAY}\n\n**0 disagree**`, "an audit without the field prints as it did");
});

test("#4116: every merged-PR read asks for `mergedAt`, the first tracker's and the code repository's", () => {
  const seeded = tracker("a/b");
  const trackers = [{ key: "", repo: "a/b" }, { key: "agent-org", repo: "a/org", codeRepo: "a/org-code" }];
  seeded.world.pulls.set(900, mergedPull(900, "Closes #10", "2026-10-08T11:00:00Z"));
  seeded.world.reports.board.pullsByRepo.set("a/org-code", [mergedPull(380, "Closes #7", "2026-10-08T11:30:00Z")]);
  const read = readBoardFacts("a/b", { agents: () => null, now: NOW, trackers });
  const asked = requestsOf(seeded, "pullsListedIn");
  assert.deepEqual(asked.map((a) => a.repo), ["a/b", "a/org-code"], "CONTROL: both merged-PR reads were made");
  assert.ok(asked.every((a) => /(^|,)mergedAt(,|$)/.test(a.fields)));
  assert.deepEqual(read.mergedPrs, [{ number: 900, body: "Closes #10", mergedAt: "2026-10-08T11:00:00Z" }], "and the answer carries it");
  assert.deepEqual(read.others?.[0].facts?.mergedPrs, [{ number: 380, body: "Closes #7", mergedAt: "2026-10-08T11:30:00Z" }], "the code repository's too");
});

test("(5) #4048: a row with no state label created 13 s ago is NOT found and is counted as filing; the same row 10 minutes old IS found and is not", () => {
  const youngRow = row(4047, ["meta"], { createdAt: secondsAgoAt(13) });
  const young = boardTruthAudit(facts({ openRows: [youngRow] }));
  assert.deepEqual(young.findings, []);
  assert.equal(young.filing, 1);
  const oldRow = row(4047, ["meta"], { createdAt: secondsAgoAt(600) });
  const old = boardTruthAudit(facts({ openRows: [oldRow] }));
  assert.deepEqual(old.findings.map((f) => f.number), [4047]);
  assert.equal(old.filing, 0);
  const parkedRow = row(9, ["backlog", "parked"], { createdAt: secondsAgoAt(13) });
  assert.deepEqual(found({ openRows: [parkedRow] }, QUESTIONS.STATE_LABEL), [9], "two states are found at any age");
  assert.deepEqual(found({ openRows: [row(10, ["meta"])] }, QUESTIONS.STATE_LABEL), [10], "no createdAt is judged");
  assert.deepEqual(found({ openRows: [row(11, ["meta"], { createdAt: "not a date" })] }, QUESTIONS.STATE_LABEL), [11], "an unparseable one is judged");
});

test("#4048: the table says `N filing, not judged` for the excused rows, does not count them as disagreeing, and says `0 disagree` when that is all there is", () => {
  const createdAt = new Date(NOW - 13_000).toISOString();
  const only = tableFor({ openRows: [row(4047, [], { createdAt }), row(4048, ["meta"], { createdAt })] });
  assert.match(only, /\*\*0 disagree\*\*, 2 filing, not judged$/);
  const mixed = tableFor({ openRows: [row(4047, [], { createdAt }), row(13, [])] });
  assert.match(mixed, /\*\*1 disagree\*\*, 1 filing, not judged/);
  assert.doesNotMatch(mixed, /\| #4047 \|/, "the excused row has no line");
  assert.doesNotMatch(tableFor({ openRows: [row(10, ["ready"], { createdAt })] }), /filing/, "CONTROL: none excused, nothing said");
  assert.match(tableFor({ openRows: [row(4047, [], { createdAt })], closedRows: null }), /0 disagree\*\*, 1 filing, not judged -- NOT READ/);
});

test("(6) a near-duplicate of a closed row, a near-duplicate of an older open row, and `Superseded by` a completed row are found; their negatives are not", () => {
  const title = "org-health reads the board against reality every day and raises every row that disagrees";
  const closed = row(40, [], { state: "CLOSED", stateReason: "COMPLETED", title });
  assert.deepEqual(found({ openRows: [row(41, ["ready"], { title: `${title} again` })], closedRows: [closed] }, QUESTIONS.DUPLICATE), [41]);
  assert.deepEqual(found({ openRows: [row(41, ["ready"], { title: "a wholly different title about fleet provisioning and nothing else" })], closedRows: [closed] }, QUESTIONS.DUPLICATE), []);
  assert.deepEqual(found({ openRows: [row(30, ["ready"], { title }), row(31, ["ready"], { title })] }, QUESTIONS.DUPLICATE), [31], "the later of two open twins, once");
  const later = row(42, [], { state: "CLOSED", stateReason: "NOT_PLANNED", title });
  assert.deepEqual(found({ openRows: [row(41, ["ready"], { title })], closedRows: [later] }, QUESTIONS.DUPLICATE), [], "#507: a closed twin filed AFTER the open row is the duplicate, not the row of record");
  assert.deepEqual(found({ openRows: [row(41, ["ready"], { title })], closedRows: [closed] }, QUESTIONS.DUPLICATE), [41], "CONTROL: the same pair with the closed twin filed first is still found");
  assert.deepEqual(found({ openRows: [row(42, ["ready"], { title: "short title", body: "x" }), row(43, ["ready"], { title: "short title" })] }, QUESTIONS.DUPLICATE), [], "a short title says too little to match on");
  const superseded = (reason: string) => ({ openRows: [row(44, ["backlog"], { body: "Superseded by #45" })], closedRows: [row(45, [], { state: "CLOSED", stateReason: reason, title: "x" })] });
  assert.deepEqual(found(superseded("COMPLETED"), QUESTIONS.DUPLICATE), [44]);
  assert.deepEqual(found(superseded("NOT_PLANNED"), QUESTIONS.DUPLICATE), []);
});

/**
 * The adoption rows' title: one template, naming the repository each row adopts the check in. Two rows naming the same repository are twins even when one title has a word more. A title naming a repository against one naming none is compared as before. Against a closed row, only the same repository makes a twin.
 *
 * @param repository the repository the row adopts the check in
 */
const adoptionTitle = (repository: string) => `Adopt the shared changeset-required check in a11ign/${repository}: a pull request changing its releasable paths with no changeset and no no-release: line fails its gate (adoption of #4127, class fix for #4084)`;

const ADOPTION_ROWS = [[4129, "agent-org"], [4130, "screenreader-worker"], [4132, "screenreader-fleet"], [4133, "documents"], [4134, "lab"], [4135, "control"]];

test("sibling adoption rows naming different repositories are not near-duplicates (#4137)", () => {
  const siblings = ADOPTION_ROWS.map(([number, repository]) => row((number as any), ["ready"], { title: adoptionTitle((repository as any)) }));
  assert.deepEqual(found({ openRows: siblings }, QUESTIONS.DUPLICATE), [], "the real titles of #4129-#4135 are six rows, not one");
  const unnamed = ADOPTION_ROWS.map(([number]) => row((number as any), ["ready"], { title: adoptionTitle("x").replace("a11ign/x", "the repository") }));
  assert.deepEqual(found({ openRows: unnamed }, QUESTIONS.DUPLICATE), [4130, 4132, 4133, 4134, 4135]);
  const twin = row(4136, ["ready"], { title: `${adoptionTitle("screenreader-worker")} again` });
  assert.deepEqual(found({ openRows: [siblings[1], twin] }, QUESTIONS.DUPLICATE), [4136]);
  const screenreaderWorker = row(4136, ["ready"], { title: adoptionTitle("Screenreader-Worker") });
  assert.deepEqual(found({ openRows: [siblings[1], screenreaderWorker] }, QUESTIONS.DUPLICATE), [4136], "a repository name is compared lower-cased");
  const commaTitled = row(4136, ["ready"], { title: adoptionTitle("screenreader-worker").replace("a11ign/screenreader-worker:", "a11ign/screenreader-worker,") });
  assert.deepEqual(found({ openRows: [siblings[1], commaTitled] }, QUESTIONS.DUPLICATE), [4136], "a trailing `:` or `,` is not part of the name");
  const dotTitled = row(4136, ["ready"], { title: adoptionTitle("lab").replace("a11ign/lab:", "a11ign/lab.") });
  assert.deepEqual(found({ openRows: [siblings[4], dotTitled] }, QUESTIONS.DUPLICATE), [4136], "a trailing `.` is not part of the name");
  const prose = row(4137, ["ready"], { title: adoptionTitle("x").replace("a11ign/x", "the repository") });
  const labRow = row(4138, ["ready"], { title: adoptionTitle("lab") });
  assert.deepEqual(found({ openRows: [prose, labRow] }, QUESTIONS.DUPLICATE), [4138]);
  const lab = (number: number, repository: string) => row(number, ["ready"], { title: `Repair the ${repository} stability gate reading in a11ign/${repository} so that every corpus run is read once` });
  const closed = { ...lab(50, "lab"), state: "CLOSED", stateReason: "COMPLETED" };
  assert.deepEqual(found({ openRows: [lab(51, "lab")], closedRows: [closed] }, QUESTIONS.DUPLICATE), [51]);
  assert.deepEqual(found({ openRows: [lab(51, "control")], closedRows: [{ ...closed, title: lab(50, "lab").title.replace("lab stability", "control stability") }] }, QUESTIONS.DUPLICATE), [], "a11ign/lab against a11ign/control");
});

/**
 * The titles the work gate files from one template (`class-repeat.ts`), one per failure class. Two titles with the same class id are one row, and the later of two is the duplicate. A title not of this form is compared by its words alone, whether or not the other title is of it.
 *
 * @param id the failure class's name
 */
const classRepeatTitle = (id: string) => `Failure class ${id} repeated: make its guard stop it everywhere`;

test("class-repeat titles of different failure classes are not near-duplicates (agent-org#671)", () => {
  const [handReroute, mainRed] = [row(4623, ["ready"], { title: classRepeatTitle("hand-reroute") }), row(4833, ["ready"], { title: classRepeatTitle("main-red") })];
  assert.ok(similarity(wordsOf(mainRed.title), wordsOf(handReroute.title)) >= DUPLICATE_SIMILARITY, "the two real titles clear the word threshold on their own");
  assert.deepEqual(found({ openRows: [mainRed, handReroute] }, QUESTIONS.DUPLICATE), [], "#4833 and #4623 are two rows for two classes");
  assert.deepEqual(found({ openRows: [handReroute], closedRows: [{ ...mainRed, state: "CLOSED", stateReason: "COMPLETED" }] }, QUESTIONS.DUPLICATE), [], "against a closed row of another class");
  const mainRedRow = row(4834, ["ready"], { title: classRepeatTitle("main-red") });
  assert.deepEqual(found({ openRows: [mainRed, mainRedRow] }, QUESTIONS.DUPLICATE), [4834]);
  const mainRedUpper = row(4834, ["ready"], { title: classRepeatTitle("Main-Red") });
  assert.deepEqual(found({ openRows: [mainRed, mainRedUpper] }, QUESTIONS.DUPLICATE), [4834], "a class id is compared lower-cased");
  const notOfTheForm = (number: number, title: string) => row(number, ["ready"], { title });
  assert.deepEqual(found({ openRows: [mainRed, notOfTheForm(4835, "Failure class main-red has repeated: make its guard stop it everywhere")] }, QUESTIONS.DUPLICATE), [4835], "only one title carries an id: words decide");
  const plain = "Make the failure class guard stop it everywhere once the row repeated";
  assert.deepEqual(found({ openRows: [notOfTheForm(4836, plain), notOfTheForm(4837, `${plain} again`)] }, QUESTIONS.DUPLICATE), [4837], "neither title carries an id: words decide");
});

/**
 * The switch rows' titles: one template, one class, a different code row's flag each. Two rows naming the same flag are one row, and the later of two is the duplicate. A title not of this form is compared by its words alone, whether or not the other title is of it.
 *
 * @param flag the agent-org row whose flag the switch turns on
 */
const switchRowTitle = (flag: number) => `Switch on the flag of agent-org#${flag} (class a11ign#928)`;

test("switch-row titles naming different flags are not near-duplicates (agent-org#1200)", () => {
  const [switchRow, otherSwitchRow] = [row(5216, ["ready"], { title: switchRowTitle(1166) }), row(5217, ["ready"], { title: switchRowTitle(1167) })];
  assert.ok(similarity(wordsOf(switchRow.title), wordsOf(otherSwitchRow.title)) >= DUPLICATE_SIMILARITY, "the two real titles clear the word threshold on their own");
  assert.deepEqual(found({ openRows: [switchRow, otherSwitchRow] }, QUESTIONS.DUPLICATE), [], "#5216 and #5217 are two rows for two flags");
  assert.deepEqual(found({ openRows: [row(5230, ["ready"], { title: "Switch on the flag of agent-org#1180 (class main-red, a11ign#928)" }), otherSwitchRow] }, QUESTIONS.DUPLICATE), [], "a different flag under another class is still a different flag");
  assert.deepEqual(found({ openRows: [otherSwitchRow], closedRows: [{ ...switchRow, state: "CLOSED", stateReason: "COMPLETED" }] }, QUESTIONS.DUPLICATE), [], "against a closed row of another flag");
  const flagRow = row(5220, ["ready"], { title: switchRowTitle(1166) });
  assert.deepEqual(found({ openRows: [switchRow, flagRow] }, QUESTIONS.DUPLICATE), [5220]);
  const flagRowUpper = row(5220, ["ready"], { title: switchRowTitle(1166).replace("agent-org", "Agent-Org") });
  assert.deepEqual(found({ openRows: [switchRow, flagRowUpper] }, QUESTIONS.DUPLICATE), [5220], "a flag reference is compared lower-cased");
  const notOfTheForm = (number: number, title: string) => row(number, ["ready"], { title });
  const firstFlip = notOfTheForm(5240, flipped(1166));
  const secondFlip = notOfTheForm(5241, flipped(1167));
  assert.deepEqual(found({ openRows: [firstFlip, secondFlip] }, QUESTIONS.DUPLICATE), [5241], "neither title is of the form: words decide");
  assert.deepEqual(found({ openRows: [switchRow, notOfTheForm(5242, "Switch on the flag of agent-org #1167 (class a11ign#928)")] }, QUESTIONS.DUPLICATE), [5242], "only one title is of the form (its reference is not written `<repo>#<n>`): words decide");
});

/**
 * The sibling rows' titles of the agent-org stands-alone epic: one template, one function each. Of two rows naming the same function, the later is the duplicate.
 *
 * @param functionName the function the row is about, e.g. `trunk`
 */
const standsAloneTitle = (functionName: string) => `agent-org stands alone (${functionName}): the a11ign half is deleted after a clean canary`;

test("sibling rows of the agent-org stands-alone epic naming different functions are not near-duplicates (agent-org#1583)", () => {
  const trunk = row(5606, ["ready"], { title: standsAloneTitle("trunk") });
  const board = row(5608, ["ready"], { title: standsAloneTitle("board report") });
  assert.ok(similarity(wordsOf(trunk.title), wordsOf(board.title)) >= DUPLICATE_SIMILARITY, "the two real titles clear the word threshold on their own");
  assert.deepEqual(found({ openRows: [trunk, board] }, QUESTIONS.DUPLICATE), [], "#5606 and #5608 are two rows for two functions");
  assert.deepEqual(found({ openRows: [board], closedRows: [{ ...trunk, state: "CLOSED", stateReason: "COMPLETED" }] }, QUESTIONS.DUPLICATE), [], "against a closed row of another function");
});

test("sibling rows naming the same function are still one row, whatever the case of the name (agent-org#1583)", () => {
  const trunk = row(5606, ["ready"], { title: standsAloneTitle("trunk") });
  const trunkRow = row(5610, ["ready"], { title: standsAloneTitle("trunk") });
  assert.deepEqual(found({ openRows: [trunk, trunkRow] }, QUESTIONS.DUPLICATE), [5610]);
  const trunkUpper = row(5610, ["ready"], { title: standsAloneTitle("Trunk") });
  assert.deepEqual(found({ openRows: [trunk, trunkUpper] }, QUESTIONS.DUPLICATE), [5610], "a function name is compared lower-cased");
});

test("a sibling title not of the form is compared by words alone, whether or not the other title is of it (agent-org#1583)", () => {
  const board = row(5608, ["ready"], { title: standsAloneTitle("board report") });
  const notOfTheForm = (number: number, title: string) => row(number, ["ready"], { title });
  const renamedTrunk = notOfTheForm(5611, standsAloneTitle("trunk").replace("agent-org stands alone (trunk):", "agent-org stands alone trunk:"));
  assert.deepEqual(found({ openRows: [board, renamedTrunk] }, QUESTIONS.DUPLICATE), [5611], "only one title is of the form: words decide");
  const colonTrunk = notOfTheForm(5612, standsAloneTitle("trunk").replace("(trunk):", "trunk:"));
  const colonBoard = notOfTheForm(5613, standsAloneTitle("board report").replace("(board report):", "board report:"));
  assert.deepEqual(found({ openRows: [colonTrunk, colonBoard] }, QUESTIONS.DUPLICATE), [5613], "neither title is of the form: words decide");
});

/**
 * The body of a verify row, the row the pipeline files to check a build (`verify-row.ts`): it names the build by its marker and by its `Verifies:` line. The exemption is the named build's alone.
 */
const VERIFY_ROW_BODY = `## Done-when\n\n1. The reading holds.\n\nNot-before: 2026-10-11T00:00:00Z\nVerifies: #4488\n\n<!-- verify-row: build #4488 -->\n`;

test("a verify row is not a near-duplicate of the build it verifies, and an unrelated twin still is (agent-org#765)", () => {
  const buildTitle = "Make the board truth audit stop calling a pipeline row a twin of its source row";
  const build = { ...row(4488, ["ready"], { title: buildTitle }), state: "CLOSED", stateReason: "COMPLETED" };
  const verify = row(4901, ["ready"], { title: `Verify ${buildTitle}`, body: VERIFY_ROW_BODY });
  assert.ok(similarity(wordsOf(verify.title), wordsOf(build.title)) >= DUPLICATE_SIMILARITY, "the verify row's title is the build's plus one word");
  assert.deepEqual(found({ openRows: [verify], closedRows: [build] }, QUESTIONS.DUPLICATE), [], "a verify row against its closed build");
  assert.deepEqual(found({ openRows: [verify, { ...build, state: "OPEN", stateReason: undefined }] }, QUESTIONS.DUPLICATE), [], "against its build still open: either row may be the one that names the other");
  const refiledBuild = row(4950, ["ready"], { title: buildTitle });
  assert.deepEqual(found({ openRows: [{ ...verify, body: VERIFY_ROW_BODY.replaceAll("4488", "4950") }, refiledBuild] }, QUESTIONS.DUPLICATE), [], "the older row is the verifier: the later row is paired with it in neither direction");
  assert.deepEqual(found({ openRows: [{ ...verify, body: "<!-- verify-row: build #4488 -->" }], closedRows: [build] }, QUESTIONS.DUPLICATE), [], "the marker alone names the build");
  assert.deepEqual(found({ openRows: [{ ...verify, body: "Verifies: #4488" }], closedRows: [build] }, QUESTIONS.DUPLICATE), [], "the `Verifies:` line alone names the build");
  assert.deepEqual(found({ openRows: [{ ...verify, body: "" }], closedRows: [build] }, QUESTIONS.DUPLICATE), [4901], "no build named: words decide");
  assert.deepEqual(found({ openRows: [{ ...verify, body: VERIFY_ROW_BODY.replaceAll("4488", "4499") }], closedRows: [build] }, QUESTIONS.DUPLICATE), [4901], "a verify row of another build is not exempt from this one");
  const unrelated = row(4902, ["ready"], { title: `Verify ${buildTitle}` });
  assert.deepEqual(found({ openRows: [verify, unrelated] }, QUESTIONS.DUPLICATE), [4902], "two unrelated rows with similar titles still pair");
});

test("a fact that could not be read is UNREAD and never counted as agreeing", () => {
  const audit = boardTruthAudit(facts({ closedRows: null, mergedPrs: null, liveSessions: null, waitFacts: null }));
  assert.deepEqual(audit.unread.toSorted(compareCodeUnits), [QUESTIONS.CLOSER_MERGED, QUESTIONS.DUPLICATE, QUESTIONS.NO_CLAIMANT, QUESTIONS.WAIT_TRUE].toSorted(compareCodeUnits));
  const unlisted = boardTruthAudit(facts({ openRows: [row(11, ["in-progress", "session:worker-11"])], liveSessions: null }));
  assert.deepEqual(unlisted.findings, [], "no listing is not a dead holder");
});

test("the table puts the count first, names the field and the reader, and an all-agreeing board prints `0 disagree`", () => {
  const table = tableFor(({ ...BOARD, liveSessions: ["ceo"] } as any));
  const lines = table.split("\n");
  assert.match(lines[0], /2026-10-08/);
  assert.match(lines[2], /^\*\*\d+ disagree\*\*$/);
  assert.match(table, /\| #2899 \| epic-all-closed \| state \(open\) \|.*\| product-manager \|/);
  assert.match(table, /\| #3425 \| no-live-claimant \| label `no-code-left` \|/);
  const agreeing = tableFor({ openRows: [row(10, ["ready"]), row(11, ["parked"], { body: "Not-before: 2099-01-01", blockedBy: { nodes: [] } })] });
  assert.match(agreeing, /\*\*0 disagree\*\*/);
  assert.doesNotMatch(agreeing, /NOT READ/);
  const unread = tableFor({ closedRows: null });
  assert.match(unread, /0 disagree\*\* -- NOT READ, so not counted as agreeing: duplicate-or-superseded/);
});

test("org-health: a disagreeing board trips, keyed on its rows; an agreeing one is clear; an unread one is unknown; a refused one is unknown", () => {
  const thirteen = boardTruthAudit(facts({ openRows: [row(13, [])] }));
  const tripped = boardTruthReading({ audit: thirteen, day: DAY });
  assert.equal(tripped.status, "tripped");
  assert.match(tripped.discriminator ?? "", /13state-label/);
  assert.match(tripped.detail, /\*\*1 disagree\*\*/);
  const readyTen = boardTruthAudit(facts({ openRows: [row(10, ["ready"])] }));
  assert.equal(boardTruthReading({ audit: readyTen }).status, "clear");
  const noClosedRows = boardTruthAudit(facts({ closedRows: null }));
  assert.equal(boardTruthReading({ audit: noClosedRows }).status, "unknown");
  assert.equal(boardTruthReading({ audit: null }).status, "unknown");
});

test("org-health: the reading is in the tick only when asked for, and its order goes to product-manager and ceo", () => {
  const base = { now: NOW, lastMergedAt: NOW, work: null, redPrs: [], refusals: [], drift: null, since: null };
  const without = orgHealthReadings((base as any));
  assert.ok(without.every((r) => r.signal !== SIGNALS.BOARD_TRUTH));
  const thirteenAudit = boardTruthAudit(facts({ openRows: [row(13, [])] }));
  const asked = orgHealthReadings(({ ...base, boardTruth: thirteenAudit } as any));
  assert.equal(asked.find((r) => r.signal === SIGNALS.BOARD_TRUTH)?.status, "tripped");
  const orders = orgHealthOrders(asked).filter((o) => o.subject === SIGNALS.BOARD_TRUTH);
  assert.deepEqual(orders.map((o) => o.session).toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.match(orders[0].prompt, /#13/);
});

test("the reader: a failed closed-row or merged-PR read is UNREAD (null), a partial herdr listing is UNREAD, and the open rows are read with the repo named", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: 10, labels: ["ready"] });
  seeded.world.pulls.set(900, mergedPull(900, "Closes #10", "2026-10-08T11:00:00Z"));
  seeded.world.failures.set("rowsListedIn closed", new Error("HTTP 502"));
  const standing = [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }, { label: "worker-11", status: "working" }];
  const read = readBoardFacts("a/b", { agents: () => standing, now: NOW, trackers: [] });
  assert.equal(read.closedRows, null);
  assert.deepEqual(read.mergedPrs, [{ number: 900, body: "Closes #10", mergedAt: "2026-10-08T11:00:00Z" }]);
  assert.equal(read.repo, "a/b", "the tracker's own repository is what a qualified Closes is matched against (#1280)");
  assert.deepEqual(read.liveSessions, ["ceo", "orchestrator", "worker-11"]);
  assert.equal(read.waitFacts, null, "the wait facts are the tick's, so they are unread here");
  assert.deepEqual(read.openRows.map((r: any) => [r.number, r.labels]), [[10, [{ name: "ready" }]]], "CONTROL: the open row was read");
  const listings = [...requestsOf(seeded, "rowsListedIn"), ...requestsOf(seeded, "pullsListedIn")];
  assert.deepEqual(listings.map((request) => request.state), ["open", "closed", "merged"]);
  assert.ok(listings.every((request) => request.repo === "a/b"));
  assert.deepEqual(Object.keys(read.roadmaps ?? {}), ["10"], "the one `Roadmap` read is aliased by row, and its answer is read");
  assert.equal(readBoardFacts("a/b", { agents: () => [{ label: "worker-11", status: "working" }], now: NOW, trackers: [] }).liveSessions, null, "no standing pane is not a listing of the org");
  assert.equal(readBoardFacts("a/b", { agents: () => null, now: NOW, trackers: [] }).liveSessions, null);
  seeded.world.failures.set("rowsListedIn", new Error("HTTP 502"));
  assert.throws(() => readBoardFacts("a/b", { agents: () => null }), /502/);
});

test("A11-499: the audit asks no question that tells a seat to add needs:chairman; #4159's shape is no finding", () => {
  const body = "## Why\n\nBlocked-on: the chairman's session minting a fine-grained token\nNot-before: 2099-01-01T00:00:00Z";
  const audit = boardTruthAudit(facts({ openRows: [edged(4159, ["parked", "lane:any"], { body })] }));
  assert.deepEqual(audit.findings, [], "parked behind a date, so parked-without-condition does not see it, and no other question names the chairman");
  assert.equal((Object.values(QUESTIONS) as string[]).includes("parked-on-the-chairman"), false);
});
