/**
 * The outside switches are handed in empty where a test pins the env switch alone, since the host's decisions file may carry `outside.acceptance`.
 *
 * This file starts no program: the CLI entry and the run in a real checkout are in `acceptance-commands.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { acceptanceSourceOf, acceptanceSourceOfThisPullRequest, ciInputOf, pullRequestAuthorFromEnvironment, runCiBodyReports, thisPullRequestInput } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { standInForFile } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { INSIDE, reviewTrustOf } from "../review/review-trust.ts";
import type { TrustedPullRequest } from "../review/review-trust.types.ts";
import { checkoutPullRequestMerge, installPullRequestCheckout, isOutsideAcceptanceOn, orgSideAcceptanceEligibility, orgSideAcceptanceVerdict, OUTSIDE_ACCEPTANCE_FLAG, shadowAcceptanceVerdict } from "./acceptance-commands.ts";
import type { OkOnly, ReasonOnly, RowLabelsInput } from "./acceptance-commands.types.ts";
import { resolveAcceptanceSource } from "./acceptance-file.ts";

/** The folders these tests name are no checkout: where the program `file` is `git`, it says so of each; the runs that need a real one are in `acceptance-commands.e2e.test.ts`. */
const noCheckout: StandIn = ({ file }) => (file === "git" ? { status: 128, stderr: "fatal: not a git repository\n" } : undefined);
after(standInForFile(noCheckout));

const FILE = ".acceptance/agent~example-666.md";
const OTHER = ".acceptance/agent~example-667.md";
const FILE_TEXT = "## Acceptance\n\n```bash\nnode -e \"process.exit(0)\"\n```\n";
const BODY = "Acceptance: none — the body's own\n\nCloses: none — a test body\n";
const read = (path: string) => (path === FILE ? FILE_TEXT : "");
const AUTHORS: (string | undefined)[] = [undefined, "", "dependabot[bot]", "a-person"];

test("(a) PR_AUTHOR: unset and empty are `undefined`, a set one is itself, and nothing else in the environment is read as the author", () => {
  assert.equal(pullRequestAuthorFromEnvironment({}), undefined, "unset");
  assert.equal(pullRequestAuthorFromEnvironment({ PR_AUTHOR: "" }), undefined, "empty is not an author named the empty string");
  assert.equal(pullRequestAuthorFromEnvironment({ PR_AUTHOR: "dependabot[bot]" }), "dependabot[bot]", "POSITIVE CONTROL: a set value comes through whole");
  assert.equal(pullRequestAuthorFromEnvironment({ PR_BODY: "Author: dependabot[bot]", GITHUB_ACTOR: "dependabot[bot]", GITHUB_HEAD_REF: "dependabot/npm/x" }), undefined,
    "the body, the actor and the branch name are the author's to write and are never the author");
});

/** An author the reader exempts from the file rule, and the ones it does not: a person, none given, and an empty one. */
const BOT = "dependabot[bot]";
const NOT_EXEMPT: (string | undefined)[] = [undefined, "", "a-person"];

test("(b) resolveAcceptanceSource: an added file and a duplicate are the same for every author; no file is the body for Dependabot and a refusal for anyone else", () => {
  const authorFree: [string, Parameters<typeof resolveAcceptanceSource>[0]][] = [
    ["one added file wins over the body", { body: BODY, added: ["src/x.ts", FILE], read }],
    ["two added files are a duplicate", { body: BODY, added: [OTHER, FILE], read }],
  ];
  for (const [name, input] of authorFree) {
    const without = resolveAcceptanceSource(input);
    for (const author of AUTHORS) assert.deepEqual(resolveAcceptanceSource({ ...input, author }), without, `${name}: author ${JSON.stringify(author)}`);
  }
  const noFile: [string, Parameters<typeof resolveAcceptanceSource>[0], "no-file" | "diff-unreadable"][] = [
    ["no added file", { body: BODY, added: ["src/x.ts"], read }, "no-file"],
    ["an unreadable diff", { body: BODY, added: undefined, read }, "diff-unreadable"],
  ];
  for (const [name, input, why] of noFile) {
    for (const author of NOT_EXEMPT) assert.deepEqual(resolveAcceptanceSource({ ...input, author }), { kind: "refused", why, author }, `${name}: author ${JSON.stringify(author)}`);
    assert.deepEqual(resolveAcceptanceSource({ ...input, author: BOT }), { kind: "body", text: BODY, why, author: BOT }, `${name}: Dependabot`);
  }
  assert.deepEqual(resolveAcceptanceSource({ body: BODY, added: [FILE], read, author: BOT }), { kind: "file", path: FILE, text: FILE_TEXT });
  assert.deepEqual(resolveAcceptanceSource({ body: BODY, added: [FILE, OTHER], read, author: BOT }), { kind: "duplicate", paths: [FILE, OTHER] });
});

test("(b) acceptanceSourceOf: `BodyReportInput.author` reaches the reader and decides the file-less source only", () => {
  const added = { ok: true as const, files: ["src/x.ts", FILE], added: ["src/x.ts", FILE] };
  const none = { ok: true as const, files: ["src/x.ts"], added: ["src/x.ts"] };
  const unreadable = { ok: false as const, why: "no base" };
  for (const author of AUTHORS) {
    assert.deepEqual(acceptanceSourceOf({ body: BODY, run: () => 0, diff: added, readFile: read, author }), { kind: "file", path: FILE, text: FILE_TEXT }, `file wins: ${author}`);
  }
  for (const author of NOT_EXEMPT) {
    assert.deepEqual(acceptanceSourceOf({ body: BODY, run: () => 0, diff: none, readFile: read, author }), { kind: "refused", why: "no-file", author }, `no file: ${author}`);
    assert.deepEqual(acceptanceSourceOf({ body: BODY, run: () => 0, diff: unreadable, readFile: read, author }), { kind: "refused", why: "diff-unreadable", author }, `unreadable: ${author}`);
  }
  assert.deepEqual(acceptanceSourceOf({ body: BODY, run: () => 0, diff: none, readFile: read, author: BOT }), { kind: "body", text: BODY, why: "no-file", author: BOT });
  assert.deepEqual(acceptanceSourceOf({ body: BODY, run: () => 0, diff: unreadable, readFile: read, author: BOT }), { kind: "body", text: BODY, why: "diff-unreadable", author: BOT });
});

test("(b) runCiBodyReports: the whole report is byte-for-byte the same with an author as without one", () => {
  const input = { body: BODY, run: () => 0, diff: { ok: true as const, files: ["src/x.ts", FILE], added: ["src/x.ts", FILE] }, readFile: read };
  const without = runCiBodyReports(input);
  assert.ok(without.lines.some((line) => line.includes(FILE)), "CONTROL: the report names the added file, so it read the file and not the body");
  for (const author of AUTHORS) assert.deepEqual(runCiBodyReports({ ...input, author }), without, `author ${JSON.stringify(author)}`);
});

test("(b) acceptanceSourceOfThisPullRequest takes the author as its third argument: a directory with no pull request is refused without it and read for Dependabot", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-author-"));
  try {
    for (const author of NOT_EXEMPT) {
      const source = acceptanceSourceOfThisPullRequest(BODY, directory, author);
      assert.equal(source.kind, "refused", `author ${JSON.stringify(author)}: a directory that is no checkout has no added file, and the body is not a source`);
    }
    assert.equal(acceptanceSourceOfThisPullRequest(BODY, directory, BOT).kind, "body", "CONTROL: the same directory, the exempt author");
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

/** A reader that answers as the real one does and records the input it was handed. */
const spyReader = () => {
  const seen: Parameters<typeof resolveAcceptanceSource>[0][] = [];
  const resolveSource: typeof resolveAcceptanceSource = (input) => { seen.push(input); return resolveAcceptanceSource(input); };
  return { seen, resolveSource };
};
const NO_FILE = { ok: true as const, files: ["src/x.ts"], added: ["src/x.ts"] };

test("(c) acceptanceSourceOf hands the reader the author it was given, and `undefined` when it was given none", () => {
  const given = spyReader();
  acceptanceSourceOf({ body: BODY, run: () => 0, diff: NO_FILE, readFile: read, author: "dependabot[bot]", resolveSource: given.resolveSource });
  assert.deepEqual(given.seen.map((input) => input.author), ["dependabot[bot]"]);
  const none = spyReader();
  acceptanceSourceOf({ body: BODY, run: () => 0, diff: NO_FILE, readFile: read, resolveSource: none.resolveSource });
  assert.equal(none.seen.length, 1, "CONTROL: the reader was called, so `undefined` below is what it was handed and not a call that never happened");
  assert.equal(none.seen[0].author, undefined);
});

test("(c) runCiBodyReports reads the source once and the reader is handed the author", () => {
  const spy = spyReader();
  runCiBodyReports({ body: BODY, run: () => 0, diff: NO_FILE, readFile: read, author: "a-person", resolveSource: spy.resolveSource });
  assert.ok(spy.seen.length > 0, "the reader ran");
  assert.ok(spy.seen.every((input) => input.author === "a-person"), JSON.stringify(spy.seen.map((input) => input.author)));
});

test("(c) acceptanceSourceOfThisPullRequest and the CLI's own input carry the author: from the third argument, from PR_AUTHOR alone", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-author-input-"));
  try {
    assertInputCarriesAuthor(directory);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

const BASE = "a11ign/a11ign";
const HEAD = "1111111111111111111111111111111111111111";
const DECLARED = { exact: ["a11ign-worker[bot]"], pattern: [] as RegExp[] };
/**
 * `review-trust.ts`'s decision with a fixed declaration: the one the gate injects.
 * @param pr the pull request as the gate read it
 */
const isDeclaredAuthor = (pr: TrustedPullRequest) => reviewTrustOf(pr, DECLARED) === INSIDE;
const agentPr = (over: Record<string, unknown> = {}) => ({ number: 7, headRefName: "agent/some-row-1502", headRefOid: HEAD, isCrossRepository: false, body: BODY,
  headRepository: { name: "a11ign" }, author: { login: "a11ign-worker[bot]" }, ...over });
/**
 * The checkout seam is the only thing that puts the pull request's files on the host, and the report seam is the only thing that runs its text, so a test that says nothing executes checks that neither was called.
 */
const guardedSeams = () => {
  const calls = { checkout: 0, report: 0, release: 0 };
  return { calls, seams: {
    byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE,
    checkout: () => { calls.checkout++; return "/nonexistent-checkout"; },
    report: () => { calls.report++; return { ok: true, lines: ["ACCEPTANCE: RAN"] }; },
    release: () => { calls.release++; },
  } };
};

/** Each row breaks exactly ONE rule of an otherwise eligible pull request, so a refusal can only be that rule's. */
const INELIGIBLE: [string, Record<string, unknown>, RegExp][] = [
  ["a fork", { isCrossRepository: true, headRepository: { name: "someone-else" } }, /from a fork/],
  ["a fork's flag that GitHub did not return", { isCrossRepository: undefined }, /did not say whether/],
  ["a fork's flag as the string \"false\"", { isCrossRepository: "false" }, /did not say whether/],
  ["a head repository that is not the base, whatever the flag says", { headRepository: { nameWithOwner: "someone-else/a11ign" } }, /head repository/],
  ["a branch that is not agent/*", { headRefName: "feature/x" }, /not `agent\/\*`/],
  ["a branch that only CONTAINS agent/", { headRefName: "fork/agent/x" }, /not `agent\/\*`/],
  ["an unreadable branch", { headRefName: undefined }, /not `agent\/\*`/],
  ["an author the host does not declare", { author: { login: "a-stranger" } }, /not an identity the host declares/],
  ["no author", { author: null }, /not an identity the host declares/],
];

test("(1502 a) eligibility: an agent branch of this repository by a declared identity is eligible; each rule broken alone makes it not, and says which", () => {
  assert.deepEqual(orgSideAcceptanceEligibility(agentPr(), { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE }), { eligible: true }, "POSITIVE CONTROL");
  assert.deepEqual(orgSideAcceptanceEligibility(agentPr({ headRepository: { nameWithOwner: BASE } }), { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE }), { eligible: true }, "CONTROL: the full name of the base");
  for (const [name, over, why] of INELIGIBLE) assertIneligibleBecause(name, over, why);
  assert.equal(orgSideAcceptanceEligibility(null, { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE }).eligible, false, "no pull request read");
});

test("(1502 b) an ineligible pull request has NOTHING executed: no checkout, no report, no release, and the verdict is not-run", () => {
  for (const [name, over] of INELIGIBLE) assertIneligibleNotRun(name, over);
  const { calls, seams } = guardedSeams();
  assert.equal(orgSideAcceptanceVerdict(agentPr(), seams).kind, "pass", "CONTROL: the same seams DO run for an eligible pull request, so the zeros above are the gate's");
  assert.deepEqual(calls, { checkout: 1, report: 1, release: 1 });
});

test("(1502 c) the verdict is the command's own, at the head named, and every unreadable state is not-run and never pass", () => {
  const seams = ({ ok }: OkOnly) => ({ ...guardedSeams().seams, report: () => ({ ok, lines: ["ACCEPTANCE: RAN node --test x", "ACCEPTANCE: FAIL exit 1"] }) });
  const pass = orgSideAcceptanceVerdict(agentPr(), seams({ ok: true }));
  assert.deepEqual([pass.kind, pass.head], ["pass", HEAD]);
  const fail = orgSideAcceptanceVerdict(agentPr(), seams({ ok: false }));
  assert.deepEqual([fail.kind, fail.head], ["fail", HEAD]);
  assert.deepEqual(fail.lines, ["ACCEPTANCE: RAN node --test x", "ACCEPTANCE: FAIL exit 1"]);
  const throws = { ...guardedSeams().seams, checkout: () => { throw new Error("the merge ref's head is 2222, not 1111\nsecond line"); } };
  const noCheckout = orgSideAcceptanceVerdict(agentPr(), throws);
  assert.equal(noCheckout.kind, "not-run");
  assert.match(noCheckout.why, /no checkout at 11111111 \(the merge ref's head is 2222/);
  assert.doesNotMatch(noCheckout.why, /second line/);
  for (const over of [{ headRefOid: undefined }, { headRefOid: "" }, { number: "x" }, { body: undefined }]) assertNotRunFor(over);
});

test("(1502 c2) a report that throws still releases the checkout", () => {
  const { calls, seams } = guardedSeams();
  assert.throws(() => orgSideAcceptanceVerdict(agentPr(), { ...seams, report: () => { throw new Error("boom"); } }), /boom/);
  assert.equal(calls.release, 1, "the worktree is removed whatever the command did");
});

test("(1502 c3) a checkout that cannot be prepared is not-run and never fail, runs nothing, and is still released; prepare runs before the report", () => {
  const order: string[] = [];
  const { calls, seams } = guardedSeams();
  const ok = orgSideAcceptanceVerdict(agentPr(), { ...seams, prepare: () => { order.push("prepare"); }, report: () => { order.push("report"); return { ok: true, lines: [] }; } });
  assert.equal(ok.kind, "pass");
  assert.deepEqual(order, ["prepare", "report"], "POSITIVE CONTROL: the install comes first");
  const reports = { n: 0 };
  const broken = orgSideAcceptanceVerdict(agentPr(), { ...seams, prepare: () => { throw new Error("ERR_PNPM_NO_OFFLINE_TARBALL x\nmore"); }, report: () => { reports.n++; return { ok: true, lines: [] }; } });
  assert.equal(broken.kind, "not-run");
  assert.match(broken.why, /could not be prepared \(ERR_PNPM_NO_OFFLINE_TARBALL x\)/);
  assert.equal(reports.n, 0, "nothing ran in an unprepared checkout");
  assert.equal(calls.release, 2, "both checkouts were released, the unprepared one included");
});

test("(1502 c4) installPullRequestCheckout installs only where the checkout has a lockfile", () => {
  const ran: string[] = [];
  installPullRequestCheckout({ run: (cwd) => { ran.push(cwd); }, exists: (path) => path === "/w/pnpm-lock.yaml" })("/w");
  installPullRequestCheckout({ run: (cwd) => { ran.push(cwd); }, exists: () => false })("/x");
  assert.deepEqual(ran, ["/w"]);
});

test("(1502 d) checkoutPullRequestMerge refuses a stale merge ref: its second parent must be the head the gate asked about", () => {
  const log: string[] = [];
  const git = (second: string) => (commandArguments: string[]) => {
    log.push(commandArguments.join(" "));
    if (commandArguments[0] === "rev-parse") return "mmmm\n";
    if (commandArguments[0] === "rev-list") return `mmmm basebase ${second}\n`;
    return "";
  };
  const fresh = checkoutPullRequestMerge({ repoRoot: "/r", scratch: "/s", git: git(HEAD) });
  assert.equal(fresh(HEAD, 7), `/s/pr-7-${HEAD.slice(0, 12)}`, "POSITIVE CONTROL");
  assert.ok(log.some((line) => line.startsWith("worktree add --detach")), log.join("\n"));
  log.length = 0;
  const stale = checkoutPullRequestMerge({ repoRoot: "/r", scratch: "/s", git: git("2222222222222222222222222222222222222222") });
  assert.throws(() => stale(HEAD, 7), /not 11111111/);
  assert.ok(log.every((line) => !line.startsWith("worktree add")), "a stale merge ref adds no worktree");
});

const ON = { [OUTSIDE_ACCEPTANCE_FLAG]: true };
const reportOf = ({ ok }: OkOnly) => ({ report: () => ({ ok, lines: ["ACCEPTANCE: RAN node --test x"] }) });

test("(1579 a) the flag is `outside.acceptance`, and only a literal true turns it on: absent, false and every other value are off", () => {
  assert.equal(OUTSIDE_ACCEPTANCE_FLAG, "outside.acceptance");
  assert.equal(isOutsideAcceptanceOn({ "outside.acceptance": true }), true, "POSITIVE CONTROL");
  for (const off of [{}, { "outside.acceptance": false }, { "outside.acceptance": "true" }, { "outside.acceptance": 1 }, { "duplicate-row": true }, null, undefined]) {
    assert.equal(isOutsideAcceptanceOn(off as never), false, JSON.stringify(off));
  }
});

test("(1579 b) OFF the home does nothing: no checkout, no report, no release, whatever the pull request", () => {
  for (const switches of [{}, { [OUTSIDE_ACCEPTANCE_FLAG]: false }, null]) assertOffRunsNothing(switches);
  const { calls, seams } = guardedSeams();
  assert.equal(shadowAcceptanceVerdict(agentPr(), { ...seams, switches: ON }).on, true, "CONTROL: the same seams run when the flag is on");
  assert.deepEqual(calls, { checkout: 1, report: 1, release: 1 });
});

test("(1579 c) ON is SHADOW: a failing verdict blocks nothing, and is compared with the job's by pass or fail alone", () => {
  const cases: ["pass" | "fail" | null, boolean, string][] = [["pass", true, "agree"], ["fail", false, "agree"], ["pass", false, "disagree"], ["fail", true, "disagree"], [null, true, "not-compared"]];
  for (const [job, ok, agreement] of cases) assertShadowOutcome(job, { ok }, agreement);
});

test("(1579 d) a fork or an outside author runs NOTHING from its body even with the flag on, and is never compared", () => {
  for (const [name, over] of INELIGIBLE) assertShadowRunsNothing(name, over);
});

const rowLabels = () => ["defect"];

test("(1579 e) the rows' labels reach the report, as the job's class report needs them; none handed is none handed", () => {
  const seen: unknown[] = [];
  const report = (input: RowLabelsInput) => { seen.push(input.rowLabels); return { ok: true, lines: [] }; };
  orgSideAcceptanceVerdict(agentPr(), { ...guardedSeams().seams, report, rowLabels });
  orgSideAcceptanceVerdict(agentPr(), { ...guardedSeams().seams, report });
  assert.deepEqual(seen, [rowLabels, undefined]);
});

function assertIneligibleBecause(name: string, over: Record<string, unknown>, why: RegExp): void {
const answer = orgSideAcceptanceEligibility(agentPr(over), { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE });
assert.equal(answer.eligible, false, name);
assert.match((answer as ReasonOnly).reason, why, name);
}

function assertIneligibleNotRun(name: string, over: Record<string, unknown>): void {
const { calls, seams } = guardedSeams();
const verdict = orgSideAcceptanceVerdict(agentPr(over), seams);
assert.equal(verdict.kind, "not-run", name);
assert.deepEqual(calls, { checkout: 0, report: 0, release: 0 }, `${name}: nothing touched the pull request's files or ran its text`);
}

function assertShadowRunsNothing(name: string, over: Record<string, unknown>): void {
const { calls, seams } = guardedSeams();
const shadow = shadowAcceptanceVerdict(agentPr(over), { ...seams, switches: ON, job: "pass" });
assert.ok(shadow.on);
assert.equal(shadow.verdict.kind, "not-run", name);
assert.equal(shadow.agreement, "not-compared", name);
assert.deepEqual(calls, { checkout: 0, report: 0, release: 0 }, name);
}

function assertNotRunFor(over: Record<string, unknown>): void {
const { calls, seams: guarded } = guardedSeams();
assert.equal(orgSideAcceptanceVerdict(agentPr(over), guarded).kind, "not-run", JSON.stringify(over));
assert.equal(calls.report, 0, `${JSON.stringify(over)}: nothing ran`);
}

function assertOffRunsNothing(switches: Readonly<Record<string, unknown>> | null): void {
const { calls, seams } = guardedSeams();
assert.deepEqual(shadowAcceptanceVerdict(agentPr(), { ...seams, switches }), { on: false });
assert.deepEqual(calls, { checkout: 0, report: 0, release: 0 });
}

function assertShadowOutcome(job: "pass" | "fail" | null, report: OkOnly, agreement: string): void {
  const { ok } = report;
const shadow = shadowAcceptanceVerdict(agentPr(), { ...guardedSeams().seams, ...reportOf({ ok }), switches: ON, job: job ?? undefined });
assert.ok(shadow.on);
assert.equal(shadow.blocks, false, "a shadow verdict holds nothing, even a fail");
assert.equal(shadow.agreement, agreement, `${job} vs ${ok}`);
}

function assertInputCarriesAuthor(directory: string): void {
const viaArgument = spyReader();
acceptanceSourceOf(thisPullRequestInput(BODY, directory, { author: "dependabot[bot]", resolveSource: viaArgument.resolveSource }));
assert.deepEqual(viaArgument.seen.map((input) => input.author), ["dependabot[bot]"]);
assert.equal(thisPullRequestInput(BODY, directory, { author: "a-person" }).author, "a-person");

const fromEnvironment = ciInputOf({ PR_BODY: BODY, PR_AUTHOR: "dependabot[bot]" }, directory);
assert.equal(fromEnvironment.author, "dependabot[bot]");
assert.equal(fromEnvironment.body, BODY, "CONTROL: it is the CLI's input, with the body from PR_BODY");
assert.equal(ciInputOf({ PR_BODY: BODY }, directory).author, undefined, "unset reaches the reader as undefined");
assert.equal(ciInputOf({ PR_BODY: BODY, PR_AUTHOR: "" }, directory).author, undefined, "empty reaches the reader as undefined, not as \"\"");
assert.equal(ciInputOf({ PR_BODY: `Author: dependabot[bot]\n${BODY}`, GITHUB_ACTOR: "dependabot[bot]" }, directory).author, undefined, "never the body or the actor");
}
