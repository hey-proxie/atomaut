// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for the Open-check and Acceptance shapes row-file refuses or accepts before a filing: transcripts, `Acceptance: none`, and undeclared gh commands.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { directoryRegionWarning, acceptanceShapeRefusal, fileRefusalReason, openCheckTranscriptRefusal } from "../../row-file/issue-body-and-region-checks.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { COMPLETE_BODY, SKIP_NO_PACKAGES } from "./row-file-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());


/**
 * Adjacency is the closest machine-checkable proxy for a pasted transcript being from a run: a figure that came from the run sits under the command. A check that only looked for a command and a figure in the same block would accept a reconstructed transcript.
 * @param openCheck the Open-check section's text
 */
const openCheckBody = (openCheck: string) =>
  `## Region\n\n\`docs/README.md\`\n\n## Acceptance\n\n\`npx tsx --test x.test.ts\`\n\n## Open-check\n\n${openCheck}\n`;

test("#1174 clause 1: an Open-check asserting an output with NO transcript is refused", () => {
  const body = openCheckBody("**Prints `0` today -- I ran it.**\n\n```\ngrep -c foo bar.md\n```");
  assert.match(String(fileRefusalReason(body)), /Open-check/);
  assert.match(String(fileRefusalReason(body)), /pasted FROM A RUN/);
});

test("#1174 clause 2: a transcript present but NON-ADJACENT is refused", () => {
  const body = openCheckBody(
    "**Prints `0` today.**\n\n```\ngrep -c foo bar.md\n```\n\nand separately:\n\n```\n0\n```");
  assert.match(String(fileRefusalReason(body)), /directly underneath/);
});

test("#1174 clause 3: command and output adjacent is accepted, unchanged", () => {
  const body = openCheckBody("**Prints `0` today.**\n\n```\n$ grep -c foo bar.md\n0\n```");
  assert.equal(openCheckTranscriptRefusal(body), null);
});

test("#1174 clause 4: an Open-check that asserts NOTHING is still accepted", () => {
  const body = openCheckBody("Open while the guard is missing.\n\n```\ngrep -c foo bar.md\n```");
  assert.equal(openCheckTranscriptRefusal(body), null);
});

test("#1174: two commands in a row are two commands, not a command and its output", () => {
  const body = openCheckBody("**Prints `0` today.**\n\n```\n$ git fetch origin\n$ grep -c foo bar.md\n```");
  assert.match(String(openCheckTranscriptRefusal(body)), /directly underneath/);
});

test("#1186 clause 2: the warning says what to write instead, and reaches the author", () => {
  const body = "## Region\n\n```\npackages/\n```\n\n## Acceptance\n\n`npx tsx --test x.test.ts`\n"
    + "\n## Open-check\n\nOpen while the guard is missing.\n";
  const warned = String(directoryRegionWarning(body));
  assert.match(warned, /packages\/ \(\d+ file\(s\)\)/, "the count, not just the fact");
  assert.match(warned, /name the files, or say the exclusion in words/, "what to write instead");
  assert.equal(fileRefusalReason(body), fileRefusalReason(body.replace("packages/", "docs/README.md")),
    "a directory must not change whether the row is refused");
});

/** An Open-check asserting an output, with one fenced transcript whose lines are `lines`. */
const openCheckWith = (lines: string[]) =>
  "## Open-check\n\n```\n" + lines.join("\n") + "\n```\n\nOpen while it prints the refusal and exits 1.\n";

test("#1316 ACCEPTANCE: a pasted run whose prompted command begins with echo, touch or printf is accepted", () => {
  for (const first of ["echo", "touch", "printf"]) {
    const body = openCheckWith([`$ ${first} x >> f && git commit f; echo "exit=$?"`, "pre-commit: refusing", "exit=1"]);
    assert.equal(openCheckTranscriptRefusal(body), null, `a real paste starting with \`$ ${first}\` must be recognised as a command`);
  }
});

test("#1316 the MEASURED case: worker-judge's #1314 transcript shape, pasted from the run, is accepted", () => {
  const body = openCheckWith(['$ echo "one line" >> docs/README.md && git add docs/README.md && git commit -m x docs/README.md', "pre-commit: refusing -- staged files nobody has touched in 30m+:", "exit=1"]);
  assert.equal(openCheckTranscriptRefusal(body), null);
});

test("#1316 CONTROL: two PROMPTED commands in a row are two commands, not a command and its output -- still refused", () => {
  const body = openCheckWith(["$ echo a", "$ touch b"]);
  assert.match(String(openCheckTranscriptRefusal(body)), /directly underneath/);
});

test("#1316 CONTROL: a prompted command with nothing printed under it is still refused -- adjacency is the property", () => {
  const body = openCheckWith(["$ printf x"]);
  assert.match(String(openCheckTranscriptRefusal(body)), /directly underneath/);
});

test("#1316 an UNPROMPTED line is still judged by the allowlist alone -- the prompt is what widens it", () => {
  const unprompted = openCheckWith(["echo x", "3"]);
  assert.match(String(openCheckTranscriptRefusal(unprompted)), /directly underneath/,
    "without a prompt, 'echo x' is not recognised, so the 3 beneath it is not an output of anything");
  assert.equal(openCheckTranscriptRefusal(openCheckWith(["git rev-list --count HEAD", "3"])), null,
    "an allowlisted unprompted command with its output is accepted, as before");
});

const ROW_REGION = "## Region\n\npackages/lab/src/packaging/foo.ts\n\n";

const ROW_OPEN_CHECK = "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";

const withAcceptance = (acceptance: string) => ROW_REGION + acceptance + ROW_OPEN_CHECK;

const NONE_REASON = "a docs row with nothing to run";

test("#1488 ACCEPTANCE: a heading followed by an `Acceptance: none` line (the 22-row shape) is REFUSED, naming both lines", { skip: SKIP_NO_PACKAGES }, () => {
  const body = withAcceptance(`## Acceptance\n\nAcceptance: none — ${NONE_REASON}\n\n`);
  assert.equal(extractAcceptanceSection(body).kind, "duplicate", "the fixture must be the parser's DUPLICATE case");
  const reason = fileRefusalReason(body);
  assert.ok(reason, "a body CI's acceptance parser reads as DUPLICATE must not be filed");
  assert.match(reason as string, /^row-file: REFUSING to file -- the Acceptance section has 2 headers/);
  assert.ok((reason as string).includes("line 5: `## Acceptance`"), reason as string);
  assert.ok((reason as string).includes(`line 7: \`Acceptance: none — ${NONE_REASON}\``), reason as string);
});

/**
 * Asserts that an Acceptance section the parser reads as missing is refused, as the template check lets it through.
 * @param acceptance the Acceptance section, as the row holds it
 */
function assertMissingAcceptanceRefused(acceptance: string): void {
  const body = withAcceptance(acceptance);
  assert.equal(extractAcceptanceSection(body).kind, "missing", `fixture: ${JSON.stringify(acceptance)}`);
  assert.match(fileRefusalReason(body) ?? "", /^row-file: REFUSING to file -- the Acceptance section is present, but .*\(MISSING\)/,
    `fixture: ${JSON.stringify(acceptance)}`);
}

test("#1488: an Acceptance section the parser reads as MISSING is refused, in both shapes the template check lets through", { skip: SKIP_NO_PACKAGES }, () => {
  for (const acceptance of ["## Acceptance: none\n\n", "## Acceptance\n\n<!-- nothing yet -->\n\n"]) {
    assertMissingAcceptanceRefused(acceptance);
  }
});

test("#1488 CONTROL: the one-header forms are accepted -- a heading with a command block, and `## Acceptance: none — <reason>`", { skip: SKIP_NO_PACKAGES }, () => {
  assert.equal(extractAcceptanceSection(COMPLETE_BODY).kind, "commands");
  assert.equal(fileRefusalReason(COMPLETE_BODY), null);
  const inlineNone = withAcceptance(`## Acceptance: none — ${NONE_REASON}\n\n`);
  assert.equal(extractAcceptanceSection(inlineNone).kind, "none");
  assert.equal(fileRefusalReason(inlineNone), null);
});

test("#1488: the refusal is FOLLOWABLE -- the refused body, collapsed to the one header it names, files", { skip: SKIP_NO_PACKAGES }, () => {
  const refused = withAcceptance(`## Acceptance\n\nAcceptance: none — ${NONE_REASON}\n\n`);
  assert.ok(fileRefusalReason(refused));
  const followed = refused.replace(`## Acceptance\n\nAcceptance: none — ${NONE_REASON}`, () => `## Acceptance: none — ${NONE_REASON}`);
  assert.equal(fileRefusalReason(followed), null, "doing exactly what the refusal says must pass");
});

/**
 * Asserts that the shape refusal of `acceptance` agrees with the kind the parser reads it as, and returns that kind.
 * @param acceptance the Acceptance section, as the row holds it
 */
function assertShapeRefusalAgrees(acceptance: string): string {
  const body = withAcceptance(acceptance);
  const kind = extractAcceptanceSection(body).kind;
  assert.equal(acceptanceShapeRefusal(body) !== null, kind === "duplicate" || kind === "missing",
    `shape ${JSON.stringify(acceptance)} parses as ${kind}`);
  return kind;
}

test("#1488: the check CALLS the parser and keeps no copy of its rule -- it refuses exactly the kinds the parser cannot read", () => {
  const shapes = [
    "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n",
    `## Acceptance: none — ${NONE_REASON}\n\n`,
    `## Acceptance\n\nAcceptance: none — ${NONE_REASON}\n\n`,
    "## Acceptance: none\n\n",
    "## Acceptance\n\n<!-- nothing yet -->\n\n",
    "## Acceptance\n\n",
    "### Acceptance: npx tsx --test x\n\n",
    "Acceptance: npx tsx --test x\n\n",
  ];
  const kinds = new Set<string>();
  for (const acceptance of shapes) {
    kinds.add(assertShapeRefusalAgrees(acceptance));
  }
  assert.deepEqual([...kinds].toSorted(compareCodeUnits), ["commands", "duplicate", "missing", "none"], "the shapes must cover every kind");
});

/** The acceptance job has no credential and runs commands taken from an untrusted PR body, so a `gh` line dies there. */
const HAND_RUN_GH_ROW = "gh api repos/a11ign/a11ign/branches/main/protection --jq '.enforce_admins.enabled'";

test("#2099: a row whose Acceptance is an UNDECLARED `gh` command is refused by `fileRefusalReason`, quoting it", { skip: SKIP_NO_PACKAGES }, () => {
  const reason = String(fileRefusalReason(withAcceptance(`## Acceptance\n\n\`\`\`\n${HAND_RUN_GH_ROW}\n\`\`\`\n\n`)));
  assert.match(reason, /^row-file: REFUSING to file --/);
  assert.ok(reason.includes(HAND_RUN_GH_ROW), `the refusal quotes the command: ${reason}`);
  assert.match(reason, /Hand-run: <who runs it and why>/);
});

test("#2099 CONTROL: the SAME row carrying the declaration files clean -- the ruling is DECLARE, not refuse, "
  + "because a blanket refusal refuses a CORRECT row (#2084 is the live one)", { skip: SKIP_NO_PACKAGES }, () => {
  const body = withAcceptance("## Acceptance\n\nHand-run: whoever holds the admin credential, which CI has not\n\n"
    + `\`\`\`\n${HAND_RUN_GH_ROW}\n\`\`\`\n\n`);
  assert.equal(fileRefusalReason(body), null,
    "and `null` is this rule's answer rather than another check's silence: the undeclared twin above differs "
    + "in exactly the declaration line");
});
