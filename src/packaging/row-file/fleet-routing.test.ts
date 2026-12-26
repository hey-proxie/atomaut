// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for how a filing routes a row to the fleet, the lab or a lane, from its Region, its Acceptance and its declared answer, and for directory Regions.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { testEachWith } from "../../lib/test-each.ts";
import { regionRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { NOT_A_COMMIT } from "../../specs/region-paths.ts";
import { startability, subjectAndRegionFacts } from "../../row-reachability-program.ts";
import { declarationDisagreement, fleetOrLabAcceptance, untrimmedFleetMention } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { directoryRegionWarning, slashlessDirectoryWarning, unrecognisedRegionWarning } from "../../row-file/issue-body-and-region-checks.ts";
import { withAcceptanceLane } from "../../row-file/roadmap-and-milestone-checks.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { COMPLETE_BODY, SKIP_NO_PACKAGES, SKIP_NO_RESOURCES, fileCapturingStderr, testInProject } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


/** A tracked directory one level under a top-level name, since the tool's own checkout has no `docs/adr`. */
const DIRECTORY_PROJECT: Record<string, string> = { "docs/adr/0001-record.md": "x\n" };

/**
 * Every way of writing a directory is a cell, and the spellings differ on whether the directory is alone on its line or inside a prose sentence. The directory is one level down on purpose: a top-level name such as `docs/` passed while the defect was live.
 */
const DIRECTORY_SPELLINGS = {
  fenced: (p: string) => `## Region\n\n\`\`\`\n${p}\n\`\`\`\n`,
  "bare line": (p: string) => `## Region\n\n${p}\n`,
  "backticked line": (p: string) => `## Region\n\n\`${p}\`\n`,
  bullet: (p: string) => `## Region\n\n- \`${p}\`\n`,
  "in a prose sentence": (p: string) => `## Region\n\nOnly \`${p}\` is touched.\n`,
};

/**
 * Asserts that a directory Region spelled `body` draws exactly one warning, and returns the cell's name.
 * @param shape the spelling's name
 * @param body the row body that spells the Region
 * @param slash the trailing slash the spelling ends with, or none
 */
function assertOneDirectoryWarning(shape: string, body: string, slash: string): string {
  const spoke = [
    directoryRegionWarning(body) ? "reserves" : null,
    unrecognisedRegionWarning(body) ? "stray" : null,
    slashlessDirectoryWarning(body) ? "slashless" : null,
  ].filter(Boolean);
  assert.equal(spoke.length, 1,
    `${shape} + ${slash || "no slash"}: expected exactly one warning, got ${spoke.length} `
    + `(${spoke.join(" and ") || "silence"}). Two is the contradiction this row fixed; none is the `
    + `cell an author lands on by following it.`);
  return `${shape}/${slash || "none"}`;
}

testInProject("#1193 clause 4: every spelling of a directory Region gets EXACTLY ONE witness", DIRECTORY_PROJECT, () => {
  const cells: string[] = [];
  for (const [shape, write] of Object.entries(DIRECTORY_SPELLINGS)) {
    for (const slash of ["/", ""]) {
      cells.push(assertOneDirectoryWarning(shape, write(`docs/adr${slash}`), slash));
    }
  }
  assert.equal(cells.length, 10, "five shapes times two spellings -- if this moved, so did the claim");
});

test("#1193 clause 5: a top-level directory keeps producing exactly one warning", () => {
  const body = "## Region\n\n```\ndocs/\n```\n";
  assert.ok(directoryRegionWarning(body), "docs/ reserves every file beneath it and must still say so");
  assert.equal(unrecognisedRegionWarning(body), null);
  assert.equal(slashlessDirectoryWarning(body), null);
});

test("#1241: a pathless row whose acceptance reaches the fleet gets lane:orchestrator", { skip: SKIP_NO_RESOURCES }, () => {
  const body = "## Region\n\nits deliverable is not a commit\n\n## Acceptance\n\n```\n"
    + "npm run fleet:provision -- --limit=a11y-worker-2\n```\n";
  assert.match(String(fleetOrLabAcceptance(body)), /reaches the fleet/,
    "a fleet command in the acceptance names the row's owner, where the Region names nobody");
});

test("#1241: the lab is its own reason, and an ordinary row gets neither", { skip: SKIP_NO_RESOURCES }, () => {
  const lab = "## Acceptance\n\n```\nnpm run lab:job -- -e job=train\n```\n";
  assert.match(String(fleetOrLabAcceptance(lab)), /reaches the lab/,
    "the reason is the matched pattern's own, not a generic 'needs hardware'");
  const plain = "## Acceptance\n\n```\nnpx tsx --test packages/lab/src/packaging/row-file/row-file.test.ts\n```\n";
  assert.equal(fleetOrLabAcceptance(plain), null,
    "an ordinary acceptance must not route a row away from the engineer who can run it");
});

test("#1241: it reads the COMMANDS list, and a prose line IS one of those", { skip: SKIP_NO_RESOURCES }, () => {
  const prose = "## Acceptance\n\nSomebody should run `npm run fleet:provision` at some point.\n";
  assert.match(String(fleetOrLabAcceptance(prose)), /reaches the fleet/,
    "a prose line is in the commands list, so it routes -- deliberately, and in the safe direction");
});

test("#1241: the two rows this was filed on are both routed", { skip: SKIP_NO_RESOURCES }, () => {
  const systemdRow = "## Acceptance\n\n1. A systemd USER timer on `agents` at 07:10 London running "
    + "`gh workflow run board-report.yml`.\n";
  const labRow = "## Acceptance\n\n**Not a test.** This row closes when:\n\n1. A destination exists.\n"
    + "2. `A11Y_CORPUS_REMOTE` is set on the lab.\n";
  assert.match(String(fleetOrLabAcceptance(systemdRow)), /systemd unit on the control host/,
    "#1234's shape: no `fleet:` or `lab:` command anywhere, and still orchestrator's");
  assert.match(String(fleetOrLabAcceptance(labRow)), /corpus backup|on the lab/,
    "#1042's shape: a destination somebody provisions and a verify only the lab can run");
});

test("#1241: a clause below the first line is still read", { skip: SKIP_NO_RESOURCES }, () => {
  const body = "## Acceptance\n\n**Not a test.** It closes when:\n\n1. A thing exists.\n"
    + "2. Another thing.\n3. `npm run fleet:status` reports every box green.\n";
  assert.match(String(fleetOrLabAcceptance(body)), /reaches the fleet/,
    "reading only the first line is what made both founding cases answer null");
});

/**
 * An Acceptance whose bullet names the Proxmox key only as the subject of a test, so it routes nothing. In a fence or a numbered clause the same name would be the work.
 */
const ROW_1911_ACCEPTANCE = "## Acceptance\n\n```bash\n"
  + "npx rstest run --config scripts/rstest/rstest.config.ts \\\n"
  + "  --include packages/lab/src/gates/corpus-release-nightly.test.ts \\\n"
  + "  --include packages/lab/src/packaging/host-units.test.ts\n```\n\n"
  + "The run passes, and it includes at least two new tests:\n"
  + "- One asserts that the script exits 2 with the `fleet.env` refusal when `A11Y_PVE_KEY` is absent.\n"
  + "- One asserts that the fetch-failure refusal carries text that the failing command wrote only to stdout.\n";

test("#1912: #1911's Acceptance -- the Proxmox key named only in a bullet -- derives no fleet/lab reason", { skip: SKIP_NO_RESOURCES }, () => {
  assert.equal(fleetOrLabAcceptance(ROW_1911_ACCEPTANCE), null,
    "a bullet saying what a unit test asserts about the key is not the row using the key");
  assert.match(String(untrimmedFleetMention(ROW_1911_ACCEPTANCE)?.reason), /Proxmox key/,
    "the one case the bullet rule can get wrong is reported, never silent");
});

test("#1912: the same name in a fence or a numbered clause still routes", { skip: SKIP_NO_RESOURCES }, () => {
  const fenced = "## Acceptance\n\n```bash\nssh -i \"$A11Y_PVE_KEY\" root@pve true\n```\n";
  const numbered = "## Acceptance\n\n1. `A11Y_PVE_KEY` opens a shell on the Proxmox host.\n";
  const fencedBullet = "## Acceptance\n\n```yaml\n- systemctl --user enable board.timer\n```\n";
  for (const body of [fenced, numbered]) {
    assert.match(String(fleetOrLabAcceptance(body)), /Proxmox key/, body);
    assert.equal(untrimmedFleetMention(body), null, "a routed row has nothing to warn about");
  }
  assert.match(String(fleetOrLabAcceptance(fencedBullet)), /systemd/,
    "a dash inside a code fence is YAML, not a bullet");
});

test("#1912: an INVOCATION in a bullet still routes -- only named things are read as a test's subject", { skip: SKIP_NO_RESOURCES }, () => {
  const body = "## Acceptance\n\nThe run passes and includes:\n- `npm run fleet:status` reports every box green\n";
  assert.match(String(fleetOrLabAcceptance(body)), /reaches the fleet/,
    "`fleet:status` in any sentence is somebody running it; the bullet rule is for the five named patterns");
});

const WRAPPED_1911 = "## Acceptance\n\n```bash\nnpx rstest run\n```\n\nThe run passes, and it includes:\n"
  + "- One asserts that the script exits 2 with the `fleet.env` refusal when\n"
  + "  `A11Y_PVE_KEY` is absent.\n";

test("#1914: a WRAPPED bullet is prose on every line -- its continuation does not route", { skip: SKIP_NO_RESOURCES }, () => {
  const lazy = WRAPPED_1911.replace("\n  `A11Y_PVE_KEY`", "\n`A11Y_PVE_KEY`");
  const secondParagraph = WRAPPED_1911.replace("\n  `A11Y_PVE_KEY`", "\n\n  `A11Y_PVE_KEY`");
  assert.notEqual(lazy, WRAPPED_1911, "the lazy-continuation replacement landed");
  assert.notEqual(secondParagraph, WRAPPED_1911, "the second-paragraph replacement landed");
  for (const body of [WRAPPED_1911, lazy, secondParagraph]) {
    assert.equal(fleetOrLabAcceptance(body), null, body);
    assert.match(String(untrimmedFleetMention(body)?.reason), /Proxmox key/, "and the warning still fires");
  }
});

test("#1914: a bullet item ENDS at a numbered clause, a heading, or a blank line then unindented text", { skip: SKIP_NO_RESOURCES }, () => {
  const bullet = "## Acceptance\n\n- One asserts the refusal.\n";
  const numbered = bullet + "1. `A11Y_PVE_KEY` opens a shell on the Proxmox host.\n";
  const paragraph = bullet + "\n`A11Y_PVE_KEY` opens a shell on the Proxmox host.\n";
  const fence = bullet + "```bash\nssh -i \"$A11Y_PVE_KEY\" root@pve true\n```\n";
  for (const body of [numbered, paragraph, fence]) {
    assert.match(String(fleetOrLabAcceptance(body)), /Proxmox key/, body);
  }
});

test("#1914: a fence ENDS the bullet item -- an unindented sentence after the closing fence is read", { skip: SKIP_NO_RESOURCES }, () => {
  const body = "## Acceptance\n\n- the run passes\n```bash\nnpm test\n```\n`A11Y_PVE_KEY` is set on the lab host.\n";
  assert.match(String(fleetOrLabAcceptance(body)), /Proxmox key/, body);
  assert.equal(untrimmedFleetMention(body), null, "and no bullet warning: that sentence was never a bullet");
});

test("#1912: row-file never emits lane:any together with another lane: label", () => {
  assert.deepEqual(withAcceptanceLane(["lane:any"], "reaches the fleet"), ["lane:orchestrator"],
    "#1911 came out `lane:any, lane:orchestrator` -- an answer and its negation");
  assert.deepEqual(withAcceptanceLane(["lane:ceo"], "reaches the fleet"), ["lane:ceo", "lane:orchestrator"],
    "a path lane is a second real answer (#1241) and is kept");
  assert.deepEqual(withAcceptanceLane(["lane:orchestrator"], "reaches the fleet"), ["lane:orchestrator"]);
  assert.deepEqual(withAcceptanceLane(["lane:any"], null), ["lane:any"], "no fleet reason, nothing changes");
});

const ROW_1984_SPAN = "## Acceptance\n\n```\nnpx rstest run --include packages/lab/src/packaging/foo.ts\n```\n\n"
  + "**Not in scope:** the `A11IGN_BOT_TOKEN` secret and whether it should be a machine user; what the\n"
  + "check *works* as opposed to which token it is; and the three systemd units, done in #1982.\n";

test("#1988: a NAMED pattern only in the scope-disclaiming paragraph does not route the row", { skip: SKIP_NO_RESOURCES }, () => {
  const body = COMPLETE_BODY.replace("## Acceptance\n\n```\nnpx tsx --test x\n```\n", () => ROW_1984_SPAN);
  assert.notEqual(body, COMPLETE_BODY, "the Acceptance replacement landed");
  assert.equal(fleetOrLabAcceptance(body), null,
    "the row says the systemd units are somebody else's and already done; that is not the row doing them");
  assert.deepEqual(untrimmedFleetMention(body),
    { reason: "installs or reads a systemd unit on the control host", form: "scope disclaimer" },
    "and the trim that swallowed it is named, because a silent trim is the defect #1912 closed");
});

/** A row whose Acceptance is `npx rstest run`, followed by `middle`. */
const span = (middle: string) => `## Acceptance\n\n\`\`\`\nnpx rstest run\n\`\`\`\n\n${middle}`;

/**
 * A row with a real systemd dependency routes to the orchestrator, whichever side of the disclaimer the clause sits.
 * @param order the Done-when clause and the disclaimer, in the order the row states them
 */
function assertRoutedWhicheverSide(order: string): void {
  const acceptance = String(fleetOrLabAcceptance(span(order)));
  assert.match(acceptance, /systemd unit on the control host/,
    `a row stating a real dependency is orchestrator's, whichever side of the disclaimer it sits:\n${order}`);
  assert.equal(untrimmedFleetMention(span(order)), null, "a routed row has nothing to warn about");
}

test("#1988: a Done-when clause naming hardware still routes, before or after the same disclaimer", { skip: SKIP_NO_RESOURCES }, () => {
  const disclaimer = "**Not in scope:** the three systemd units, done in #1982.\n";
  const clause = "**Done when** it holds:\n\n1. A systemd USER timer on `agents` runs the report.\n";
  for (const order of [`${clause}\n${disclaimer}`, `${disclaimer}\n${clause}`]) assertRoutedWhicheverSide(order);
  assert.equal(fleetOrLabAcceptance(span(disclaimer)), null,
    "and with the clause gone the only mention left is the row disclaiming the work -- this is the "
    + "positive control for that null, in the same run and over the same disclaimer");
});

test("#1988: an INVOCATION in the disclaimer still routes -- only NAMED things are trimmed", { skip: SKIP_NO_RESOURCES }, () => {
  const body = "## Acceptance\n\n```\nnpx rstest run\n```\n\n**Not in scope:** `npm run fleet:status`, which #1982 covers.\n";
  assert.match(String(fleetOrLabAcceptance(body)), /reaches the fleet/,
    "a colon-suffixed script name is an invocation wherever it appears; the trim is for the five named patterns");
});

test("#1988: createIssue on a disclaimer-only systemd mention files lane:any and NAMES the trim", { skip: SKIP_NO_PACKAGES }, () => {
  const body = COMPLETE_BODY.replace("## Acceptance\n\n```\nnpx tsx --test x\n```\n", () => ROW_1984_SPAN);
  const { code, stderr, ensured } = fileCapturingStderr(body, ["backlog", "lane:any"]);
  assert.equal(code, 0, stderr);
  assert.deepEqual(ensured, ["backlog", "lane:any"],
    "#1984 lost its lane:any to this sentence and had to be re-laned by hand");
  assert.match(stderr, /NOT routed to orchestrator -- a scope disclaimer in the Acceptance names something that installs or reads a systemd unit/,
    "the second trim is reported through the real filing path, and says WHICH trim it was");
  assert.match(stderr, /say so outside that paragraph/, "and the message is followable, like the bullet one");
  assert.doesNotMatch(stderr, /a bullet in the Acceptance/, "naming the wrong trim sends the filer to the wrong fix");
  assert.doesNotMatch(stderr, /lane:orchestrator added/);
});

testEachWith({ title: "#1912: createIssue files a fleet-Acceptance row with lane:orchestrator and without lane:any, and says why", skip: SKIP_NO_PACKAGES, cases: [
  {
    name: "#1912: a fleet Acceptance replaces lane:any with lane:orchestrator",
    from: "npx tsx --test x",
    to: "npm run fleet:status",
    labels: ["backlog", "lane:orchestrator"],
    expected: ["backlog", "lane:orchestrator"],
    expectedMessage: "`happyDeps` derives lane:any from the Region; the fleet Acceptance must REPLACE it, not sit beside it",
    says: [{
      pattern: /lane:orchestrator added -- the Acceptance reaches the fleet/,
      message: "#1911 was routed with nothing saying why; the filer must see the pattern that did it",
    }],
    notSays: [{ pattern: /NOT routed/ }],
  },
  {
    name: "#1914: createIssue on a bullet-only Proxmox mention files lane:any and WARNS on stderr",
    from: "## Acceptance\n\n```\nnpx tsx --test x\n```\n",
    to: WRAPPED_1911,
    labels: ["backlog", "lane:any"],
    expected: ["backlog", "lane:any"],
    expectedMessage: "a bullet describing a test does not route the row",
    says: [
      {
        pattern: /NOT routed to orchestrator -- a bullet in the Acceptance names something that uses the Proxmox key/,
        message: "the one case the bullet rule can get wrong is said out loud, through the real filing path",
      },
      { pattern: /write that step as a numbered clause/, message: "and the refusal-shaped message is followable" },
    ],
    notSays: [{ pattern: /lane:orchestrator added/ }],
  },
], body: (scenario) => {
  const body = COMPLETE_BODY.replace(scenario.from, () => scenario.to);
  assert.notEqual(body, COMPLETE_BODY, "the Acceptance replacement landed");
  const { code, stderr, ensured } = fileCapturingStderr(body, scenario.labels);
  assert.equal(code, 0);
  assert.deepEqual(ensured, scenario.expected, scenario.expectedMessage);
  for (const s of scenario.says) assert.match(stderr, s.pattern, s.message);
  for (const s of scenario.notSays) assert.doesNotMatch(stderr, s.pattern);
} });

const ROW_2174_NUMBERED = "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n"
  + "Offline; no fleet, no host, no lab. The run passes and includes:\n\n"
  + "1. A host with drift produces an ORDER. Given a fake `systemctl` and a fake installed directory in "
  + "which one shipped unit differs, the gate emits a wake order naming the drifting unit.\n"
  + "2. A clean host produces NO order, asserted separately from an unaskable machine.\n\n";

/**
 * The section a row answers the fleet question in. The answer decides for the five named patterns, and a named pattern is the backstop only for a row that says nothing.
 * @param answer the row's answer, as written
 */
const FLEET_SECTION = (answer: string) => `## Does the acceptance need the fleet or the lab?\n\n${answer}\n`;

const row2174 = (answer: string | null) => COMPLETE_BODY
  .replace("## Acceptance\n\n```\nnpx tsx --test x\n```\n\n", () => ROW_2174_NUMBERED)
  + (answer === null ? "" : `\n${FLEET_SECTION(answer)}`);

const DECLARES_NO = "**No.** Pure body-parsing and its tests.";

test("#2175: a row answering No is NOT routed by a named pattern in a numbered clause -- #2174's own text", { skip: SKIP_NO_RESOURCES }, () => {
  assert.notEqual(row2174(null), COMPLETE_BODY, "the Acceptance replacement landed");
  const withoutDeclaration = String(fleetOrLabAcceptance(row2174(null)));
  assert.match(withoutDeclaration, /drives systemd on the control host/,
    "THE CONTROL, over the same body: without the declaration the numbered clause routes, as it always has");
  assert.equal(fleetOrLabAcceptance(row2174(DECLARES_NO)), null,
    "the row said No, and a test double named in a numbered clause is not the row driving systemd");
});

test("#2175: a row answering Yes IS routed even when no pattern matches anywhere in it", { skip: SKIP_NO_RESOURCES }, () => {
  const body = COMPLETE_BODY + `\n${FLEET_SECTION("Yes — cannot start until the orchestrator frees a worker")}`;
  assert.match(String(fleetOrLabAcceptance(body)), /declared.*need the fleet or the lab/,
    "the direction that failed silently: nothing in the body matched, so the deriver answered null and "
    + "looked exactly like it does for a row that is lane:any");
  assert.equal(fleetOrLabAcceptance(COMPLETE_BODY), null, "and the same body without the answer is null");
  const both = COMPLETE_BODY.replace("npx tsx --test x", "npm run fleet:status") + `\n${FLEET_SECTION("Yes.")}`;
  assert.match(String(fleetOrLabAcceptance(both)), /reaches the fleet/,
    "when a pattern ALSO matches, the specific reason wins over the generic declared one");
});

/** A body whose answer is `answer` (or none) still routes by the pattern path, and nothing is declared to disagree with it. */
function assertPatternPathUntouched(answer: string | null): void {
  const acceptance = String(fleetOrLabAcceptance(row2174(answer)));
  assert.match(acceptance, /drives systemd on the control host/,
    `${answer}: the pattern path is untouched -- this is the compatibility clause`);
  assert.equal(declarationDisagreement(row2174(answer)), null, `${answer}: nothing declared, nothing to disagree with`);
}

test("#2175: a body with no answer, or one that is not an unambiguous No or Yes, derives exactly as before", { skip: SKIP_NO_RESOURCES }, () => {
  const forms = [null, "Partly — offline step given above, fleet step named as what remains",
    "The lab only -- `training:generate` touches no worker."];
  for (const answer of forms) assertPatternPathUntouched(answer);
  const plain = COMPLETE_BODY + `\n${FLEET_SECTION("Partly — offline step given above")}`;
  assert.equal(fleetOrLabAcceptance(plain), null, "and a body no pattern matches still answers null");
});

test("#2175: an INVOCATION under a No still routes -- the declaration outranks only the five named patterns", { skip: SKIP_NO_RESOURCES }, () => {
  const body = COMPLETE_BODY.replace("npx tsx --test x", "npm run fleet:status") + `\n${FLEET_SECTION(DECLARES_NO)}`;
  assert.match(String(fleetOrLabAcceptance(body)), /reaches the fleet/,
    "`fleet:status` in an Acceptance is somebody running it whatever the row says (#1912's ground); a "
    + "row that says No and runs it is the disagreement worth a human's eye, and under-routing it is silent");
});

test("#2175: a disagreement between the declaration and the patterns is NAMED, whichever way it resolved", { skip: SKIP_NO_RESOURCES }, () => {
  assert.equal(untrimmedFleetMention(row2174(DECLARES_NO)), null,
    "under a declared No the DECLARATION decided; the bullet/disclaimer reader must not also speak, and if it did "
    + "it would name the wrong trim -- a numbered clause is not a bullet. (`createIssue` masks this by printing "
    + "the disagreement first, so only a direct call sees it)");
  assert.equal(untrimmedFleetMention(row2174(null)), null, "and without a declaration a numbered clause routes, so there is nothing to warn about");
  assert.deepEqual(declarationDisagreement(row2174(DECLARES_NO)),
    { declared: "no", routed: false, reason: "drives systemd on the control host, which only `orchestrator` reaches" },
    "No, and a named pattern matched: not routed, and the pattern that lost is named");
  const invoked = COMPLETE_BODY.replace("npx tsx --test x", "npm run fleet:status") + `\n${FLEET_SECTION(DECLARES_NO)}`;
  assert.deepEqual(declarationDisagreement(invoked),
    { declared: "no", routed: true, reason: "reaches the fleet -- a GitHub runner has no Windows worker" },
    "No, and an invocation matched: routed anyway, and the pattern that won is named");
  assert.deepEqual(declarationDisagreement(COMPLETE_BODY + `\n${FLEET_SECTION("Yes.")}`),
    { declared: "yes", routed: true, reason: null }, "Yes, and no pattern matched: routed by the declaration alone");
  assert.equal(declarationDisagreement(COMPLETE_BODY + `\n${FLEET_SECTION(DECLARES_NO)}`), null, "No and nothing matched agree");
  assert.equal(declarationDisagreement(
    COMPLETE_BODY.replace("npx tsx --test x", "npm run fleet:status") + `\n${FLEET_SECTION("Yes.")}`), null,
  "Yes and a pattern matched agree");
});

test("#2175: createIssue on #2174's shape files lane:any and SAYS the declaration decided it", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, stderr, ensured } = fileCapturingStderr(row2174(DECLARES_NO), ["backlog", "lane:any"]);
  assert.equal(code, 0, stderr);
  assert.deepEqual(ensured, ["backlog", "lane:any"],
    "#2174 was re-laned by hand the minute it was filed; the row's own answer keeps it lane:any");
  assert.match(stderr, /NOT routed to orchestrator -- the row declares "No" to "Does the acceptance need the fleet or the lab\?"/);
  assert.match(stderr, /names something that drives systemd on the control host/, "and it names the pattern that lost");
  assert.match(stderr, /If the row DOES need it, change the answer/, "and the message is followable");
  assert.doesNotMatch(stderr, /lane:orchestrator added|a bullet in the Acceptance|a scope disclaimer/,
    "one line, and the right trim: the bullet and disclaimer warnings would send the filer to the wrong fix");
});

test("#2175: createIssue on a Yes with no pattern files lane:orchestrator, without lane:any, and says why", { skip: SKIP_NO_PACKAGES }, () => {
  const body = COMPLETE_BODY + `\n${FLEET_SECTION("Yes — cannot start until the orchestrator frees a worker")}`;
  const { code, stderr, ensured } = fileCapturingStderr(body, ["backlog", "lane:orchestrator"]);
  assert.equal(code, 0, stderr);
  assert.deepEqual(ensured, ["backlog", "lane:orchestrator"], "`happyDeps` derives lane:any; the answer REPLACES it");
  assert.match(stderr, /lane:orchestrator added -- the row declares "Yes" to "Does the acceptance need the fleet or the lab\?", though no pattern/);
});

test("#2175: createIssue on a No that still runs an invocation routes it AND prints the disagreement", { skip: SKIP_NO_PACKAGES }, () => {
  const body = COMPLETE_BODY.replace("npx tsx --test x", "npm run fleet:status") + `\n${FLEET_SECTION(DECLARES_NO)}`;
  const { code, stderr, ensured } = fileCapturingStderr(body, ["backlog", "lane:orchestrator"]);
  assert.equal(code, 0, stderr);
  assert.deepEqual(ensured, ["backlog", "lane:orchestrator"]);
  assert.match(stderr, /lane:orchestrator added although the row declares "No" to "Does the acceptance need the fleet or the lab\?" -- the Acceptance reaches the fleet/);
});

const noteOf = (body: string) => {
  const facts = subjectAndRegionFacts(body, { run: () => "", refs: () => [], state: () => "no PR" });
  return startability({ row: 1, ...facts, state: "OPEN" }).lines.join("\n");
};

test("#2177: a body row-file accepts is one row-reachability calls declared, and a refused one still warns", () => {
  const sentence = NOT_A_COMMIT.source;
  assert.equal(new RegExp(sentence, "i").test(sentence), true, "the exported spelling is a plain sentence");
  const tail = "\n\n## Acceptance\nNot a test.\n\n## Open-check\nn/a\n";
  const accepted = [
    `## What it is\nx\n\n## Region\n${sentence}.${tail}`,
    `## What it is\nx\n\n**Region:** ${sentence}.${tail}`,
  ];
  const refused = [
    `## What it is\nx\n\n## Region\nThe destination.\n\n### Why\n${sentence}.${tail}`,
    `## What it is\n${sentence}, they said.\n\n## Region\nThe destination.${tail}`,
  ];
  for (const body of accepted) {
    assert.equal(regionRefusalReason(body), null);
    assert.match(noteOf(body + " `someSymbolName`"), /declares `its deliverable is not a commit`/);
  }
  for (const body of refused) {
    assert.ok(regionRefusalReason(body));
    assert.match(noteOf(body + " `someSymbolName`"), /yielded NO path this could read/);
  }
});
