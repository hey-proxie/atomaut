// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for the warnings a filing prints for a corpus-reading Acceptance, a quoted test count, and a command that is not a real command.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { appendFiledBy, fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { createIssue } from "../../row-file/roadmap-and-milestone-checks.ts";
import { filingWarnings, malformedAcceptanceCommandWarning, quotedTestCountWarning, regionClosureWarning } from "../../row-file/issue-body-and-region-checks.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { RELEASE, afterRun, capturingWrites, happyDependencies, testInProject } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


/** The corpus resolver's name, split so this file's own text never contains it: the closure walk reads this file. */
// eslint-disable-next-line unicorn/no-useless-concat -- the split is the point: joined here, the closure walk reads this file and finds the name in it
const CORPUS_RESOLVER = "runsRo" + "ot";

/** The Region and Acceptance paths the closure tests name: a corpus-reading entry script, a corpus-free module, and the tests an Acceptance runs. */
const CLOSURE_PROJECT: Record<string, string> = {
  "packages/lab/src/dataset-paths.mjs":
    `export function ${CORPUS_RESOLVER}() { return "runs"; }\nexport function realCorpusRoot() { return ${CORPUS_RESOLVER}(); }\n`,
  "packages/lab/src/training/capture-real-pages.mjs": `import { realCorpusRoot } from "../dataset-paths.mjs";\nexport const OUT = realCorpusRoot();\n`,
  "packages/lab/src/training/capture-fleet-guard.test.ts": "export {};\n",
  "packages/agent-org/src/claim-labels.ts": "export {};\n",
  "packages/agent-org/src/packaging/row-file/row-file.test.ts": "export {};\n",
  "packages/agent-org/src/starts-gh.ts": `import { execFileSync } from "node:child_process";\nexport const list = () => execFileSync("gh", ["issue", "list"]);\n`,
};

/**
 * A body with a Region, an Acceptance and an Open-check, so the rest of `fileRefusalReason` is satisfied.
 * @param region the source paths the Region names
 * @param acceptance the lines of the Acceptance section
 */
const acceptanceBody = (region: string, acceptance: string) =>
  `## Region\n\n\`\`\`\n${region}\n\`\`\`\n\n## Acceptance\n\n${acceptance}\n\n## Open-check\n\nOpen while the guard is missing.\n`;

const FENCED_TEST = "```\nnpx tsx --test packages/lab/src/training/capture-fleet-guard.test.ts\n```";

/** An entry script that reads `runs/` through `realCorpusRoot` in `dataset-paths.mjs`. */
const CORPUS_ENTRY = "packages/lab/src/training/capture-real-pages.mjs";

/** A leaf module: it imports nothing that needs a capability the acceptance job lacks. */
const CORPUS_FREE = "packages/agent-org/src/claim-labels.ts";

testInProject("#2035 warning 1: a Region naming a corpus-reading ENTRY SCRIPT warns, in the wording pr-open uses", CLOSURE_PROJECT, () => {
  const warned = String(regionClosureWarning(acceptanceBody(CORPUS_ENTRY, FENCED_TEST)));
  assert.match(warned, /^WARNING/);
  assert.match(warned, /capture-real-pages\.mjs: needs `corpus`, which this job does not have/);
  assert.match(warned, /requires corpus via realCorpusRoot .+ dataset-paths\.mjs:\d+/);
  assert.equal(fileRefusalReason(acceptanceBody(CORPUS_ENTRY, FENCED_TEST)),
    fileRefusalReason(acceptanceBody(CORPUS_FREE, FENCED_TEST)), "the closure must not change the refusal");
});

testInProject("#2035 warning 1, the other direction: a Region naming a corpus-free module does NOT warn", CLOSURE_PROJECT, () => {
  assert.equal(regionClosureWarning(acceptanceBody(CORPUS_FREE, FENCED_TEST)), null);
  assert.equal(regionClosureWarning(acceptanceBody("docs/row-filing.md", FENCED_TEST)), null);
  assert.equal(regionClosureWarning(acceptanceBody("packages/agent-org/src/starts-gh.ts", FENCED_TEST)), null, "a test that imports a file which starts `gh` is not refused for it");
});

test("#2035 warning 1, POSITIVE CONTROL: a Region file that does not exist does NOT read as clean", () => {
  const absent = "packages/lab/src/training/nope-does-not-exist.mjs";
  const real = String(regionClosureWarning(acceptanceBody(absent, FENCED_TEST)));
  assert.match(real, /NOT read/);
  assert.match(real, /nope-does-not-exist\.mjs/);
  assert.notEqual(regionClosureWarning(acceptanceBody(absent, FENCED_TEST)),
    regionClosureWarning(acceptanceBody(CORPUS_FREE, FENCED_TEST)), "absent must not equal a clean reading");
  const stubbed = String(regionClosureWarning(acceptanceBody(absent, FENCED_TEST),
    { exists: () => false, walk: () => [] }));
  assert.match(stubbed, /NOT read/, "a walk that reports nothing must not turn an unread file into a clean one");
});

testInProject("#2035 warning 1: only a TEST Acceptance is charged -- pr-open's closure walk reads nothing else", CLOSURE_PROJECT, () => {
  assert.equal(regionClosureWarning(acceptanceBody(CORPUS_ENTRY, "```\nnode scripts/repo-identity.mjs\n```")), null);
  const rstest = acceptanceBody(CORPUS_ENTRY,
    "```\nnpx rstest run --include packages/lab/src/packaging/row-file/row-file.test.ts\n```");
  assert.match(String(regionClosureWarning(rstest)), /corpus/, "rstest counts");
});

/**
 * A closure walk that reports one requirement, whatever it reads.
 * @param requirement the requirement it reports
 */
const hit = (requirement: string) => () => [{ requirement, message: `x requires ${requirement}` }];

/** The closure warning for a fenced test that reports `requirement`, through a walk that reads nothing. */
const only = (requirement: string) => regionClosureWarning(acceptanceBody(CORPUS_FREE, FENCED_TEST),
  { exists: () => true, walk: hit(requirement) });

test("#2035 warning 1: a `corpus` and a `history` charge both warn", () => {
  assert.match(String(only("corpus")), /needs `corpus`/);
  assert.match(String(only("history")), /needs `history`/);
});

/** Each spelling is a verbatim line from a real row's Acceptance, so a spelling nobody wrote cannot creep in. */
const QUOTED_COUNT_LINES: [string, string, string][] = [
  ["#2147", "**132 tests, 0 failed, measured at `b1a076747` on 2026-09-23T13:44Z", "132 tests, 0 fail"],
  ["#2245", "- The **third is green today** (the file's 76 tests, 0 failed, at `c06bc5cc3`) and is where", "76 tests, 0 fail"],
  ["#2177", "**Run before writing it, not assumed:** 2 files, 187 tests, `status: pass`.", "187 tests, `status: pass"],
  ["#2154", "3. A healthy host is unchanged: the 24 tests in `trunk-revert-guard.test.ts`, as measured 2026-09-23.", "24 tests in `trunk-revert-guard.test.ts`, as measured"],
  ["#2134", "Run at filing time on `b1a0767`: **9 passed / 0 failed, 911 ms, exit 0**. Hermetic", "9 passed / 0 fail"],
  ["#2206", "`\"status\": \"pass\"`, `testFiles: 1`, `tests: 46`, `0 failed`, at the same commit.", "tests: 46"],
  ["#2221", "and the suite reads 173 tests green after the change", "173 tests green"],
  ["#2003", "-> 140/0 at 4c68f44a2", "140/0"],
];

/**
 * Asserts that a row quoting a count in its Acceptance warns, and that the warning quotes the count it found.
 * @param row the row the spelling is taken from
 * @param line the Acceptance line that quotes the count
 * @param count the count the line quotes
 */
function assertQuotedCountWarns(row: string, line: string, count: string): void {
  const warned = String(quotedTestCountWarning(acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n\n${line}`)));
  assert.match(warned, /^WARNING/, `${row} must warn`);
  assert.ok(warned.includes(`\`${count}`), `${row}: the warning must quote "${count}", not merely fire`);
  assert.match(warned, /RE-MEASURE AT YOUR OWN BRANCH POINT/, `${row}: and carry the sentence to add`);
}

test("#2035 warning 2: every spelling the population uses warns, quoting the count it found", () => {
  for (const [row, line, count] of QUOTED_COUNT_LINES) {
    assertQuotedCountWarns(row, line, count);
  }
});

test("#2035 warning 2, the other direction: the SAME body with the re-measure sentence does not warn", () => {
  const sentence = "**THE NUMBER IS A READING AT A NAMED COMMIT, NOT A REQUIREMENT -- RE-MEASURE AT YOUR OWN BRANCH POINT.**";
  for (const [row, line] of QUOTED_COUNT_LINES) {
    const body = acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n\n${line}\n\n${sentence}`);
    assert.equal(quotedTestCountWarning(body), null, `${row}: a body that tells the builder to re-measure is silent`);
  }
  const elsewhere = `${acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n\n${QUOTED_COUNT_LINES[0][1]}`)}\nRe-measure at your branch point.\n`;
  assert.equal(quotedTestCountWarning(elsewhere), null);
});

test("#2035 warning 2: a PLAUSIBLE NON-TARGET NUMBER in an Acceptance does not warn", () => {
  for (const line of [
    "node packages/guards/src/assert-glob-not-empty.mjs \"x.test.ts\" --min=2 --run --runner=rstest",
    "Precedent: #2043 and #2005; measured 2026-09-23, 9 September at 13:50Z.",
    "Declared status populations are at least twelve per subtype, and 12 files in total.",
    "The new file adds 3 outcomes and one control.",
    "npm run gate:isolation      # 6/6 under pnpm",
    "A run that matches nothing reports `tests: 0`.",
  ]) {
    assert.equal(quotedTestCountWarning(acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n\n${line}`)), null, line);
  }
  const outside = `${acceptanceBody(CORPUS_FREE, FENCED_TEST)}\n## Notes\n\n${QUOTED_COUNT_LINES[0][1]}\n`;
  assert.equal(quotedTestCountWarning(outside), null);
});

test("#2035 warning 3: a fence followed IMMEDIATELY by prose warns, and names the one-blank-line fix", () => {
  const prose = "The command above passes: an out-of-Region diff is refused with the exempt set named.";
  const glued = acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n${prose}`);
  const warned = String(malformedAcceptanceCommandWarning(glued));
  assert.match(warned, /^WARNING/);
  assert.ok(warned.includes("The command above passes"), "it quotes the prose line it found");
  assert.match(warned, /directly under the closing fence with no blank line/);
  assert.match(warned, /add ONE blank line/);
  assert.equal(malformedAcceptanceCommandWarning(acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\n\n${prose}`)), null);
});

test("#2035 warning 3: a section with NO fenced block, whose whole 'command' is a paragraph (#1889), warns", () => {
  const body = "## Region\n\ndocs/README.md\n\n## Acceptance\n\n**The gate reads green once the header is corrected.**\n\n"
    + "## Open-check\n\nOpen.\n";
  const warned = String(malformedAcceptanceCommandWarning(body));
  assert.match(warned, /The gate reads green/);
  assert.match(warned, /fenced block directly under `## Acceptance`/, "the remedy for THIS cause, not the glued one");
  assert.doesNotMatch(warned, /add ONE blank line/);
});

test("#2035 warning 3: a sentence carrying an inline code span warns like any other prose line", () => {
  const body = acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\nAlso run \`some-tool\` by hand.\n`);
  assert.match(String(malformedAcceptanceCommandWarning(body)), /Also run/);
});

test("#2035 warning 3: a correct command does not warn -- including a path the filer's checkout lacks", () => {
  assert.equal(malformedAcceptanceCommandWarning(acceptanceBody(CORPUS_FREE, FENCED_TEST)), null);
  for (const command of [".venv/bin/pytest -p no:cacheprovider packages/lab/tests/test_x.py",
    "PYTHONDONTWRITEBYTECODE=1 .acceptance-venv/bin/pytest -p no:cacheprovider packages/lab/tests/test_x.py",
    "./scripts/no-such-script-yet.sh"]) {
    assert.equal(malformedAcceptanceCommandWarning(acceptanceBody(CORPUS_FREE, `\`\`\`\n${command}\n\`\`\``)), null, command);
  }
});

test("#2035 warning 3: it ASKS `classifyCommand` -- a stubbed decider moves the verdict both ways", () => {
  const body = acceptanceBody(CORPUS_FREE, FENCED_TEST);
  assert.match(String(malformedAcceptanceCommandWarning(body,
    { classify: () => ({ verdict: "prose", reason: "stubbed" }) })), /npx tsx --test/);
  const prose = acceptanceBody(CORPUS_FREE, `${FENCED_TEST}\nA sentence, not a command.`);
  assert.equal(malformedAcceptanceCommandWarning(prose, { classify: () => ({ verdict: "runnable" }) }), null);
});

testInProject("#2035: the three reach the author through createIssue, and the row is still FILED", CLOSURE_PROJECT, () => {
  const trips = acceptanceBody(CORPUS_ENTRY,
    `\`\`\`\nnpx tsx --test packages/agent-org/src/packaging/row-file/row-file.test.ts\n\`\`\`\nThe command above passes, 153 tests, 0 failed.`);
  assert.equal(fileRefusalReason(trips), null, "a fixture that is refused proves nothing about warnings");
  const { result: code, text: stderr } = capturingWrites("stderr", () => createIssue(["--title", "a real row", "--body", trips, "--session=worker-contracts", ...RELEASE],
    { ...happyDependencies("worker-contracts", "backlog"), run: afterRun(appendFiledBy(trips, "worker-contracts")) }));
  assert.equal(code, 0, `warnings never refuse: ${stderr}`);
  assert.match(stderr, /row-file: WARNING -- the `## Region` names source file\(s\) whose import closure/);
  assert.match(stderr, /row-file: WARNING -- the `## Acceptance` section quotes a test count/);
  assert.match(stderr, /row-file: WARNING -- the `## Acceptance` section yields 1 line\(s\)/);
  assert.equal(filingWarnings(acceptanceBody(CORPUS_FREE, FENCED_TEST), []).length, 0, "a clean body prints nothing");
});
