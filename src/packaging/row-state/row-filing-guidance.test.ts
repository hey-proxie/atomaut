/**
 * The assertions below name the rule the page states, never an incident number, a branch name or a count: pinning one would leave a guard whose subject can vanish while it stays green.
 */
import { test } from "node:test";
import { testEachWith } from "../../lib/test-each.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { declaredRegionFiles, trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import type { GuidanceMutation } from "./row-filing-guidance.types.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";

const GUIDANCE = join(HOME_CHECKOUT, "docs/row-filing.md");
const guidance = () => readFileSync(GUIDANCE, "utf8");

/**
 * The Region as it was actually written, reduced to its shape: a fenced list of paths the change
 * touches, then a sentence excluding one. The exclusion names a REAL path so the assertion below is about
 * the grammar rather than about a string the extractor would never have matched.
 */
const EXCLUDED = ".github/workflows/ready-label-audit.yml";
/**
 * The Region must declare its own path too, or the assertion would pass for any text, since an empty Region proves nothing about the grammar.
 */
const BODY_WITH_AN_EXCLUSION_IN_ITS_REGION = [
  "## Region",
  "",
  "```",
  "packages/agent-org/src/queue/ready-label-audit.ts",
  "```",
  "",
  `**\`${EXCLUDED}\` is NOT in this region** -- the triggers are somebody else's half.`,
  "",
  "## Acceptance",
  "",
  "Acceptance: npx tsx --test packages/lab/src/packaging/ready-label-audit.test.ts",
].join("\n");

test("an exclusion sentence inside a Region DECLARES the path it denies", () => {
  const declared = declaredRegionFiles(BODY_WITH_AN_EXCLUSION_IN_ITS_REGION);

  assert.ok(declared, "the fixture must have a Region section at all, not CANNOT_ASK");
  assert.ok(declared.includes("packages/agent-org/src/queue/ready-label-audit.ts"),
    "the fixture's Region must genuinely declare its own path, or this assertion is vacuous");

  assert.ok(declared.includes(EXCLUDED),
    "the word NOT is invisible to the path grammar, so the excluded file is declared -- if this now "
    + "fails, `declaredRegionFiles` has learned negation and docs/row-filing.md must be corrected");
});

test("moving the exclusion under its own heading is what actually removes the declaration", () => {
  const repaired = BODY_WITH_AN_EXCLUSION_IN_ITS_REGION.replace(
    `**\`${EXCLUDED}\` is NOT in this region** -- the triggers are somebody else's half.`,
    "## Not in scope\n\n**The workflow file** -- the triggers are somebody else's half.");

  const declared = declaredRegionFiles(repaired) ?? [];
  assert.deepEqual(declared, ["packages/agent-org/src/queue/ready-label-audit.ts"],
    "the Region declares only what the change touches once the exclusion is a section of its own");
});

/**
 * These subtests read a11ign's own `docs/row-filing.md`. The fixture project's copy is a one-line stub, so they skip there and run wherever the tracked `packages/` tree is present.
 */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's docs/row-filing.md is a one-line stub: these assert a11ign's own filing guidance text, which only the a11ign checkout carries";

test("the guidance states both rules, each with the mechanism rather than only the instruction", { skip: SKIP_FIXTURE }, () => {
  const text = guidance();

  assert.match(text, /no negation grammar/i,
    "the Region rule must be findable by the phrase the open-check greps for");
  assert.match(text, /declaredRegionFiles/,
    "the Region rule names the parser it is a claim about, so a reader can check it");
  assert.match(text, /## Not in scope/,
    "the rule must say where an exclusion goes instead, not only where it may not go");

  assert.match(text, /AN ACCEPTANCE NAMES FILES, NEVER `npm test`/,
    "the Acceptance rule must be stated, not implied");
  assert.match(text, /cannot name a file that verifies it has no acceptance/,
    "quote pr:open's own refusal, so a filer who follows the refusal exactly passes");
});

/**
 * The guidance page wraps at 110 characters, so a load-bearing phrase often spans a line break, and a match on the raw text fails silently, reading as an absent phrase.
 */
const flat = () => guidance().replaceAll(/\s+/g, " ");

testEachWith({ title: "#1163: the acceptance rule says which POPULATION the files come from, not only that files are named", skip: SKIP_FIXTURE, cases: [
  {
    name: "the wrong population is named",
    pattern: /a transcript names the files a defect is IN/i,
    message: "the wrong population has to be named, or the rule reads as advice about being careful",
  },
  {
    name: "the right population is the contrast",
    pattern: /an acceptance names the files that must RUN/i,
    message: "the right population, stated as the contrast -- this is the half a filer applies",
  },
  {
    name: "the two lists overlap",
    pattern: /does not transfer/i,
    message: "the two lists overlap enough to look interchangeable, which is why the rule exists at all",
  },
  {
    name: "the command that checks it",
    pattern: /comm -3/,
    message: "a rule with no command to check it against is one nobody re-checks -- the same standard the Region "
      + "rule above is held to, which carries `declaredRegionFiles` for the reader to run",
  },
], body: (c) => {
  assert.match(flat(), c.pattern, c.message);
} });

testEachWith({ title: "#1163: `out-of-release` is stated as answering ONE question, with importance said elsewhere", skip: SKIP_FIXTURE, cases: [
  { name: "answers one question", pattern: /answers one question/i, message: "the whole point is the singular" },
  {
    name: "the question itself",
    pattern: /does this block the 20 September publish/i,
    message: "the question itself, or the rule cannot be applied to a row",
  },
  {
    name: "importance is not unimportance",
    pattern: /does not mean unimportant/i,
    message: "the reading that moved #1161 into the release on the wrong axis",
  },
  { name: "states both at once", pattern: /out of release, ready/i, message: "how a row says BOTH things at once" },
  {
    name: "importance is said by the ready order",
    pattern: /importance is said by the ready order/i,
    message: "where importance actually lives -- without this the rule only forbids and offers nothing",
  },
], body: (c) => {
  assert.match(flat(), c.pattern, c.message);
} });

test("#1163: `out-of-release` keeps the collapsed phrase in the raw file too, so the collapse is not a weakening", { skip: SKIP_FIXTURE }, () => {
  assert.ok(/does not mean\s+unimportant/.test(guidance()),
    "sanity: the phrase really is in the raw file too, so the collapse above is convenience and not a "
    + "weakening -- if this ever fails the assertions above are passing on a normalisation artefact");
});

test("#1163: the guidance says the milestone description is COMPARED, not merely that it agrees", { skip: SKIP_FIXTURE }, () => {
  const text = flat();

  assert.match(text, /guidanceDrift/,
    "the page names the guard that compares it, so a reader can check the claim rather than trust it");
  assert.match(text, /two copies of one rule with nothing comparing them/i,
    "and says WHY, which is the defect this page would otherwise be a second instance of");
});

/**
 * An open-check names a behaviour that flips, because a green read off a proxy (a grep for an implementation shape, or a command against a ref that has since moved) is an honest number about the wrong thing.
 */
const RULE_A_FLIPS = /an open-check names a behaviour that flips/i;
const RULE_A_NOT_A_SHAPE = /never a grep for an implementation shape/i;
const RULE_B_SHELF_LIFE = /a measurement taken against live `origin` has a shelf life/i;
const RULE_B_NAMES_THE_REF = /names the ref it used and states whether that ref is expected to survive/i;

test("#2037: an open-check is a behaviour that flips, with why a shape's green proves nothing", { skip: SKIP_FIXTURE }, () => {
  const text = flat();

  assert.match(text, RULE_A_FLIPS, "the instruction itself -- what the filer is being asked to write down");
  assert.match(text, RULE_A_NOT_A_SHAPE,
    "and what it is being written INSTEAD of: without the prohibition the rule reads as advice about "
    + "phrasing, and a grep still looks like a check");
  assert.match(text, /it passed while the call went out/i,
    "THE MECHANISM, and the half a filer actually reasons from -- a shape's green is compatible with the "
    + "behaviour being exactly what the check existed to forbid");
  assert.match(text, /c\[0\] === "gh"/,
    "with the shape-free repair spelled out, or 'do not check a shape' leaves nothing to write instead");
  assert.match(text, /any green read off a shape is a statement about the shape/i,
    "and that this generalises past row bodies -- it is the same error in a test assertion");
});

test("#2037: a reading against live origin names its ref, and says whether the ref should survive", { skip: SKIP_FIXTURE }, () => {
  const text = flat();

  assert.match(text, RULE_B_SHELF_LIFE, "the property of the measurement, not a complaint about staleness");
  assert.match(text, /cannot tell WHICH THING MOVED/i,
    "THE MECHANISM: the code under test and the fixture produce the same output, so the re-check cannot "
    + "distinguish 'this was fixed' from 'this was never true'");
  assert.match(text, /unfalsifiable/i,
    "which is what makes it a defect rather than an inconvenience -- a weaker measurement would still be "
    + "a measurement");
  assert.match(text, RULE_B_NAMES_THE_REF,
    "and the buildable instruction, or the rule diagnoses without telling a filer what to write");
  assert.match(text, /git ls-remote --heads origin/,
    "with the command that answers it while the row is being written -- the same standard the Region and "
    + "Acceptance rules above are held to, each of which carries its own check");
});

function assertMutationGoesRed(text: string, { name, pattern, replacement }: GuidanceMutation): void {
  const mutated = text.replace(pattern, () => replacement);
  assert.notEqual(mutated, text, `the ${name} mutation must LAND, or it proves nothing`);
  assert.doesNotMatch(mutated, pattern,
    `${name}: the assertions above must fail on this page, because what is under test is what the page `
    + "TELLS A FILER TO DO, never which nouns it happens to contain");
}

test("#2037 MUTATION: removing OR inverting either rule must go red", { skip: SKIP_FIXTURE }, () => {
  const text = flat();

  const mutations = [
    ["Rule A removed", RULE_A_NOT_A_SHAPE, "and that is all the guidance says"],
    ["Rule A inverted", RULE_A_NOT_A_SHAPE, "or a grep for an implementation shape, whichever is quicker"],
    ["Rule B removed", RULE_B_SHELF_LIFE, "a measurement taken against live `origin` is worth recording"],
    ["Rule B inverted", RULE_B_SHELF_LIFE, "a measurement taken against live `origin` stays true"],
    ["Rule B's instruction dropped", RULE_B_NAMES_THE_REF, "is reported however the filer prefers"],
  ] as const;

  for (const [name, pattern, replacement] of mutations) {
    assertMutationGoesRed(text, { name, pattern, replacement });
  }
});
