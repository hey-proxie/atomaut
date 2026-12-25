// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the claim and the filing run on the FAKE code host (the filing is handed a `run` that refuses to run anything); nothing here reaches the network (#4603)
/**
 * #4603: THE SWEEP PROTOCOL -- a declared freeze window for a repo-wide mechanical change, a 60-minute CI box that releases the lock on overrun, and follow-ups filed only
 * after the merge (lock-gridlock fix 2 of 4, epic #4437). The incident: a11ign#4389 (110 `.mjs` renamed) opened a 100-file pull request with red CI and its holder then filed
 * follow-up rows while 28 ready rows were shelved behind it.
 *
 * POSITIVE CONTROLS, NAMED: every emptiness below is read against a refusal in the SAME test that differs in ONE fact -- a claim on a Region that shares no file, a sweep at 59
 * minutes beside the one at 61, a session that does not hold the sweep beside the one that does, a row that is not a sweep beside the one that is.
 *
 * THE CLAIM IS THE REAL ONE: `sessionEligibilityReason` over the fake code host's rows (A11-160, step 9: the sweep's reads and the row writes are the code host's), so the wiring in `row-claim.ts` is what is under test, not only the pure rule. Times there are relative to
 * the real clock with minutes to spare either side of every threshold; the exact boundaries are pinned on the pure `sweepWindowState`, whose clock is an argument.
 * The host file is set before the tool is imported with `await import`, so the acceptance command runs as written.
 * The argument list of the REST listing is held by plugins/github/rows/misc-rows.test.ts.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { noProgram, seedFiledRow } from "../packaging/fixtures/filing-world.test.support.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowPull } from "../plugins/fakes/code-host-rows.ts";
import type { CapturedRun, FileThroughInput, RunOnce } from "./sweep-window.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "sweep-window-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
/** The state directory is named in the host file so the overrun's ledger line lands in the scratch directory, never the host's own. */
const STATE_DIR = join(SCRATCH, "state");
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), stateDir: STATE_DIR, primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
for (const directory of ["packages", "scripts", "docs", ".github", ".claude"]) {
  mkdirSync(join(PROJECT, directory), { recursive: true });
  writeFileSync(join(PROJECT, directory, "tracked"), "");
}
process.chdir(PROJECT);
const { standInRootListing } = await import("../region-paths/root-file-reading.ts");
standInRootListing(() => "");
const { standInTrackedListing } = await import("../specs/region-paths.ts");
/** What `git ls-files` listed when the fixture's files were added: every file of the project. */
const TRACKED = readdirSync(PROJECT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(PROJECT, join(entry.parentPath, entry.name))).join("\n");
standInTrackedListing(() => TRACKED);

const {
  OVERRUN_ADVICE, OVERRUN_MARKER, STALLED_MARKER, SWEEP_CI_BOX_MINUTES, SWEEP_OVERRUN_KIND, SWEEP_PR_OPEN_MINUTES,
  readSweepWindows, reportSweepWindows, sweepFilingReason, sweepFreezeReason, sweepMinutesLeft, sweepWindowState,
} = await import("./sweep-window.ts");
const { reportB4, sessionEligibilityReason } = await import("../row-claim.ts");
const { createIssue } = await import("../row-file/roadmap-and-milestone-checks.ts");
const { FAILURE_LEDGER_FILE, SWEEP_WINDOW_RELEASED_KIND } = await import("../failures/failure-ledger.ts");

const MIN = 60_000;
const TRACKER = "a11ign/a11ign";
const AGENT_ORG = { key: "agent-org", repo: "a11ign/agent-org" };
const SWEEP = 4389;
const ASKER = 5000;
const NOW = Date.UTC(2026, 9, 9, 18, 0, 0);


/**
 * Checks one sweep at `minutes` after its claim or its pull request opened.
 * @param minutes the minutes the check is made after
 */
const sweepAtMinutes = (minutes: number) => ({ number: SWEEP, session: "worker-4389", files: ["atomaut:src/"], claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - minutes * MIN, reported: { stalled: false, overrun: false } });

/** Moved out of its test: it reads only the constants of this file. */
const readWindows = () => readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] });

/**
 * Checks one sweep at `minutes` after its claim or its pull request opened.
 * @param minutes the minutes the check is made after
 */
const minutesLeftAt = (minutes: number) => sweepMinutesLeft({ claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - minutes * MIN, now: NOW });

/**
 * The state of a sweep whose pull request never opened, `minutes` after its claim.
 * @param minutes how many minutes after the claim the check is made
 */
const unclaimedStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - minutes * MIN, prOpenedAt: null, now: NOW });

/**
 * The state of a sweep whose pull request opened 120 minutes after its claim, checked `minutes` after it opened.
 * @param minutes how many minutes after the pull request opened the check is made
 */
const sweepStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - minutes * MIN, now: NOW });

/**
 * Checks one sweep at `minutes` after its claim or its pull request opened.
 * @param minutes the minutes the check is made after
 */
const unopenedStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - minutes * MIN, prOpenedAt: null, now: NOW });

/**
 * Checks one sweep at `minutes` after its claim or its pull request opened.
 * @param minutes the minutes the check is made after
 */
const freezeReasonAt = (minutes: number) => sweepFreezeReason({ myFiles: ["atomaut:src/b.ts"], issueNumber: ASKER, sweeps: [sweepAtMinutes(minutes)], now: NOW });

/**
 * What the sweep report says to the asker, as one text, with the sweeps the report is given (none by default).
 * @param sweeps the sweep windows the report reads, or none
 */
const reportB4Text = (sweeps?: () => ReturnType<typeof readSweepWindows>) => {
  const out: string[] = [];
  reportB4(ASKER, { write: (t: string) => { out.push(t); }, mine: () => ["atomaut:src/b.ts"], others: () => [], claimed: () => [], repo: TRACKER, ...(sweeps === undefined ? {} : { sweeps }) });
  return out.join("");
};

test("the constants are the numbers the row fixes", () => {
  assert.equal(SWEEP_CI_BOX_MINUTES, 60);
  assert.equal(SWEEP_PR_OPEN_MINUTES, 15);
});

test("a sweep sweepStateAt 59 minutes of CI is OPEN, and 61 is OVERRUN; the box is spent only STRICTLY past 60", () => {
  assert.equal(sweepStateAt(59), "open");
  assert.equal(sweepStateAt(60), "open", "sweepStateAt exactly 60 the holder still has the box");
  assert.equal(sweepStateAt(61), "overrun");
});

test("a sweep with no pull request unclaimedStateAt 15 minutes is STALLED, and unclaimedStateAt 14 it is still open", () => {
  assert.equal(unclaimedStateAt(14), "open");
  assert.equal(unclaimedStateAt(15), "stalled");
  assert.equal(sweepWindowState({ claimedAt: NOW - 15 * MIN, prOpenedAt: NOW - 1 * MIN, now: NOW }), "open", "control: the same claim with a pull request is not stalled");
});

test("a sweep that never opens a pull request is still released: its box runs from the moment the pull request was due", () => {
  assert.equal(unopenedStateAt(75), "stalled", "15 + 60 minutes is the last minute of the box");
  assert.equal(unopenedStateAt(76), "overrun");
});

test("minutes minutesLeftAt count down to the release and never read 0 while the window still holds", () => {
  assert.equal(minutesLeftAt(0), 60);
  assert.equal(minutesLeftAt(59), 1);
  assert.equal(minutesLeftAt(59.5), 1, "30 seconds minutesLeftAt rounds UP to a minute");
  assert.equal(minutesLeftAt(61), 0);
});


const rowBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n\nSweep: one rename, or concurrent edits conflict\n`;
const plainBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n`;
const listed = (body: string) => ({
  number: SWEEP, labels: [{ name: "in-progress" }, { name: "session:worker-4389" }], body, blockedBy: { nodes: [] },
});
/**
 * A claim record comment, posted `minutesAgo` minutes before now by `session`. A sweep's window starts at its claim record, so a sweep with no claim record has no start.
 * @param minutesAgo how long before now the claim was made, in minutes
 */
const claimRecord = (minutesAgo: number) => ({
  body: `<!-- row-claim: claim record -->\n**Claim record** -- claimed by \`worker-4389\`.`, createdAt: new Date(Date.now() - minutesAgo * MIN).toISOString(), author: { login: "a11ign-ai-workers" },
});
const sweepPr = (minutesAgo: number) => ({
  number: 529, changedFiles: 1, headRefName: "agent/rename-4389", body: `Closes ${TRACKER}#${SWEEP}`, created_at: new Date(Date.now() - minutesAgo * MIN).toISOString(),
  files: [{ path: "src/a.ts" }], labels: [],
});

afterEach(() => forgetActivation());

/**
 * The pull request the world holds for what the sweep's pull request is: open, naming the row it closes, with the files it changes.
 * @param pr the sweep's pull request, as `sweepPr` makes it
 */
const pullOf = (pr: ReturnType<typeof sweepPr>) => ({ number: pr.number, body: pr.body, headRefName: pr.headRefName, labels: [] as string[], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: pr.created_at,
  comments: [] as string[], files: pr.files.map((file) => file.path) });

const claimFor = () => sessionEligibilityReason(ASKER, "worker-5000", { repo: TRACKER, repos: [AGENT_ORG] });
/** The failure ledger keeps one line per overrun, so the same ref is recorded once. */
const ledger = () => { try { return readFileSync(join(STATE_DIR, FAILURE_LEDGER_FILE), "utf8"); } catch { return ""; } };

const sweepRow = listed(rowBody("atomaut:src/"));


test("(1) a claim INSIDE a declared window is refused, naming the sweep row and the minutes left -- though the sweep's pull request touches none of the asker's files", () => {
  claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)], prs: [sweepPr(30)] });
  const reason = claimFor() ?? "";
  assert.match(reason, /overlaps the Region of #4389, a declared SWEEP/);
  assert.match(reason, /30 minutes left/);
  assert.match(reason, /merge or stand down/);
});

test("(1) CONTROL: the same sweep, a claim on a Region that shares no file with it, is not refused", () => {
  claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)], prs: [sweepPr(30)], asker: ["atomaut:docs/other.md"] });
  assert.equal(claimFor(), null);
});

test("(1) CONTROL: the same Region held by a row that DECLARES NO SWEEP is not frozen by this rule (only B4's, which a pull request that misses the file does not trigger)", () => {
  claimWorld({ sweeps: [listed(plainBody("atomaut:src/"))], comments: [claimRecord(90)], prs: [sweepPr(30)] });
  assert.equal(claimFor(), null);
});

test("(1) a sweep at 59 minutes of CI still refuses", () => {
  claimWorld({ sweeps: [sweepRow], comments: [claimRecord(120)], prs: [sweepPr(59)] });
  assert.match(claimFor() ?? "", /#4389, a declared SWEEP/);
});

test("(1) `check` predicts the claim: the same refusal through `reportB4`, and it writes nothing", () => {
  const { written } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)], prs: [sweepPr(30)] });
  assert.match(reportB4Text(readWindows), /B4 REFUSES THIS CLAIM: overlaps the Region of #4389, a declared SWEEP/);
  assert.deepEqual(written.all, [], "check is readWindows-only");
  assert.match(reportB4Text(() => null), /B4 REFUSES THIS CLAIM: .*INCONCLUSIVE/, "an unread sweep list is said, never silence");
  assert.match(reportB4Text(() => []), /no row already claimed holds any file/, "control: the same check with no sweep claimed is clear");
  assert.match(reportB4Text(), /no row already claimed holds any file/, "and a check that injects `claimed` reads no sweep of its own, so it never reaches the code host");
});

test("(1) a sweep that could not be read refuses as INCONCLUSIVE, never as clear", () => {
  claimWorld({ sweeps: [sweepRow], comments: [] });
  assert.match(claimFor() ?? "", /INCONCLUSIVE/);
});


test("(2) a sweep that OVERRAN is RELEASED: the claim is no longer refused, the overrun is recorded ONCE and the holder is told to revert or split", () => {
  const { written } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(200)], prs: [sweepPr(61)] });
  assert.equal(claimFor(), null, "past the box the freeze stops refusing");
  assert.equal(ledger().split("\n").filter((line) => line.startsWith(`${SWEEP_WINDOW_RELEASED_KIND}\t`)).length, 1, `the overrun is on the ledger once:\n${ledger()}`);
  assert.match(ledger(), new RegExp(String.raw`${SWEEP_WINDOW_RELEASED_KIND}\t\d+\t${TRACKER}#${SWEEP}\n`));
  assert.equal(ledger().split("\n").filter((line) => line.startsWith(`${SWEEP_OVERRUN_KIND}\t`)).length, 0, "a released overrun is no sweep-overrun line (agent-org#1314)");
  assert.equal(written.all.length, 1, "and told once");
  assert.match(written.all[0], new RegExp(OVERRUN_ADVICE));
  assert.match(written.all[0], /revert or split; do not hold the lock/);

  const second = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(200), { body: `${OVERRUN_MARKER}\nnotice`, createdAt: new Date().toISOString() }], prs: [sweepPr(61)] });
  assert.equal(claimFor(), null);
  assert.deepEqual(second.written.all, [], "the marker on the row keeps the notice to one");
  assert.equal(ledger().split("\n").filter((line) => line.startsWith(`${SWEEP_WINDOW_RELEASED_KIND}\t`)).length, 1, "still one line");
});

test("(2) the pure rule agrees: the same sweepRow refuses at 59 minutes and releases at 61", () => {
  assert.match(freezeReasonAt(59) ?? "", /1 minute left/);
  assert.equal(freezeReasonAt(61), null);
});


test("(3) a sweep with NO pull request 15 minutes after its claim is reported as stalled on the row, once, and its freeze still holds", () => {
  const { written } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(16)], prs: [] });
  assert.match(claimFor() ?? "", /#4389, a declared SWEEP .*freeze window is stalled/);
  assert.equal(written.all.length, 1);
  assert.match(written.all[0], /STALLED/);
  const again = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(16), { body: `${STALLED_MARKER}\nx`, createdAt: new Date().toISOString() }], prs: [] });
  assert.match(claimFor() ?? "", /stalled/);
  assert.deepEqual(again.written.all, [], "reported once");
});

test("(3) CONTROL: at 14 minutes with no pull request the sweep is open and nothing is reported", () => {
  const { written } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(14)], prs: [] });
  assert.match(claimFor() ?? "", /freeze window is open/);
  assert.deepEqual(written.all, []);
});

test("(3) a report that cannot be written is one stderr line and never stops the claim that asked", () => {
  const lines: string[] = [];
  const sweep = { number: SWEEP, session: null, files: ["atomaut:src/"], claimedAt: NOW - 20 * MIN, prOpenedAt: null, reported: { stalled: false, overrun: false } };
  reportSweepWindows([sweep], { now: NOW, io: { comment: () => { throw new Error("HTTP 502"); }, report: (line: string) => { lines.push(line); } } });
  assert.match(lines.join("\n"), /could not report #4389 stalled \(HTTP 502\)/);
});


const sweepsAt = (minutes: number | null) => [{ number: SWEEP, session: "worker-4389", files: ["atomaut:src/"], claimedAt: NOW - 120 * MIN, prOpenedAt: minutes === null ? null : NOW - minutes * MIN, reported: { stalled: false, overrun: false } }];

test("(4) the pure filing rule refuses the sweep's holder a row overlapping the sweep's Region, naming the sweep row; another session, and a disjoint Region, file", () => {
  const filing = (session: string, region: string, minutes: number | null = 30) => sweepFilingReason({ session, body: plainBody(region), sweeps: sweepsAt(minutes), now: NOW });
  assert.match(filing("worker-4389", "atomaut:src/follow-up.ts") ?? "", /worker-4389 holds #4389, a claimed SWEEP/);
  assert.equal(filing("worker-9999", "atomaut:src/follow-up.ts"), null, "control: a session that does not hold the sweep");
  assert.equal(filing("worker-4389", "atomaut:docs/note.md"), null, "control: a Region outside the sweep's");
  assert.equal(filing("worker-4389", "atomaut:src/follow-up.ts", 61), null, "an overrun releases the holder: `revert or split` needs rows filed");
  assert.equal(sweepFilingReason({ session: "worker-4389", body: plainBody("atomaut:src/follow-up.ts"), sweeps: [], now: NOW }), null, "control: after the merge the row is no longer claimed, so nothing is read");
});

const FILING_BODY = (region: string) => `${plainBody(region)}\n## Acceptance\n\n\`\`\`\nnpx tsx --test x\n\`\`\`\n\n## Open-check\n\n\`\`\`\ngh issue view 735 --json state\n\`\`\`\n`;

function fileThroughCreateIssue({ session, region, prMinutesAgo }: FileThroughInput) {
  const created: string[][] = [];
  const { result: code, stderr } = runCapturingStderr(() => {
    const body = FILING_BODY(region);
    filingWorld(prMinutesAgo, `${body}\nFiled-by: ${session}\n`);
    return createIssue(["--title", "a follow-up", "--body", body, `--session=${session}`, "--milestone", "CI reset"], {
      spawnGh: (argv) => { created.push(argv); return "https://github.com/a11ign/a11ign/issues/900"; },
      run: noProgram, loadLanesConfig: () => ({ lanes: [] }),
      ensureLabels: () => {}, fetchBoardStatus: () => "Backlog", fetchLabels: () => ({ number: 900, title: "", labels: ["backlog", "lane:any"] }),
      moveStatus: () => ({ moved: true as const }),
    });
  });
  return { code, created, stderr };
}

function runCapturingStderr<T>(run: RunOnce<T>): CapturedRun<T> {
  const capture = captureStderr();
  try {
    return { result: run(), stderr: capture.text() };
  } finally {
    capture.restore();
  }
}

function captureStderr() {
  let stderr = "";
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string) => { stderr += chunk; return true; }) as typeof process.stderr.write;
  return { text: () => stderr, restore: () => { process.stderr.write = original; } };
}

/**
 * The fake code host a whole filing runs on, with the sweep held by `worker-4389` and its pull request opened `prMinutesAgo` ago (the claim's world), the code repository's tree (the files the Region names), and row #900,
 * the one `spawnGh` answers, reading back as `body`.
 */
function filingWorld(prMinutesAgo: number, body: string) {
  const { world } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(200)], prs: [sweepPr(prMinutesAgo)] });
  world.tail.readouts.trees.set(AGENT_ORG.repo, ["src/a.ts", "src/follow-up.ts"]);
  seedFiledRow(world, body);
  return world;
}
/**
 * The fake code host the claim runs on: the sweep rows (claimed, with the comments the claim record is read from), the asker's row with the Region it asks for, and the open pull requests. It RECORDS the writes
 * the code host was asked for (`written`: the bodies of the comments posted on any row since), so a row write can be counted.
 * The sweep's pull request is in the code repository, so its files are read there. Open pull requests are read over REST, which spends the core pool rather than the GraphQL pool the managers App shares.
 * @param options the sweep rows, the comments, the pull requests and the asker's Region
 * @param options.sweeps the sweep rows, each one claimed
 * @param options.comments the comments the claim record is read from
 * @param options.prs the open pull requests of the code repository
 * @param options.asker the Region the asker's row names
 */
function claimWorld({ sweeps, comments, prs = [], asker = ["atomaut:src/b.ts"] }: {
  sweeps: ReturnType<typeof listed>[]; comments: { body: string; createdAt: string; author?: { login: string } }[]; prs?: ReturnType<typeof sweepPr>[]; asker?: string[];
}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = TRACKER;
  world.rows.set(ASKER, fakeRow(world, ASKER, { title: "A row", body: plainBody(...asker) }));
  for (const sweep of sweeps) {
    world.rows.set(sweep.number, fakeRow(world, sweep.number, { body: sweep.body, labels: sweep.labels.map((label) => label.name),
      comments: comments.map((comment, i) => ({ id: i + 1, body: comment.body, createdAt: comment.createdAt, author: comment.author?.login })) }));
  }
  const codeRepositoryPulls = new Map<number, ReturnType<typeof pullOf>>();
  for (const pr of prs) recordPull(world.pulls, codeRepositoryPulls, pr);
  world.rules.otherRepos.set(AGENT_ORG.repo, codeRepositoryPulls);
  const before = new Map([...world.rows].map(([number, row]) => [number, row.comments.length]));
  substituteCodeHost(host);
  const written = { get all(): string[] { return [...world.rows].flatMap(([number, row]) => row.comments.slice(before.get(number) ?? 0).map((comment) => comment.body)); } };
  return { world, written };
}

function recordPull(pulls: Map<number, FakeRowPull>, codeRepositoryPulls: Map<number, ReturnType<typeof pullOf>>, pr: ReturnType<typeof sweepPr>) {
  const pull = pullOf(pr);
  pulls.set(pr.number, pull);
  codeRepositoryPulls.set(pr.number, pull);
}

test("(4) WIRING: `row-file` refuses the holder of a claimed sweep a follow-up into its area, with nothing created -- and files it for another session, and once the window overran", () => {
  const refused = fileThroughCreateIssue({ session: "worker-4389", region: "atomaut:src/follow-up.ts", prMinutesAgo: 30 });
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /worker-4389 holds #4389, a claimed SWEEP/);
  assert.equal(refused.created.length, 0, "a refusal leaves nothing behind");
  const other = fileThroughCreateIssue({ session: "worker-9999", region: "atomaut:src/follow-up.ts", prMinutesAgo: 30 });
  assert.equal(other.created.length, 1, `control: a session not holding the sweep files: ${other.stderr}`);
  const elsewhere = fileThroughCreateIssue({ session: "worker-4389", region: "atomaut:docs/note.md", prMinutesAgo: 30 });
  assert.equal(elsewhere.created.length, 1, `control: the holder files outside the sweep's area: ${elsewhere.stderr}`);
  const overran = fileThroughCreateIssue({ session: "worker-4389", region: "atomaut:src/follow-up.ts", prMinutesAgo: 61 });
  assert.equal(overran.created.length, 1, `the holder of an overrun sweep files (revert or split): ${overran.stderr}`);
});

test("(4) a read that fails refuses the filing as INCONCLUSIVE, never as clear", () => {
  const { world } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)] });
  world.failures.set("readClaimedRows", new Error("HTTP 502"));
  assert.equal(readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] }), null);
  world.failures.delete("readClaimedRows");
  assert.equal(readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] })?.length, 1, "control: the same sweep reads once the host answers");
  world.failures.set("commentsOfRowIn", new Error("HTTP 502"));
  assert.equal(readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] }), null, "and so does a claim record that could not be read");
});

test("a report left on the row by an EARLIER claim does not count as this claim's", () => {
  claimWorld({ sweeps: [sweepRow], comments: [{ body: `${OVERRUN_MARKER}\nold`, createdAt: new Date(Date.now() - 300 * MIN).toISOString() }, claimRecord(200)], prs: [sweepPr(61)] });
  assert.equal(readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] })?.[0]?.reported.overrun, false);
});

test("a pull request older than the claim does not start the box before the window did", () => {
  claimWorld({ sweeps: [sweepRow], comments: [claimRecord(10)], prs: [sweepPr(90)] });
  const [sweep] = readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] }) ?? [];
  assert.equal(sweep?.prOpenedAt, sweep?.claimedAt);
});

test("(5) the open pull requests are read as the REST listing of the code repository -- the pull request's opening time still starts the box", () => {
  const pr = sweepPr(30);
  const { world } = claimWorld({ sweeps: [sweepRow], comments: [claimRecord(90)], prs: [pr] });
  const sweeps = readSweepWindows({ repo: TRACKER, repos: [AGENT_ORG] });
  assert.ok(world.calls.includes("openRestListingOf pulls"), `the REST listing of pull requests is read: ${world.calls.join(", ")}`);
  assert.equal(sweeps?.[0]?.prOpenedAt, Math.max(Date.parse(pr.created_at), sweeps?.[0]?.claimedAt ?? 0), "the field the box counts from is still `created_at`, read from the listing");
});
