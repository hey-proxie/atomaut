// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host is the fake's (A11-160, step 9); nothing here reaches the network (agent-org#1314)
/**
 * The host file is set before `./sweep-window.ts` and `../row-claim.ts` are imported, since the project is resolved from it at import.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "sweep-window-overrun-kind-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const STATE_DIR = join(SCRATCH, "state");
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), stateDir: STATE_DIR, primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
for (const dir of ["packages", "scripts", "docs", ".github", ".claude"]) {
  mkdirSync(join(PROJECT, dir), { recursive: true });
  writeFileSync(join(PROJECT, dir, "tracked"), "");
}
process.chdir(PROJECT);
const { standInRootListing } = await import("../region-paths/root-file-reading.ts");
standInRootListing(() => "");
const { standInTrackedListing } = await import("../specs/region-paths.ts");
/** What `git ls-files` listed when the fixture's files were added: every file of the project. */
const TRACKED = readdirSync(PROJECT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(PROJECT, join(entry.parentPath, entry.name))).join("\n");
standInTrackedListing(() => TRACKED);

const { OVERRUN_MARKER, SWEEP_OVERRUN_KIND, readSweepWindows, recordOverrunRefusal, reportSweepWindows } = await import("./sweep-window.ts");
const { claimRow, sessionEligibilityReason } = await import("../row-claim.ts");
const { forgetActivation, substituteCodeHost } = await import("../plugins/active.ts");
const { FAILURE_LEDGER_FILE, SWEEP_WINDOW_RELEASED_KIND, parseFailureLedger, repeatsIn } = await import("../failures/failure-ledger.ts");
const { groupByClass } = await import("../failures/class-repeat.ts");
const { stateEntryPath } = await import("../host/host-config.ts");
const { CHAIRMAN_LOGINS } = await import("../work-gate/vocabulary.ts");

const MIN = 60_000;
const TRACKER = "a11ign/a11ign";
const AGENT_ORG = { key: "agent-org", repo: "a11ign/agent-org" };
const SWEEP = 4389;
const ASKER = 5000;
const NOW = Date.UTC(2026, 9, 9, 18, 0, 0);
const WINDOW_MS = 7 * 24 * 60 * MIN;

let ledgerFiles = 0;
/** A scratch ledger file for each call, written by the real `recordFailures` and read back as text. The default ledger is the host's, which these tests never touch. */
const ledgerPath = () => join(SCRATCH, `ledger-${(ledgerFiles += 1)}`);
const readBack = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const linesOf = (text: string, kind: string) => text.split("\n").filter((line) => line.startsWith(`${kind}\t`));

/**
 * A sweep whose box is spent: claimed 200 minutes ago with no pull request, so its box started at the deadline for opening one, 15 minutes after the claim.
 * @param number the sweep row's issue number
 */
const overrunSweep = (number: number) => ({ number, session: "worker-4389", files: ["atomaut:src/"], claimedAt: NOW - 200 * MIN, prOpenedAt: null, reported: { stalled: false, overrun: false } });

test("(1) an overrun that released its lock writes NO sweep-overrun line; it writes sweep-window-released, read back from the ledger", () => {
  const path = ledgerPath();
  const notes: string[] = [];
  reportSweepWindows([overrunSweep(SWEEP)], { now: NOW, repo: TRACKER, io: { logPath: () => path, comment: (_row, body) => void notes.push(body), report: () => {} } });
  const text = readBack(path);
  assert.equal(linesOf(text, SWEEP_OVERRUN_KIND).length, 0, `a released overrun is no failure:\n${text}`);
  assert.equal(linesOf(text, SWEEP_WINDOW_RELEASED_KIND).length, 1, `the release is counted once:\n${text}`);
  assert.match(text, new RegExp(`^${SWEEP_WINDOW_RELEASED_KIND}\\t\\d+\\t${TRACKER}#${SWEEP}\\n$`));
  assert.equal(notes.length, 1, "the holder is told once");
  assert.ok(notes[0].startsWith(OVERRUN_MARKER), "and the overrun comment on the row keeps its marker");
});

test("(1) CONTROL: the same reporting, with the sweep still INSIDE its box, writes no ledger line at all", () => {
  const path = ledgerPath();
  const open = { ...overrunSweep(SWEEP), claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - 30 * MIN };
  reportSweepWindows([open], { now: NOW, repo: TRACKER, io: { logPath: () => path, comment: () => {}, report: () => {} } });
  assert.equal(readBack(path), "", "an open window is not an overrun");
});

test("(1) three released overruns make NO sweep-overrun group in class-repeat, while three sweep-overrun lines make one (the control)", () => {
  const path = ledgerPath();
  reportSweepWindows([overrunSweep(4389), overrunSweep(4390), overrunSweep(4391)], { now: NOW, repo: TRACKER, io: { logPath: () => path, comment: () => {}, report: () => {} } });
  const text = readBack(path);
  assert.equal(linesOf(text, SWEEP_WINDOW_RELEASED_KIND).length, 3, `three releases, three refs:\n${text}`);

  const repeatsOf = (body: string) => repeatsIn(parseFailureLedger(body), { windowMs: WINDOW_MS, now: NOW }).map(({ classKey, refs }) => ({ classKey, refs, newestAt: NOW }));
  assert.deepEqual(groupByClass([], [], repeatsOf(text)), [], "a released overrun is no class and no repeat");
  const asFailures = text.replaceAll(SWEEP_WINDOW_RELEASED_KIND, SWEEP_OVERRUN_KIND);
  assert.deepEqual(groupByClass([], [], repeatsOf(asFailures)).map(({ id }) => id), [SWEEP_OVERRUN_KIND], "control: the same three lines as failures repeat");
});

const rowBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n\nSweep: one rename, or concurrent edits conflict\n`;
const plainBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n`;
const claimRecord = (minutesAgo: number, session = "worker-4389") => ({
  body: `<!-- row-claim: claim record -->\n**Claim record** -- claimed by \`${session}\`.`, createdAt: new Date(NOW - minutesAgo * MIN).toISOString(), author: { login: "a11ign-ai-workers" },
});

/**
 * The fake code host a claim reads: the sweep row, its comments, and the asker's Region. No pull request, so the sweep's Region is counted by its claim, as B4 does.
 * @param options the world to build
 * @param options.comments the comments the sweep row carries
 * @param options.asker the asker's Region files
 */
function claimWorld({ comments, asker = ["atomaut:src/b.ts"] }: { comments: { body: string; createdAt: string; author?: { login: string } }[]; asker?: string[] }) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = TRACKER;
  world.rows.set(ASKER, fakeRow(world, ASKER, { title: "A row", body: plainBody(...asker) }));
  world.rows.set(SWEEP, fakeRow(world, SWEEP, { body: rowBody("atomaut:src/"), labels: ["in-progress", "session:worker-4389"],
    comments: comments.map((comment, i) => ({ id: i + 1, body: comment.body, createdAt: comment.createdAt, author: comment.author?.login })) }));
  substituteCodeHost(host);
  return world;
}
/** The claim's check, which reports an overrun it finds on the row: a claim call is not read-only. */
const claimFor = () => sessionEligibilityReason(ASKER, "worker-5000", { repo: TRACKER, repos: [AGENT_ORG] });
/** The reads the recorder makes, as `row-claim` makes them; the fake code host makes each read conclusive. */
const reads = { repo: TRACKER, repos: [AGENT_ORG] };

test("(2) POSITIVE CONTROL: a claim REFUSED on the swept Region after the overrun notice writes ONE sweep-overrun line, ref = the refused row", () => {
  claimWorld({ comments: [claimRecord(200), { body: `${OVERRUN_MARKER}\nnotice`, createdAt: new Date(NOW - 1 * MIN).toISOString() }] });
  const reason = claimFor();
  assert.ok(reason !== null, "the released area still refuses the claim by B4");
  assert.match(reason, new RegExp(`overlaps the Region of #${SWEEP}`));

  assert.equal(readSweepWindows(reads)?.[0]?.reported.overrun, true, "control: the read is conclusive and the notice is on the row");
  const path = ledgerPath();
  recordOverrunRefusal(reason, { issueNumber: ASKER, reads: reads, io: { logPath: () => path, report: () => {} } });
  const text = readBack(path);
  assert.equal(linesOf(text, SWEEP_OVERRUN_KIND).length, 1, `one failure:\n${text}`);
  assert.match(text, new RegExp(`^${SWEEP_OVERRUN_KIND}\\t\\d+\\t${TRACKER}#${ASKER}\\n$`), "ref is the REFUSED row, not the sweep");
});

test("(2) NEGATIVE CONTROL: the same refusal with NO overrun notice on the sweep's row writes nothing", () => {
  const world = claimWorld({ comments: [claimRecord(200)] });
  const reason = claimFor();
  world.rows.get(SWEEP)!.comments.length = 1;
  assert.ok(reason !== null, "the refusal is the same");
  assert.equal(readSweepWindows(reads)?.[0]?.reported.overrun, false, "control: the read is conclusive and NO notice is on the row");
  const path = ledgerPath();
  recordOverrunRefusal(reason, { issueNumber: ASKER, reads: reads, io: { logPath: () => path, report: () => {} } });
  assert.equal(readBack(path), "", "no notice, no failure: the sweep was not yet reported as released");
});

test("(2) NEGATIVE CONTROL: a refusal that names no swept row writes nothing, whatever the notice says", () => {
  const path = ledgerPath();
  claimWorld({ comments: [claimRecord(200), { body: OVERRUN_MARKER, createdAt: new Date(NOW).toISOString() }] });
  assert.equal(readSweepWindows(reads)?.length, 1, "control: the sweep is there and read, so the name is what refuses");
  recordOverrunRefusal("overlaps the Region of #77, a row already claimed", { issueNumber: ASKER, reads: reads, io: { logPath: () => path, report: () => {} } });
  assert.equal(readBack(path), "", "#77 is not a sweep on the board");
});

test("(2) a read that throws records nothing and never throws into the claim that asked", () => {
  const path = ledgerPath();
  const lines: string[] = [];
  const world = claimWorld({ comments: [claimRecord(200), { body: OVERRUN_MARKER, createdAt: new Date(NOW).toISOString() }] });
  world.failures.set("readClaimedRows", new Error("the code host is down"));
  recordOverrunRefusal("overlaps the Region of #4389, a declared SWEEP", { issueNumber: ASKER, reads, io: { logPath: () => path, report: (line) => void lines.push(line) } });
  assert.equal(readBack(path), "");
  assert.equal(lines.length, 0, "an unread holder is inconclusive: nothing is recorded, and nothing is reported as an error");
});

/**
 * The time `minutesAgo` before the real now: `claimRow` reads the real clock, not the fixed NOW above.
 * @param minutesAgo how many minutes before now
 */
const live = (minutesAgo: number) => new Date(Date.now() - minutesAgo * MIN).toISOString();
/** The sections `claimRow` requires of a row's body: the issue template's Acceptance and Open-check. */
const TEMPLATE = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\n```\n$ true\n```\n";
const liveClaim = (minutesAgo: number) => ({ ...claimRecord(0), createdAt: live(minutesAgo) });
const notice = (minutesAgo: number) => ({ body: `${OVERRUN_MARKER}\nnotice`, createdAt: live(minutesAgo) });
/** The default ledger the claim writes, placed in SCRATCH by the host file: never the real one. */
const LEDGER = stateEntryPath(FAILURE_LEDGER_FILE);
const freshLedger = () => { assert.ok(LEDGER.startsWith(SCRATCH), `the default ledger is the scratch one: ${LEDGER}`); rmSync(LEDGER, { force: true }); };

afterEach(() => forgetActivation());

const claimLive = (comments: { body: string; createdAt: string; author?: { login: string } }[], { chairman = false, noticeRefused = false } = {}) => claimRow(ASKER, `worker-${ASKER}`, {
  run: ((held) => { if (noticeRefused) held.world.failures.set("commentOnIssue", new Error("HTTP 502")); return held.run; })(claimGhWorld(comments, { chairman })) as never, moveStatus: () => ({ moved: true }), drained: [], instance: { spare: false, rows: [] }, persistent: false,
  tracker: { key: "", repo: TRACKER },
} as never) as { claimed: boolean; reason?: string };
/**
 * The world a claim reads: the asker's Region and labels, the sweep row and its comments. A chairman asker carries the label, put there by the chairman. The code host is the fake: the claim's own run is for git alone, and a claim that reaches gh through it throws.
 * @param comments the comments the sweep row carries
 * @param options the world's options
 * @param options.chairman whether the asker carries the chairman's label
 */
function claimGhWorld(comments: { body: string; createdAt: string; author?: { login: string } }[], { chairman = false } = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = TRACKER;
  world.rows.set(ASKER, fakeRow(world, ASKER, { title: "A row", body: plainBody("atomaut:src/b.ts") + TEMPLATE, labels: chairman ? ["ready", "priority:chairman"] : ["ready"] }));
  world.rows.set(SWEEP, fakeRow(world, SWEEP, { body: rowBody("atomaut:src/"), labels: ["in-progress", "session:worker-4389"],
    comments: comments.map((comment, i) => ({ id: i + 1, body: comment.body, createdAt: comment.createdAt, author: comment.author?.login })) }));
  if (chairman) world.gate.events.set(ASKER, [{ event: "labeled", label: "priority:chairman", actor: CHAIRMAN_LOGINS[0], at: live(600) }]);
  substituteCodeHost(host);
  return { world, run: (cmd: string): string => { throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`); } };
}
/**
 * The claim on the swept Region, on a cleared default ledger: its verdict, and the ledger text it left. With `noticeRefused`, the claim reports the refused comment and goes on, so the refusal that follows names no notice and is no failure.
 * @param comments the comments the sweep row carries
 * @param options the claim's options
 * @param options.noticeRefused whether the code host refuses the overrun notice's comment
 */
function claimOnSweep(comments: { body: string; createdAt: string; author?: { login: string } }[], { noticeRefused = false }: { noticeRefused?: boolean } = {}) {
  freshLedger();
  const result = claimLive(comments, { noticeRefused });
  return { result, text: readBack(LEDGER) };
}

test("(3) THROUGH claimRow: a claim REFUSED on the swept Region after the overrun notice writes ONE sweep-overrun line to the default ledger, ref = the refused row", () => {
  const { result, text } = claimOnSweep([liveClaim(200), notice(1)]);
  assert.equal(result.claimed, false, "the released area still refuses the claim");
  assert.match(result.reason ?? "", new RegExp(`overlaps the Region of #${SWEEP}`));
  assert.equal(linesOf(text, SWEEP_OVERRUN_KIND).length, 1, `one failure from the claim:\n${text}`);
  assert.match(text, new RegExp(`^${SWEEP_OVERRUN_KIND}\\t\\d+\\t${TRACKER}#${ASKER}\\n$`), "ref is the REFUSED row");
});

test("(3) CONTROL: the same refused claim with NO overrun notice on the sweep writes no ledger line", () => {
  const { result, text } = claimOnSweep([liveClaim(200)], { noticeRefused: true });
  assert.equal(result.claimed, false, "the refusal is the same");
  assert.match(result.reason ?? "", new RegExp(`overlaps the Region of #${SWEEP}`));
  assert.equal(linesOf(text, SWEEP_OVERRUN_KIND).length, 0, `no notice, no failure:\n${text}`);
  assert.equal(linesOf(text, SWEEP_WINDOW_RELEASED_KIND).length, 1, `the claim's own release, once:\n${text}`);
});

test("(3) CONTROL: a chairman row that B4 yields past the same notified holder is claimed and writes no sweep-overrun line", () => {
  freshLedger();
  const result = claimLive([liveClaim(200), notice(1)], { chairman: true });
  assert.equal(result.claimed, true, "the chairman's yield lets the claim past");
  assert.equal(readBack(LEDGER), "", "a yielded claim is no refusal, so the final verdict writes nothing");
});
