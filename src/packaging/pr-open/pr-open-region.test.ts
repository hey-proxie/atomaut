/**
 * This is its own file, not a block in `pr-open.test.ts`, so that file's coverage is not refused by the token-less acceptance job. The login is named, never read from `gh api user`, because a project whose lanes file marks a lane `reviewOnly` asks for it, and this suite must not answer by whichever account the machine holds.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { testEach } from "../../lib/test-each.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { defaultRowBody, defaultVerifyStamp } from "../../pr-open/git-and-row-reads.ts";
import { REPO } from "../../project/project-identity.ts";
import { checkRegion, EXIT_NOTHING_SENT, main, outsideRegionDeclarations, REGION_EXEMPT, runFromCli, standingAgainstRegion }
  from "../../pulls/pr-open.ts";
import type { MainOptions } from "../../pulls/pr-open.types.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { Drive, RegionDriveOptions, ReplayCase } from "./pr-open-region.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const PR_OPEN_SOURCE = readFileSync(fileURLToPath(new URL("../../pulls/pr-open.ts", import.meta.url)), "utf8");
const CHECKS_SOURCE = readFileSync(fileURLToPath(new URL("../../pulls/pr-open/checks-before-send.ts", import.meta.url)), "utf8");
const PR_OPEN_MODULES = new URL("../../pr-open/", import.meta.url);
const PR_OPEN_MODULE_SOURCES = readdirSync(PR_OPEN_MODULES, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts")).map((name) => readFileSync(new URL(name, PR_OPEN_MODULES), "utf8"));
/** `pr-open.ts` and every module split out of it. */
const PR_OPEN_WHOLE_SOURCE = [PR_OPEN_SOURCE, CHECKS_SOURCE, ...PR_OPEN_MODULE_SOURCES].join("\n");
const NO_ROOT_FILES = new Set<string>();
const EM = "—";

const regionBody = (paths: string[]) => `## What it is\n\nx\n\n## Region\n\n\`\`\`\n${paths.join("\n")}\n\`\`\`\n\n## Acceptance\n\nx\n`;
/**
 * The body of a pull request that closes `closes`, declaring `Mutation: none`: `main` runs a mutation check for `*.test.ts` paths, and these tests drive only the Region check.
 * @param closes the `Closes` line
 * @param extra lines appended after it
 */
const prBody = (closes: string, extra = "") =>
  `## Acceptance\n\nnode -e "process.exit(0)"\n\n${closes}\nMutation: none -- these tests drive the Region check\n${extra}`;

/**
 * The body is no longer an acceptance source, so the Acceptance these drivers run comes from a file the diff adds. Only the `--diff-filter=A` read names that file, so the Region's own diff and its counts stay what they were.
 */
const ACCEPTANCE_FILE = ".acceptance/agent~x-1.md";

/**
 * A `git` that answers only what pr-open asks: the diff, and the head reads `edit` makes.
 * @param changed the paths the diff changes
 * @param origin what the `remote` read answers with
 */
const gitFor = (changed: string[], origin = "deadbeef") => (arguments_: string[]) => {
  if (arguments_[0] === "diff") return (arguments_.includes("--diff-filter=A") ? [ACCEPTANCE_FILE] : changed).join("\0");
  if (arguments_[0] === "remote") return origin;
  if (arguments_.includes("--abbrev-ref")) return "agent/x";
  if (arguments_.includes("--short")) return "abc1234";
  return "deadbeef";
};

function assertNoHintFromOrigin(origin: string) {
  const result = drive(create(prBody("Closes #2417")), { rows: ROW, changed: [...IN_REGION, "docs/x.md"], origin });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.doesNotMatch(result.err, /was not passed/, origin);
}

/**
 * `main` with every seam injected: rows by number, the diff, and a `run` that records what would have been sent. The fake code host names each step in its argument list (`fake-...`), and the stamped owner's `--add-label` follow-up is not what these tests hold, so `run` drops the `fake-label` operation. The file read gives back the body the test handed, as the Acceptance it meant.
 * @param argv the `main` arguments
 * @param given what the seams answer
 * @param given.rows the row bodies by number
 * @param given.changed the paths the diff changes
 * @param given.origin what the `remote` read answers with
 */
function drive(argv: string[], { rows, changed, origin }: RegionDriveOptions): Drive {
  const sent: string[][] = [];
  let acceptance = 0;
  const out: string[] = [];
  const error: string[] = [];
  const code = main({ argv, dependencies: {
    run: (arguments_: string[]) => { if (arguments_[0] !== "fake-label") sent.push(arguments_); },
    git: gitFor(changed, origin),
    prHead: () => ({ ref: "agent/x", oid: "deadbeef" }),
    runAcceptance: () => { acceptance += 1; return 0; },
    readFile: () => argv[argv.indexOf("--body") + 1],
    rowBody: (n: number) => { if (rows?.[n] === undefined) throw new Error(`no row ${n}`); return rows[n]; },
    rootFiles: NO_ROOT_FILES,
    owner: () => "ceo",
    login: () => "a11ign-ai-workers",
    out: (line: string) => { out.push(line); },
    err: (line: string) => { error.push(line); },
  } });
  return { code, sent, acceptance, out: out.join(""), err: error.join("") };
}

const create = (body: string) => ["create", "--draft", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`];
const CREATE_ONLY = (sent: string[][]) => sent.map((arguments_) => arguments_.slice(0, 2));

const IN_REGION = ["packages/agent-org/src/pulls/pr-open.ts", "packages/lab/src/packaging/pr-open/pr-open-region.test.ts"];
const ROW = { 2417: regionBody(IN_REGION) };

test("#2417 done-when 1: a path outside the Region is REFUSED, naming the path, the Region, the escape's exact spelling "
  + "and the exempt set -- and nothing is sent, and no Acceptance command runs", () => {
  const result = drive(create(prBody("Closes #2417")), { rows: ROW, changed: [...IN_REGION, "docs/operational-lessons.md"] });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.deepEqual(result.sent, [], "nothing was sent to GitHub");
  assert.equal(result.acceptance, 0, "refused BEFORE the Acceptance ran, as #1344's head refusal is");
  assert.match(result.err, /docs\/operational-lessons\.md/, "the path is named");
  assert.doesNotMatch(result.err, /^ {2}packages\/agent-org\/src\/pulls\/pr-open\.ts$/m, "an in-Region path is not listed as an offender");
  assert.ok(result.err.includes(IN_REGION.join(", ")), "the Region it was read against is printed");
  assert.ok(result.err.includes(`Outside-Region: <path> ${EM} <reason>`), "the escape's exact spelling is printed");
  assert.ok(result.err.includes(`goes in backticks:\n  Outside-Region: \`docs/My File.md\` ${EM} <reason>`), "and the form for a path with a space");
  for (const { entry, reason } of REGION_EXEMPT) {
    assert.ok(result.err.includes(entry) && result.err.includes(reason), `the exempt entry \`${entry}\` and its reason are printed`);
  }
});

test("#2417: `edit` is checked as `create` is, so a body edit that adds the line can clear a refusal", () => {
  const changed = [...IN_REGION, "docs/x.md"];
  const refused = drive(["edit", "7", "--body", prBody("Closes #2417")], { rows: ROW, changed, origin: `https://github.com/${REPO}.git` });
  assert.equal(refused.code, EXIT_NOTHING_SENT);
  assert.deepEqual(refused.sent, []);
  const cleared = drive(["edit", "7", "--body", prBody("Closes #2417", `Outside-Region: docs/x.md ${EM} reason\n`)],
    { rows: ROW, changed, origin: `https://github.com/${REPO}.git` });
  assert.equal(cleared.code, 0, cleared.err);
  assert.deepEqual(CREATE_ONLY(cleared.sent), [["fake-pull-write", "edit"]]);
});

const OUT = ["docs/a.md", "docs/b.md"];

test("#2417 done-when 2: `Outside-Region: <path> — <reason>` clears exactly the path it names, and no other", () => {
  const partial = drive(create(prBody("Closes #2417", `Outside-Region: docs/a.md ${EM} the reason\n`)),
    { rows: ROW, changed: [...IN_REGION, ...OUT] });
  assert.equal(partial.code, EXIT_NOTHING_SENT);
  assert.match(partial.err, /^ {2}docs\/b\.md$/m, "the path it did not name is still refused");
  assert.doesNotMatch(partial.err, /^ {2}docs\/a\.md$/m, "the path it named is not");
  const both = drive(create(prBody("Closes #2417",
    `Outside-Region: docs/a.md ${EM} one\nOutside-Region: \`docs/b.md\` ${EM} two\n`)),
  { rows: ROW, changed: [...IN_REGION, ...OUT] });
  assert.equal(both.code, 0, both.err);
  assert.match(both.out, /2 cleared by an Outside-Region line/);
  assert.deepEqual(CREATE_ONLY(both.sent), [["fake-pull-write", "create"]]);
});

const NOT_CLEARING: [string, string][] = [
  ["a hyphen", "Outside-Region: docs/a.md - the reason"],
  ["two hyphens, `Closes: none`'s own spelling", "Outside-Region: docs/a.md -- the reason"],
  ["an em dash and an EMPTY reason", `Outside-Region: docs/a.md ${EM}`],
  ["a DIFFERENT path", `Outside-Region: docs/other.md ${EM} the reason`],
];
for (const [what, line] of NOT_CLEARING) {
  test(`#2417 done-when 2: a line with ${what} does NOT clear the path`, () => {
    const result = drive(create(prBody("Closes #2417", `${line}\n`)), { rows: ROW, changed: [...IN_REGION, "docs/a.md"] });
    assert.equal(result.code, EXIT_NOTHING_SENT, "still refused");
    assert.deepEqual(result.sent, []);
    assert.match(result.err, /^ {2}docs\/a\.md$/m);
  });
}

test("#2417: a line that names the escape and misses its shape is REPORTED as ignored, so the author is told why", () => {
  const result = drive(create(prBody("Closes #2417", "Outside-Region: docs/a.md -- the reason\n")),
    { rows: ROW, changed: [...IN_REGION, "docs/a.md"] });
  assert.match(result.err, /IGNORED, not the declared shape.*Outside-Region: docs\/a\.md -- the reason/);
  assert.deepEqual(outsideRegionDeclarations(`Outside-Region: a ${EM} b\nOutside-Region: c - d\n`),
    { declared: [{ path: "a", reason: "b" }], malformed: ["Outside-Region: c - d"] });
});

test("#2417 done-when 3 (positive control): a diff touching only in-Region paths PASSES, and says what it read", () => {
  const result = drive(create(prBody("Closes #2417")), { rows: ROW, changed: IN_REGION });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(CREATE_ONLY(result.sent), [["fake-pull-write", "create"]], "the create was sent");
  assert.equal(result.acceptance, 1, "and the Acceptance ran, after the Region check");
  assert.match(result.out, /REGION: 2 changed path\(s\) against #2417's Region.*: 2 inside, 0 exempt, 0 cleared/);
});

test("#2417 done-when 3: a diff touching only EXEMPT paths passes, each exempt entry on its own", () => {
  const changed = ["pnpm-lock.yaml", "docs/commands.md", ".changeset/some-row-2417.md"];
  const result = drive(create(prBody("Closes #2417")), { rows: ROW, changed });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /0 inside, 3 exempt/);
  for (const file of changed) assert.equal(standingAgainstRegion(file, { region: [], declared: [] }), "exempt", file);
});

test("#2417: exemption is by path, not by resemblance -- a neighbouring lockfile or docs page is not exempt", () => {
  for (const file of ["package-lock.json", "docs/commands.md.bak", "docs/commands-old.md", ".changesets/x.md", "pnpm-lock.yaml.orig"]) {
    assert.equal(standingAgainstRegion(file, { region: [], declared: [] }), "outside", file);
  }
});

test("#2417 done-when 4: the exempt set is ONE named constant and every entry carries a reason", () => {
  assert.equal(REGION_EXEMPT.length, 4, "the lockfile, generated output and changesets the ruling names, and each pull request's own `.acceptance/` file (ADR 0044)");
  for (const { entry, reason } of REGION_EXEMPT) {
    assert.ok(entry.length > 0 && reason.length > 20, `\`${entry}\` states why it is exempt`);
  }
});

/**
 * The Region as it stood when the refusal happened: the row's Region was amended later to add a fourth path, so this states the three it had.
 */
const ROW_2167_WHEN_REFUSED = regionBody([".claude/rules/agent-practices.md", "packages/agent-org/src/sessions/prompt-session.ts",
  "packages/lab/src/packaging/prompt-session.test.ts"]);
const PR_2253_AT_A308B8B6 = [".claude/rules/agent-practices.md", "docs/operational-lessons.md",
  "packages/agent-org/src/sessions/prompt-session.ts", "packages/lab/src/packaging/prompt-session.test.ts"];

const WAKE_ENGINEER_ROW = regionBody(["packages/agent-org/docs/roles/engineer.md", "packages/agent-org/docs/roles/sessions.json",
  "packages/agent-org/src/wake.ts", "packages/lab/src/packaging/wake-orders/wake-engineer-brief.test.ts",
  "packages/lab/src/packaging/wake.test.ts", "packages/nvda-worker/CLAUDE.md", "packages/lab/CLAUDE.md",
  "packages/judge/CLAUDE.md"]);
const PR_2408_AT_A0FFB58A = ["packages/agent-org/docs/roles/README.md", "packages/agent-org/docs/roles/engineer.md",
  "packages/agent-org/docs/roles/sessions.json", "packages/agent-org/src/wake.ts", "packages/judge/CLAUDE.md",
  "packages/lab/CLAUDE.md", "packages/lab/src/packaging/wake-orders/wake-engineer-brief.test.ts",
  "packages/lab/src/packaging/wake.test.ts", "packages/nvda-worker/CLAUDE.md"];

const replayCases: ReplayCase[] = [
  {
    name: "#2253 at a308b8b6: the amendment line clears it",
    closes: "Closes #2167",
    rows: { 2167: ROW_2167_WHEN_REFUSED },
    changed: PR_2253_AT_A308B8B6,
    refused: /1 path\(s\) changed outside #2167's Region/,
    refusedPath: /^ {2}docs\/operational-lessons\.md$/m,
    clearing: {
      body: prBody("Closes #2167", `Outside-Region: docs/operational-lessons.md ${EM} the evicted particulars have their mirror there\n`),
      changed: PR_2253_AT_A308B8B6,
    },
    clearedMessage: "the line the author later wrote as a Region amendment clears it",
  },
  {
    name: "#2408 at a0ffb58a (the round that refused): `roles/README.md` is the one path refused; without it, it passes",
    closes: "Closes #2406",
    rows: { 2406: WAKE_ENGINEER_ROW },
    changed: PR_2408_AT_A0FFB58A,
    refused: /1 path\(s\) changed outside #2406's Region/,
    refusedPath: /^ {2}packages\/agent-org\/docs\/roles\/README\.md$/m,
    clearing: {
      body: prBody("Closes #2406"),
      changed: PR_2408_AT_A0FFB58A.filter((f) => !f.endsWith("roles/README.md")),
    },
  },
];
testEach("#2417 REPLAY, #2253 at a308b8b6 (refused by both reviewers): `docs/operational-lessons.md` is the one path refused", replayCases, (testCase) => {
  const result = drive(create(prBody(testCase.closes)), { rows: testCase.rows, changed: testCase.changed });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.deepEqual(result.sent, []);
  assert.match(result.err, testCase.refused);
  assert.match(result.err, testCase.refusedPath);
  const cleared = drive(create(testCase.clearing.body), { rows: testCase.rows, changed: testCase.clearing.changed });
  assert.equal(cleared.code, 0, testCase.clearedMessage ?? cleared.err);
});

test("#2417 done-when 5: the Region is read through `region-paths.ts`, so its forms are honoured (a directory "
  + "entry, a fenced path with no extension) and no second parser exists in pr-open", () => {
  const row = "## Region\n\n```\nscripts/git-hooks/pre-push\n```\n\n- `packages/control/ansible/`\n";
  const result = drive(create(prBody("Closes #9")), { rows: { 9: row },
    changed: ["scripts/git-hooks/pre-push", "packages/control/ansible/roles/x/tasks/main.yml"] });
  assert.equal(result.code, 0, result.err);
  assert.match(PR_OPEN_WHOLE_SOURCE, /import \{[^}]*declaredRegionFiles[^}]*\} from "(?:\.\.\/)+specs\/region-paths\.ts"/);
  assert.doesNotMatch(PR_OPEN_WHOLE_SOURCE, /PATH_IN_PROSE|pathInProse\(|extractRegionSection/, "no second reading of a row's paths");
});

test("#2417 decision 1: `Closes: none` has no row and so no Region: it is NOT checked, and the output says so", () => {
  const result = drive(create(prBody(`Closes: none ${EM} a docs-only change`)), { rows: {}, changed: ["anywhere/at/all.md"] });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /REGION: not checked -- `Closes: none` names no row/);
});

test("#2417 decision 1: several rows closed means the UNION of their Regions", () => {
  const rows = { 1: regionBody(["a/one.md"]), 2: regionBody(["b/two.md"]) };
  const closesBoth = create(prBody("Closes #1, #2"));
  assert.equal(drive(closesBoth, { rows, changed: ["a/one.md", "b/two.md"] }).code, 0);
  assert.equal(drive(closesBoth, { rows, changed: ["a/one.md", "c/three.md"] }).code, EXIT_NOTHING_SENT);
});

test("#2417 decision 3: a row that cannot be READ refuses (absence is not proof), and one with no Region section says so", () => {
  const unread = drive(create(prBody("Closes #404")), { rows: {}, changed: IN_REGION });
  assert.equal(unread.code, EXIT_NOTHING_SENT);
  assert.deepEqual(unread.sent, []);
  assert.match(unread.err, /could not read row #404's body/);
  const noSection = drive(create(prBody("Closes #5")), { rows: { 5: "## What it is\n\nNo Region here.\n" }, changed: IN_REGION });
  assert.equal(noSection.code, 0, noSection.err);
  assert.match(noSection.out, /REGION: not checked -- row #5 has no Region section/);
});

test("#2417: a diff that cannot be READ refuses too, rather than passing on an empty list", () => {
  const verdict = checkRegion(prBody("Closes #2417"), [], {
    git: () => { throw new Error("fatal: bad revision"); }, rowBody: () => ROW[2417], rootFiles: NO_ROOT_FILES });
  assert.match(verdict.refusal ?? "", /could not read the diff origin\/main\.\.\.HEAD/);
});

test("#2417: `--base` names the ref the diff is read against", () => {
  const seen: string[][] = [];
  checkRegion(prBody("Closes #2417"), ["--base", "release"], { git: (a) => { seen.push(a); return ""; },
    rowBody: () => ROW[2417], rootFiles: NO_ROOT_FILES });
  const diff = seen.find((a) => a[0] === "diff") ?? [];
  assert.ok(diff.includes("origin/release...HEAD"), seen.map((a) => a.join(" ")).join(" | "));
});

test("#2417: a body whose `Closes` is missing is left to checkBody's own refusal, and this check says nothing", () => {
  const verdict = checkRegion("## Acceptance\n\nnode -e 1\n", [], { git: () => "", rowBody: () => "", rootFiles: NO_ROOT_FILES });
  assert.deepEqual(verdict, { refusal: null, note: null });
});

test("#2417 WIRING: the shipped entry hands `main` the real row reader, and `main` runs the check before checkBody", async () => {
  const given: MainOptions[] = [];
  await runFromCli({}, { run: (options) => { given.push(options); return 0; } });
  assert.equal(given[0]?.dependencies?.rowBody, defaultRowBody, "without it the guard is off in the CLI, which is the only place it matters");
  assert.equal(given[0]?.dependencies?.verifyStamp, defaultVerifyStamp);
  const refused = drive(create(prBody("Closes #2417")), { rows: ROW, changed: [...IN_REGION, "docs/x.md"] });
  assert.equal(refused.code, EXIT_NOTHING_SENT);
  assert.doesNotMatch(refused.out, /^ACCEPTANCE/m, "the region step refuses before checkBody prints a line");
  const passed = drive(create(prBody("Closes #2417")), { rows: ROW, changed: IN_REGION });
  assert.match(passed.out, /^REGION: [\s\S]*^ACCEPTANCE/m, "control: inside the Region, checkBody's lines follow the region step's");
});

/** The Region paths of a row filed in one repository's tree; `agentOrgRow` puts them under a sentence saying whose root they are relative to. */
const ATOMAUT_ROW_PATHS = ["src/row-file/row-file.ts", "src/packaging/pr-open/pr-open-region.test.ts"];
const agentOrgRow = (stated: string) => `The repository is **\`${stated}\`**; paths are relative to its root.\n\n${regionBody(ATOMAUT_ROW_PATHS)}`;
const CLOSES_STATED_ROW = prBody("Closes a11ign/a11ign#3083");
const inAgentOrg = (body: string) => ["create", "--draft", "--repo", "a11ign/agent-org", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`];

test("#3083 done-when 1: a PR opened in agent-org whose diff is exactly the paths the row names reads them all INSIDE, with no Outside-Region line", () => {
  const result = drive(inAgentOrg(CLOSES_STATED_ROW), { rows: { 3083: agentOrgRow("a11ign/agent-org") }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /REGION: 2 changed path\(s\) .*2 inside, 0 exempt, 0 cleared by an Outside-Region line\./);
});

test("#3083 done-when 1: a path the row does NOT name is still refused, and it is the only one", () => {
  const result = drive(inAgentOrg(CLOSES_STATED_ROW), { rows: { 3083: agentOrgRow("a11ign/agent-org") }, changed: [...ATOMAUT_ROW_PATHS, "src/board.ts"] });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.err, /^ {2}src\/board\.ts$/m);
  assert.doesNotMatch(result.err, /^ {2}src\/row-file\/row-file\.ts$/m, "a path the row names is not listed as an offender");
  assert.match(result.err, /1 path\(s\) changed outside/);
});

test("#3083 done-when 1: the sentence is read for the repository the PR is opened in -- a row stating ANOTHER repository does not widen this tree", () => {
  const result = drive(inAgentOrg(CLOSES_STATED_ROW), { rows: { 3083: agentOrgRow("a11ign/a11ign") }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, EXIT_NOTHING_SENT, "bare paths of a row that states the first repository are that repository's, as before");
  assert.match(result.err, /2 path\(s\) changed outside/);
});

test("#3083 done-when 1: a row stating agent-org, opened WITHOUT --repo (the home tree), reads exactly as it did before", () => {
  const result = drive(create(CLOSES_STATED_ROW), { rows: { 3083: agentOrgRow("a11ign/agent-org") }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /2 inside, 0 exempt, 0 cleared/, "a bare entry is the first repository's tree here, as #2617 pinned");
});

test("#3083 done-when 1: a row of the home repository is read byte for byte as before, with or without the sentence", () => {
  const plain = drive(create(prBody("Closes #2417")), { rows: ROW, changed: IN_REGION });
  const stating = drive(create(prBody("Closes #2417")), { rows: { 2417: `The repository is **\`a11ign/a11ign\`**.\n\n${ROW[2417]}` }, changed: IN_REGION });
  assert.equal(plain.code, 0, plain.err);
  assert.equal(stating.out, plain.out);
  assert.deepEqual(stating.sent, plain.sent);
});

test("#3083 WIRING: the sentence is read by the one `statedRepository` in row-file.ts, never a second copy of its pattern in pr-open", () => {
  assert.match(PR_OPEN_WHOLE_SOURCE, /statedRepository/);
  assert.doesNotMatch(PR_OPEN_WHOLE_SOURCE, /repository is\\s/i, "no second reading of the sentence");
});

const CLOSES_QUALIFIED_ROW = prBody("Closes a11ign/agent-org#805");
const BARE_REGION_ROW = regionBody(ATOMAUT_ROW_PATHS);

test("#1182 done-when 1: a PR opened in agent-org for a row qualified to agent-org, with bare Region paths, reads them INSIDE with no Outside-Region line", () => {
  const result = drive(inAgentOrg(CLOSES_QUALIFIED_ROW), { rows: { 805: BARE_REGION_ROW }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /REGION: 2 changed path\(s\) .*2 inside, 0 exempt, 0 cleared by an Outside-Region line\./);
  assert.doesNotMatch(result.out + result.err, /Outside-Region:/);
});

test("#1182 done-when 2: a path the qualified row does NOT name is still refused, and it is the only one", () => {
  const result = drive(inAgentOrg(CLOSES_QUALIFIED_ROW), { rows: { 805: BARE_REGION_ROW }, changed: [...ATOMAUT_ROW_PATHS, "src/board.ts"] });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.err, /^ {2}src\/board\.ts$/m);
  assert.doesNotMatch(result.err, /^ {2}src\/row-file\/row-file\.ts$/m);
  assert.match(result.err, /1 path\(s\) changed outside/);
});

test("#1182 done-when 2: a path keyed to ANOTHER repository in the row is still refused, though the bare path beside it is covered", () => {
  const keyed = regionBody(["nvda-worker:src/row-file/row-file.ts", "src/packaging/pr-open/pr-open-region.test.ts"]);
  const result = drive(inAgentOrg(CLOSES_QUALIFIED_ROW), { rows: { 805: keyed }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.err, /^ {2}src\/row-file\/row-file\.ts$/m, "a path keyed to another repository covers nothing in this tree");
  assert.doesNotMatch(result.err, /^ {2}src\/packaging\/pr-open\/pr-open-region\.test\.ts$/m);
});

test("#1182: a row of the home repository is still the first repository's, so its bare paths are refused in agent-org", () => {
  const result = drive(inAgentOrg(prBody("Closes a11ign/a11ign#805")), { rows: { 805: BARE_REGION_ROW }, changed: ATOMAUT_ROW_PATHS });
  assert.equal(result.code, EXIT_NOTHING_SENT, "a row of the home repository's bare paths are the home tree's, not agent-org's");
  assert.match(result.err, /2 path\(s\) changed outside/);
});

const ATOMAUT_ORIGINS = ["https://github.com/a11ign/agent-org", "https://github.com/a11ign/agent-org.git", "git@github.com:a11ign/agent-org.git\n"];
const PREFIXED_PATHS = ["agent-org:src/row-file/row-file.ts", "agent-org:src/packaging/pr-open/pr-open-region.test.ts"];
const PREFIXED_ROW = regionBody(PREFIXED_PATHS);
const CLOSES_PREFIXED_ROW = prBody("Closes a11ign/a11ign#3149");
const FILE_PATHS = ["src/row-file/row-file.ts", "src/packaging/pr-open/pr-open-region.test.ts"];

for (const origin of ATOMAUT_ORIGINS) {
  test(`#3149 done-when 1: from an agent-org checkout (origin ${JSON.stringify(origin)}) WITHOUT --repo, the refusal names \`--repo a11ign/agent-org\``, () => {
    const result = drive(create(CLOSES_PREFIXED_ROW), { rows: { 3149: PREFIXED_ROW }, changed: FILE_PATHS, origin });
    assert.equal(result.code, EXIT_NOTHING_SENT);
    assert.match(result.err, /--repo a11ign\/agent-org/);
    assert.match(result.err, /BEFORE writing any Outside-Region line/);
  });
}

test("#3149 done-when 1: the hint is for a checkout that LEFT THE FLAG OFF -- with --repo passed, the same diff passes and prints none", () => {
  const result = drive(inAgentOrg(prBody("Closes a11ign/a11ign#3149")), { rows: { 3149: PREFIXED_ROW }, changed: FILE_PATHS, origin: ATOMAUT_ORIGINS[0] });
  assert.equal(result.code, 0, result.err);
  const refused = drive(inAgentOrg(CLOSES_PREFIXED_ROW), { rows: { 3149: PREFIXED_ROW }, changed: [...FILE_PATHS, "src/board.ts"], origin: ATOMAUT_ORIGINS[0] });
  assert.equal(refused.code, EXIT_NOTHING_SENT);
  assert.doesNotMatch(refused.err, /--repo was not passed|`--repo` was not passed/, "the flag WAS passed, so it is not claimed missing");
});

test("#3149 done-when 1: no hint when origin is the project's own repository, is not a declared repository, or cannot be read", () => {
  for (const origin of ["https://github.com/a11ign/a11ign", "https://github.com/someone/else", "deadbeef"]) {
    assertNoHintFromOrigin(origin);
  }
  const unreadable = checkRegion(CLOSES_PREFIXED_ROW, [], { rowBody: () => PREFIXED_ROW, rootFiles: NO_ROOT_FILES,
    git: (arguments_) => { if (arguments_[0] === "remote") throw new Error("no origin"); return FILE_PATHS.join("\0"); } });
  assert.match(unreadable.refusal ?? "", /changed outside/, "an unreadable origin loses the hint and keeps the refusal");
  assert.doesNotMatch(unreadable.refusal ?? "", /was not passed/);
});

test("#3149 done-when 2: a Region path written with a trailing `(new)` is read as the path, prefixed or bare, and a prose line still declares nothing", () => {
  const body = regionBody(["agent-org:src/packaging/x.test.ts (new)", "- `packages/lab/src/y.ts` (new file)", "agent-org:src/z.mjs",
    "agent-org:src/w.mjs is the file to change (new)"]);
  const declared = declaredRegionFiles(body, { rootFiles: NO_ROOT_FILES }) ?? [];
  assert.deepEqual([...declared].toSorted(compareCodeUnits),["agent-org:src/packaging/x.test.ts", "agent-org:src/z.mjs", "packages/lab/src/y.ts"]);
});

test("#3149 done-when 2: the row #3134 was filed with is read whole -- its `(new)` path is INSIDE, not refused", () => {
  const row = regionBody(["agent-org:.github/workflows/release.yml", "agent-org:src/packaging/release/release-safety.test.ts",
    "agent-org:src/packaging/release/release-triggers-itself.test.ts (new)"]);
  const changed = [".github/workflows/release.yml", "src/packaging/release/release-safety.test.ts", "src/packaging/release/release-triggers-itself.test.ts"];
  const declared = "Closes a11ign/a11ign#3134\n\nFlag: none -- a test of the Region, not of a flag\nHealth-signals: release-failures\nRevert: revert this pull request";
  const result = drive(inAgentOrg(prBody(declared)), { rows: { 3134: row }, changed });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /3 inside, 0 exempt, 0 cleared/);
});

const HEY_393_ROW_BODY = () => "## Region\n\n- `middleware/bundle/build.sh`\n- `middleware/bundle/test_bundle.py`\n";

test("HEY-393: a row's exact files are read by the root folders of the tree `pr:open` runs in, not the project's", () => {
  const files = ["middleware/bundle/build.sh", "middleware/bundle/test_bundle.py"];
  const changes = gitFor(files);
  const git = (arguments_: string[]) => (arguments_[0] === "ls-tree" ? "040000 tree aa\tmiddleware\0" : changes(arguments_));
  const verdict = checkRegion(prBody("Closes #2417"), [], { git, rowBody: HEY_393_ROW_BODY, rootFiles: NO_ROOT_FILES, code: [] });
  assert.equal(verdict.refusal, null, String(verdict.refusal));
  assert.match(String(verdict.note), /2 inside, 0 exempt, 0 cleared/);
});

test("HEY-462: a backticked Outside-Region path with a space clears exactly itself, also when its name holds an em dash, and unquoted it is ignored", () => {
  const named = `docs/My File ${EM} draft.md`;
  const changed = [...IN_REGION, named, "docs/My File.md"];
  const one = drive(create(prBody("Closes #2417", `Outside-Region: \`${named}\` ${EM} the reason\n`)), { rows: ROW, changed });
  assert.equal(one.code, EXIT_NOTHING_SENT);
  assert.match(one.err, /REFUSED -- 1 path\(s\)/);
  assert.match(one.err, /^ {2}docs\/My File\.md$/m);
  assert.deepEqual(outsideRegionDeclarations(`Outside-Region: \`${named}\` ${EM} why`), { declared: [{ path: named, reason: "why" }], malformed: [] });
  assert.deepEqual(outsideRegionDeclarations(`Outside-Region: \`café\` ${EM} why`).declared, [{ path: "café", reason: "why" }], "a name with no slash or dot, which a Region does not read");
  const unquoted = `Outside-Region: docs/My File.md ${EM} why`;
  assert.deepEqual(outsideRegionDeclarations(unquoted), { declared: [], malformed: [unquoted] });
  const padded = `Outside-Region: \` docs/a.md \` ${EM} why`;
  assert.deepEqual(outsideRegionDeclarations(padded), { declared: [], malformed: [padded] });
});
