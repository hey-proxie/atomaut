// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The refusal runs at filing, because a worker cannot amend a row under its own claim.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { promoteRefusalReason } from "../../row-file/roadmap-and-milestone-checks.ts";
import { bareRstestRunReason } from "../../row-claim/template-fields-rule.ts";

/** The node:test shim lives only in this config, so a bare `rstest run` finds no suites and the row can never pass. */
const CONFIG = "--config scripts/rstest/rstest.config.ts";
/** A test file of this tree. Every Region below declares it and the config, because `acceptancePathsReason` stats the checkout it runs in, and CI's is not this one's layout. */
const FILE = "src/packaging/row-file/row-file.test.ts";

const row = (region: string, acceptance: string) => `## Region\n\n\`\`\`\n${region}\n\`\`\`\n\n## Acceptance\n\n\`\`\`bash\n${acceptance}\n\`\`\`\n\n`
  + "## Open-check\n\n```\ngit grep -c \"bareRstest\" origin/main -- src | wc -l\n```\n";
const KEYED = `agent-org:src/row-claim/template-fields-rule.ts\nagent-org:${FILE}\nagent-org:scripts/rstest/rstest.config.ts`;
const BARE_REGION = `packages/lab/src/packaging/x.ts\npackages/lab/src/packaging/x.test.ts\n${FILE}\nscripts/rstest/rstest.config.ts`;

/**
 * Is this the rule's own refusal? Asked of the whole `fileRefusalReason`, so a refusal of another rule is not mistaken for it, nor for its absence.
 * A whole-result null is not asked for: `acceptancePathsReason` stats the checkout it runs in, and CI's checkout has a different layout.
 * @param reason the refusal text, or null when the rule accepted the row
 */
const isBareRstestRunRefusal = (reason: string | null) => /runs `rstest run` against atomaut without/.test(String(reason));

const ATOMAUT_COMMANDS = {
  "cd ~/repos/agent-org": [BARE_REGION, `cd ~/repos/agent-org && npx rstest run ${FILE}`],
  "cd /home/agent/repos/agent-org": [BARE_REGION, `cd /home/agent/repos/agent-org && npx rstest run ${FILE}`],
  "the agent-org: Region prefix": [KEYED, `npx rstest run ${FILE}`],
  "pnpm exec under the prefix": [KEYED, `pnpm exec rstest run ${FILE}`],
  "inside a bash -c": [BARE_REGION, `bash -c 'cd /home/agent/repos/agent-org && npx rstest run ${FILE}'`],
} as const;

test("0. CONTROL FOR THE MATCHER: another rule's refusal, and no refusal, are not read as this rule's, so cases 1 and 2 cannot pass on them", () => {
  assert.equal(isBareRstestRunRefusal(null), false);
  const wholeSuite = String(fileRefusalReason(row(KEYED, "pnpm test")));
  assert.match(wholeSuite, /REFUSING/, "the control body is refused, by the whole-suite rule");
  assert.equal(isBareRstestRunRefusal(wholeSuite), false);
  const ownReason = bareRstestRunReason(row(KEYED, `npx rstest run ${FILE}`), "row-file");
  assert.equal(isBareRstestRunRefusal(ownReason), true, "and the rule's own message is what it matches");
});

function assertRefusedWithTheCorrectedCommand(spelling: string, region: string, command: string): void {
  const reason = String(fileRefusalReason(row(region, command)));
  assert.ok(isBareRstestRunRefusal(reason), `${spelling}: ${reason}`);
  assert.ok(reason.includes(`--config scripts/rstest/rstest.config.ts`), `${spelling}: names the missing flag: ${reason}`);
  assert.ok(reason.includes(`rstest run ${CONFIG} ${FILE}`), `${spelling}: carries the corrected command: ${reason}`);
  assert.ok(reason.includes(`\`${command}\``), `${spelling}: quotes the command it refused: ${reason}`);
}

test("1. THE FAILING CASE: the bare form against an agent-org path is refused in each of the three spellings, with the corrected command", () => {
  for (const [spelling, [region, command]] of Object.entries(ATOMAUT_COMMANDS)) {
    assertRefusedWithTheCorrectedCommand(spelling, region, command);
  }
  const promotion = String(promoteRefusalReason(row(KEYED, `npx rstest run ${FILE}`), 775));
  assert.match(promotion, /REFUSING[\s\S]*--config scripts\/rstest\/rstest\.config\.ts/,
    "a backlog row that carries it is refused its promotion, as it is for the whole suite");
});

/**
 * The same command with the config flag after `rstest run` is not refused.
 * @param spelling the name of the spelling being checked
 * @param region the Region the row is filed with
 * @param command the Acceptance command, before the config flag is added
 */
function assertAcceptedWithConfig(spelling: string, region: string, command: string): void {
  const fixed = command.replace("rstest run", () => `rstest run ${CONFIG}`);
  const reason = fileRefusalReason(row(region, fixed));
  assert.equal(isBareRstestRunRefusal(reason), false, spelling);
}

test("2. NEGATIVE CONTROL: the same command with the config is accepted, in each spelling and in each way of passing the flag", () => {
  for (const [spelling, [region, command]] of Object.entries(ATOMAUT_COMMANDS)) {
    assertAcceptedWithConfig(spelling, region, command);
  }
  for (const flag of [`--config=scripts/rstest/rstest.config.ts`, `-c scripts/rstest/rstest.config.ts`, `--config ./scripts/rstest/rstest.config.ts`]) {
    const reason = fileRefusalReason(row(KEYED, `npx rstest run ${flag} ${FILE}`));
    assert.equal(isBareRstestRunRefusal(reason), false, flag);
  }
  const flagAfterFile = fileRefusalReason(row(KEYED, `npx rstest run ${FILE} --config scripts/rstest/rstest.config.ts`));
  assert.equal(isBareRstestRunRefusal(flagAfterFile), false, "a flag after the file");
});

test("3. NEGATIVE CONTROL: `rstest run` in another repository, or a Region that is not agent-org's, is not refused", () => {
  const lab = "cd /home/agent/repos/lab && npx rstest run src/mjs-ratchet.test.ts";
  assert.equal(bareRstestRunReason(row(BARE_REGION, lab), "row-file"), null, "another repository's cd");
  assert.equal(bareRstestRunReason(row(KEYED, lab), "row-file"), null, "the cd decides even when the Region names agent-org");
  assert.equal(bareRstestRunReason(row(BARE_REGION, `npx rstest run ${FILE}`), "row-file"), null, "no cd and a bare Region: this repository's, not agent-org's");
  assert.equal(bareRstestRunReason(row(`lab:src/x.ts\nlab:${FILE}`, `npx rstest run ${FILE}`), "row-file"), null, "another repository's key");
  assert.equal(bareRstestRunReason(row(`agent-org:src/a.ts\n${BARE_REGION}`, `npx rstest run packages/lab/src/packaging/x.test.ts`), "row-file"), null,
    "a mixed Region, the command naming a file the other repository's entry covers");
  const mixedReason = String(bareRstestRunReason(row(`agent-org:src/a.ts\nagent-org:${FILE}\n${BARE_REGION}`, `npx rstest run ${FILE}`), "row-file"));
  assert.match(mixedReason, /REFUSING/,
    "and the same mixed Region refuses the command that names an agent-org file (the control for the line above)");
});

test("4. NEGATIVE CONTROL: `node --test` against agent-org is not refused, nor is a command that does not run rstest", () => {
  for (const command of [
    `cd /home/agent/repos/agent-org && node --import tsx --test ${FILE}`,
    `cd ~/repos/agent-org && node --test ${FILE}`,
    `bash -c 'cd /home/agent/repos/agent-org && node --import tsx --test ${FILE}'`,
    `pnpm exec tsx --test ${FILE}`,
    "cd ~/repos/agent-org && git grep -n rstest -- src | head",
  ]) {
    assert.equal(bareRstestRunReason(row(KEYED, command), "row-file"), null, command);
  }
});

test("5. a row with no Acceptance command is not this rule's to read, and a second command is read as well as the first", () => {
  assert.equal(bareRstestRunReason("## Region\n\nsrc/x.ts\n\n## Acceptance\n\nnone -- a decision, nothing to run\n", "row-file"), null);
  assert.equal(bareRstestRunReason("no sections at all", "row-file"), null);
  const reason = String(bareRstestRunReason(row(KEYED, `node --test ${FILE}\nnpx rstest run ${FILE}`), "row-file"));
  assert.match(reason, /REFUSING/);
  assert.ok(!reason.includes("`node --test"), "only the offending command is named");
});

test("6. THE RULE IS ASKED AT FILING ONLY: `row-file.ts` is the one place outside the rule's own file and tests that names it", () => {
  const SELF = "template-fields-rule.ts";
  const source = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const callers = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(?:ts|mjs)$/.test(name) && !/\.test\.(?:ts|mjs)$/.test(name) && !name.endsWith(SELF))
    .filter((name) => readFileSync(join(source, name), "utf8").includes("bareRstestRunReason"));
  assert.deepEqual(callers, ["row-file/issue-body-and-region-checks.ts"], "claim never reads it, so a row already open is not shelved");
});
