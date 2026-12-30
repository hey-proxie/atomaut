/**
 * Tests for reading a filing's arguments and body: the --body and --session flags, the keyed Region, the Filed-by line, and the board and lane labels derived from them.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import "./declared-project.test.support.ts";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { filedByLine } from "../../row-claim-program.ts";
import { fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { appendFiledBy, bodyFromArgv, sessionFromArgv, withFiledBy } from "../../row-file/issue-body-and-region-checks/filing-arguments.ts";
import { bareKeyedRegionReason } from "../../row-file/issue-body-and-region-checks/region-repository-refusals.ts";
import { laneLabelsFor } from "../../row-file/region-lane-labels.ts";
import { boardingFor } from "../../row-file/title-kind-and-label-refusals/board-choice.ts";
import { issueNumberFromUrl, unverifiedFilingFields } from "../../row-file/title-kind-and-label-refusals/filing-read-back.ts";
import type { BodyFileStep } from "./row-file.types.ts";
import { COMPLETE_BODY, DOCS_LANE, PIPELINE_LANE } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


test("bodyFromArgv: --body VALUE (two separate argv entries)", () => {
  assert.equal(bodyFromArgv(["--title", "x", "--body", "hello"]), "hello");
});

test("bodyFromArgv: --body=VALUE (one argv entry)", () => {
  assert.equal(bodyFromArgv(["--title=x", "--body=hello"]), "hello");
});

/**
 * Runs `body` with the path of a file holding "file contents", in a temporary folder removed afterwards.
 * @param body the code to run with the file's path
 */
function withBodyFile(body: BodyFileStep): void {
  const directory = mkdtempSync(join(tmpdir(), "row-file-test-"));
  const path = join(directory, "body.md");
  try {
    writeFileSync(path, "file contents\n");
    body(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("bodyFromArgv: --body-file PATH reads the file", () => {
  withBodyFile((path) => {
    assert.equal(bodyFromArgv(["--body-file", path]), "file contents\n");
  });
});

test("bodyFromArgv: --body-file=PATH reads the file", () => {
  withBodyFile((path) => {
    assert.equal(bodyFromArgv([`--body-file=${path}`]), "file contents\n");
  });
});

test("bodyFromArgv: --body-file - (gh's own stdin convention) reads as null, not a literal filename", () => {
  assert.equal(bodyFromArgv(["--body-file", "-"]), null);
  assert.equal(bodyFromArgv(["--body-file=-"]), null);
});

test("bodyFromArgv: neither flag present is null", () => {
  assert.equal(bodyFromArgv(["--title", "x", "--label", "backlog"]), null);
});

test("MUTATION TARGET: a body missing all three is refused, naming all three", () => {
  const reason = fileRefusalReason("just some prose, no headings at all");
  assert.ok(reason);
  assert.match(reason as string, /Region/);
  assert.match(reason as string, /Acceptance/);
  assert.match(reason as string, /Open-check/);
});

test("a body with only Open-check missing is refused, naming exactly that field", () => {
  const body = "## Region\n\nfoo\n\n## Acceptance\n\nbar\n";
  const reason = fileRefusalReason(body);
  assert.ok(reason);
  assert.match(reason as string, /Open-check/);
  assert.doesNotMatch(reason as string, /missing Region/);
});

test("a complete body is not refused", () => {
  assert.equal(fileRefusalReason(COMPLETE_BODY), null);
});

test("a null body (no --body/--body-file found) is refused with its own distinct message, never silently "
  + "treated as complete or as 'missing everything'", () => {
  const reason = fileRefusalReason(null);
  assert.ok(reason);
  assert.match(reason as string, /no --body or --body-file/);
});

const KEYED_CODE = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }];

/**
 * A body whose Region is `region` and whose statement names the repository. The Region's paths must exist in this tree, or `declaredRegionFiles` drops them.
 * @param region the lines of the Region section
 * @param statement the sentence that states the repository
 */
const KEYED_REGION_BODY = (region: string, statement = "The repository is **`a11ign/agent-org`**; paths are relative to its root.") =>
  `## What it is\n\n${statement}\n\n## Region\n\n\`\`\`\n${region}\n\`\`\`\n\n`
  + "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n## Open-check\n\n```\ngh issue view 3056 --json state\n```\n";

test("#3056: a body naming a11ign/agent-org as its repository with a BARE Region is refused, naming the spelling", () => {
  const reason = fileRefusalReason(KEYED_REGION_BODY("docs/a.md\ndocs/b.md"));
  assert.ok(reason, "a bare Region of a keyed repository was filed");
  assert.match(reason as string, /agent-org:docs\/a\.md/);
  assert.match(reason as string, /2 `## Region` entr/);
});

test("#3056: the same body with `agent-org:`-prefixed entries is filed", () => {
  assert.equal(fileRefusalReason(KEYED_REGION_BODY("agent-org:docs/a.md\nagent-org:docs/b.md")), null);
});

test("#3056: a body naming no repository (the project's own) with bare paths is filed unchanged", () => {
  const own = KEYED_REGION_BODY("docs/a.md", "This row changes the tool.");
  assert.equal(fileRefusalReason(own), null);
  assert.equal(bareKeyedRegionReason(own, { code: KEYED_CODE }), null);
});

test("#3056: a MIXED Region is refused for its bare entries only, and the prefixed ones are not named", () => {
  const reason = bareKeyedRegionReason(KEYED_REGION_BODY("agent-org:docs/a.md\ndocs/b.md"), { code: KEYED_CODE }) as string;
  assert.match(reason, /1 `## Region` entr\(ies\) are spelled bare: docs\/b\.md\./);
  assert.doesNotMatch(reason, /docs\/a\.md/);
});

test("#3056: a stated repository that is the project's FIRST (empty key) or not declared is not refused", () => {
  const own = KEYED_REGION_BODY("docs/x.md", "The repository is **`a11ign/a11ign`**.");
  const unknown = KEYED_REGION_BODY("docs/x.md", "The repository is **`someone/else`**.");
  assert.equal(bareKeyedRegionReason(own, { code: KEYED_CODE }), null);
  assert.equal(bareKeyedRegionReason(unknown, { code: KEYED_CODE }), null);
});

test("#3056: the statement is read with or without bold, and a prose MENTION of the repository does not state it", () => {
  const plain = KEYED_REGION_BODY("docs/x.md", "the repository is `a11ign/agent-org`");
  const mention = KEYED_REGION_BODY("docs/x.md", "This follows a11ign/agent-org#35, which was opened in `a11ign/agent-org`.");
  assert.match(bareKeyedRegionReason(plain, { code: KEYED_CODE }) as string, /agent-org:docs\/x\.md/);
  assert.equal(bareKeyedRegionReason(mention, { code: KEYED_CODE }), null);
});

test("#3056: the declaration is read when none is passed: the real project declares agent-org as a keyed code repository", () => {
  assert.match(bareKeyedRegionReason(KEYED_REGION_BODY("docs/x.md")) as string, /agent-org:docs\/x\.md/);
});

test("sessionFromArgv reads --session=<name>", () => {
  assert.equal(sessionFromArgv(["--title", "x", "--session=worker-contracts"]), "worker-contracts");
});

test("sessionFromArgv is null when absent -- there is no space-separated --session <name> form, matching "
  + "row-claim.ts's own convention exactly", () => {
  assert.equal(sessionFromArgv(["--title", "x"]), null);
  assert.equal(sessionFromArgv(["--session", "worker-contracts"]), null);
});

test("appendFiledBy lands the line on its own line regardless of the body's own trailing whitespace", () => {
  assert.equal(appendFiledBy("## Region\nfoo", "worker-contracts"),
    "## Region\nfoo\n\nFiled-by: worker-contracts\n");
  assert.equal(appendFiledBy("## Region\nfoo\n\n\n", "worker-contracts"),
    "## Region\nfoo\n\nFiled-by: worker-contracts\n");
});

test("withFiledBy replaces --body with the augmented text, strips --session, and leaves every other "
  + "argument in place", () => {
  const argv = ["--title", "x", "--body", "## Region\nfoo", "--session=worker-contracts", "--label", "backlog"];
  const result = withFiledBy(argv, "worker-contracts", "## Region\nfoo");
  assert.deepEqual(result, ["--title", "x", "--label", "backlog", "--body",
    "## Region\nfoo\n\nFiled-by: worker-contracts\n"]);
});

test("withFiledBy also strips a --body-file form, replacing it with the augmented --body", () => {
  const argv = ["--title", "x", "--body-file=/tmp/x.md", "--session=worker-contracts"];
  const result = withFiledBy(argv, "worker-contracts", "## Region\nfoo");
  assert.deepEqual(result, ["--title", "x", "--body", "## Region\nfoo\n\nFiled-by: worker-contracts\n"]);
});

test("withFiledBy strips --ready too -- #844's own flag, not gh's", () => {
  const argv = ["--title", "x", "--body", "## Region\nfoo", "--session=worker-contracts", "--ready"];
  const result = withFiledBy(argv, "worker-contracts", "## Region\nfoo");
  assert.deepEqual(result, ["--title", "x", "--body", "## Region\nfoo\n\nFiled-by: worker-contracts\n"]);
});

test("boardingFor: no --ready -- backlog label, Backlog Status", () => {
  assert.deepEqual(boardingFor(["--title", "x"]), { label: "backlog", status: "Backlog" });
});

test("boardingFor: --ready given -- ready label, Ready Status, never both", () => {
  assert.deepEqual(boardingFor(["--title", "x", "--ready"]), { label: "ready", status: "Ready" });
});

test("laneLabelsFor: a Region touching one lane's paths gets that lane's owner", () => {
  const labels = laneLabelsFor([".github/workflows/ci.yml"], { lanes: [PIPELINE_LANE] });
  assert.deepEqual(labels, ["lane:dispatcher"]);
});

test("#883 ACCEPTANCE: a Region touching TWO lanes names BOTH, never picks one silently", () => {
  const labels = laneLabelsFor([".github/workflows/ci.yml", "docs/README.md"],
    { lanes: [PIPELINE_LANE, DOCS_LANE] });
  assert.deepEqual(labels.toSorted(compareCodeUnits), ["lane:dispatcher", "lane:pm"]);
});

test("laneLabelsFor: a Region touching NO lane's paths gets lane:any -- a real answer, not a fallback", () => {
  const labels = laneLabelsFor(["packages/agent-org/src/row-file.ts"], { lanes: [PIPELINE_LANE] });
  assert.deepEqual(labels, ["lane:any"]);
});

test("laneLabelsFor: an EMPTY Region (a non-code row) also gets lane:any", () => {
  assert.deepEqual(laneLabelsFor([], { lanes: [PIPELINE_LANE] }), ["lane:any"]);
});

test("#941: a DIRECTORY entry touches a lane lying inside it, or around it -- never lane:any by omission", () => {
  assert.deepEqual(laneLabelsFor([".github/"], { lanes: [PIPELINE_LANE] }), ["lane:dispatcher"], "the lane is inside it");
  assert.deepEqual(laneLabelsFor([".github/workflows/"], { lanes: [PIPELINE_LANE] }), ["lane:dispatcher"]);
  assert.deepEqual(laneLabelsFor([".github/workflows/nested/"], { lanes: [PIPELINE_LANE] }), ["lane:dispatcher"],
    "it is inside the lane");
  assert.deepEqual(laneLabelsFor(["scripts/", "docs/board/"], { lanes: [PIPELINE_LANE] }), ["lane:any"]);
});

test("#883 ACCEPTANCE, MUTATION TARGET: the label MOVES when lane-ownership.json's paths move -- a "
  + "row touching a path now assigned to a lane derives that lane; the identical row against the OLD "
  + "config (the path unassigned) derives lane:any instead. If the label does not move with the config, "
  + "it is a copy of the ruling, not a reading of it", () => {
  const path = "scripts/new-tool.mjs";
  const before = laneLabelsFor([path], { lanes: [PIPELINE_LANE] });
  assert.deepEqual(before, ["lane:any"]);
  const movedConfig = { lanes: [{ ...PIPELINE_LANE, paths: [...PIPELINE_LANE.paths, "scripts/new-tool.mjs"] }] };
  const after = laneLabelsFor([path], movedConfig);
  assert.deepEqual(after, ["lane:dispatcher"]);
});

test("laneLabelsFor: an EXCEPTED path inside a lane's own directory does not pull that lane's label -- "
  + "the subtraction the retired workflow-lane-check.mjs's laneVerdict made", () => {
  const labels = laneLabelsFor([".github/workflows/consumer-gate.yml"], { lanes: [PIPELINE_LANE] });
  assert.deepEqual(labels, ["lane:any"],
    "consumer-gate.yml is generated from README.md and excepted from the pipeline lane -- touching only "
    + "it must not derive lane:dispatcher");
});

test("issueNumberFromUrl reads the number off gh issue create's own bare-URL stdout", () => {
  assert.equal(issueNumberFromUrl("https://github.com/a11ign/a11ign/issues/900\n"), 900);
});

test("issueNumberFromUrl is null on anything that does not end in /issues/<digits>", () => {
  assert.equal(issueNumberFromUrl("not a url"), null);
  assert.equal(issueNumberFromUrl("https://github.com/a11ign/a11ign/pull/900"), null);
});

test("unverifiedFilingFields: everything confirmed, including a lane label -- empty", () => {
  const after = { labels: ["backlog", "lane:any"], body: "## Region\nfoo\n\nFiled-by: worker-contracts\n", boardStatus: "Backlog", milestone: null };
  assert.deepEqual(unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null }), []);
});

test("unverifiedFilingFields: missing label named", () => {
  const after = { labels: ["lane:any"], body: "Filed-by: worker-contracts\n", boardStatus: "Backlog", milestone: null };
  const missing = unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null });
  assert.deepEqual(missing, ["the `backlog` label"]);
});

test("#883: unverifiedFilingFields: a missing lane label is named distinctly from the board label", () => {
  const after = { labels: ["backlog"], body: "Filed-by: worker-contracts\n", boardStatus: "Backlog", milestone: null };
  const missing = unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:dispatcher"], milestone: null });
  assert.deepEqual(missing, ["`lane:dispatcher` label(s)"]);
});

test("#883: unverifiedFilingFields: MULTIPLE missing lane labels are all named together, not just one", () => {
  const after = { labels: ["backlog"], body: "Filed-by: worker-contracts\n", boardStatus: "Backlog", milestone: null };
  const missing = unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:dispatcher", "lane:pm"], milestone: null });
  assert.deepEqual(missing, ["`lane:dispatcher`/`lane:pm` label(s)"]);
});

test("unverifiedFilingFields: missing Filed-by named -- wrong session or absent line, both count", () => {
  const after = { labels: ["backlog", "lane:any"], body: "## Region\nfoo\n", boardStatus: "Backlog", milestone: null };
  const missing = unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null });
  assert.deepEqual(missing, ["the Filed-by line"]);
});

test("unverifiedFilingFields: never on the board at all vs. on it with the WRONG Status are named "
  + "differently", () => {
  const notBoarded = { labels: ["backlog", "lane:any"], body: "Filed-by: worker-contracts\n", boardStatus: null, milestone: null };
  assert.deepEqual(unverifiedFilingFields(notBoarded,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null }),
    ["Project 1 membership"]);
  const wrongStatus = { labels: ["backlog", "lane:any"], body: "Filed-by: worker-contracts\n", boardStatus: "Ready", milestone: null };
  assert.deepEqual(unverifiedFilingFields(wrongStatus,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null }),
    ['Project 1 Status (reads "Ready", not "Backlog")']);
});

test("unverifiedFilingFields: everything missing at once is all named, not just the first", () => {
  const after = { labels: [], body: null, boardStatus: null, milestone: null };
  const missing = unverifiedFilingFields(after,
    { session: "worker-contracts", label: "backlog", status: "Backlog", laneLabels: ["lane:any"], milestone: null });
  assert.equal(missing.length, 4);
});

test("#771 ACCEPTANCE: filedByLine reads the exact line appendFiledBy writes", () => {
  const augmented = appendFiledBy("## Region\nfoo", "worker-contracts");
  assert.equal(filedByLine(augmented), "worker-contracts");
});

test("#771 ACCEPTANCE, MUTATION TARGET: older prose ('Filed by `orchestrator`', no hyphen) is NEVER "
  + "inferred as the new line -- #737 and #758's real shape, both must read as absent", () => {
  const oldProseBody = "Found in #685's control arm. Filed by `orchestrator`; **not claimed**.\n\n"
    + "## The measurement\n";
  assert.equal(filedByLine(oldProseBody), null);
});

test("filedByLine is null on a body with no Filed-by line at all", () => {
  assert.equal(filedByLine("## Region\nfoo\n"), null);
});
