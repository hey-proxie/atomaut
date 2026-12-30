/**
 * A `History: full` declaration inside a section, and piped lines.
 */

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { testFileArgumentsResolve } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import { hasFullHistoryDeclaration, jobCapabilities } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { REAL_FILE, startFixtureProject } from "./acceptance-commands-fixture.ts";
import type { CommandsSection } from "./index.types.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

const HISTORY_CMD = "npx tsx --test packages/agent-org/src/packaging/acceptance-commands.test.ts";

test("#1035 ACCEPTANCE: a bare `History: full` INSIDE the section leaves the real command intact", () => {
  const body = `## Acceptance\n\nHistory: full\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  const section = extractAcceptanceSection(body);
  assert.equal(section.kind, "commands");
  assert.deepEqual((section as CommandsSection).commands, [HISTORY_CMD],
    "the fenced command must survive -- it used to be dropped entirely, because the prose line both "
    + "became the command and terminated the scan on the blank line after it");
});

test("#1035: and the declaration is still HONOURED there -- skipped, not refused, because it is "
  + "position-independent by design", () => {
  const body = `## Acceptance\n\nHistory: full\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.equal(hasFullHistoryDeclaration(body), true);
  assert.equal(jobCapabilities(body).history, true,
    "honouring it wherever it lands is the behaviour the author already expects; refusing the placement "
    + "would be a second rule to remember for a line that needs none");
});

test("#1035: OUTSIDE the section is unchanged -- the documented placement must keep working exactly", () => {
  const body = `History: full\n\n## Acceptance\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.deepEqual((extractAcceptanceSection(body) as CommandsSection).commands, [HISTORY_CMD]);
  assert.equal(hasFullHistoryDeclaration(body), true);
});

test("#1035: a line that merely MENTIONS history is still a command -- the skip is anchored to the exact "
  + "declaration, not to the word", () => {
  const body = "## Acceptance\n\nnode scripts/x.mjs --History: full-run\n";
  assert.deepEqual((extractAcceptanceSection(body) as CommandsSection).commands,
    ["node scripts/x.mjs --History: full-run"]);
});

test("#1035: `History: full` as the ONLY thing in the section is MISSING, not a command", () => {
  assert.equal(extractAcceptanceSection("## Acceptance\n\nHistory: full\n").kind, "missing");
});

function assertBoldedDeclarationIsHonoured(declaration: string): void {
  const body = `## Acceptance\n\n${declaration}\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.equal(hasFullHistoryDeclaration(body), true, `${declaration} must be honoured`);
  assert.deepEqual((extractAcceptanceSection(body) as CommandsSection).commands, [HISTORY_CMD],
    `${declaration} must not become the command`);
}

test("#1036: a BOLDED declaration is honoured and does not eat the command -- `commandLinesAfter`'s own "
  + "stop rule six lines below already tolerates the wrapper", () => {
  for (const declaration of ["**History: full**", "__History: full__"]) {
    assertBoldedDeclarationIsHonoured(declaration);
  }
});

function assertNearMissIsNotHonoured(declaration: string): void {
  const body = `## Acceptance\n\n${declaration}\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.equal(hasFullHistoryDeclaration(body), false, `${declaration} is not the declaration`);
  assert.deepEqual((extractAcceptanceSection(body) as CommandsSection).commands, [HISTORY_CMD],
    `${declaration} must not become the command either`);
}

test("#1036: a NEAR-MISS is skipped but NOT honoured -- one refusal, and it names the real problem", () => {
  for (const declaration of ["History: full.", "History: shallow", "**History: full** — and why"]) {
    assertNearMissIsNotHonoured(declaration);
  }
});

test("#1036: the tolerance is for the WRAPPER, never for surrounding text -- a real command mentioning "
  + "History is still a command", () => {
  const body = "## Acceptance\n\nnode scripts/x.mjs --History: full-run\n";
  assert.deepEqual((extractAcceptanceSection(body) as CommandsSection).commands,
    ["node scripts/x.mjs --History: full-run"]);
  assert.equal(hasFullHistoryDeclaration(body), false);
});

test("#728: a piped line is REFUSED as unparseable, never reported as missing files", () => {
  const result = testFileArgumentsResolve("node packages/guards/src/tree-wide-guards.mjs | xargs npx tsx --test");
  assert.deepEqual(result, { ok: false, unparseable: "a pipe" },
    "the pipe form must name the construct rather than assert about the filesystem: `node`, `|` and "
    + "`xargs` are not files the author asked for, and one of them is not a filename at all");
});

const namedConstruct = (command: string) => {
  const resolution = testFileArgumentsResolve(command);
  return "unparseable" in resolution ? resolution.unparseable : null;
};

test("#728: the constructs are NAMED, because a message has to be followable", () => {
  assert.equal(namedConstruct("a | xargs npx tsx --test"), "a pipe");
  assert.equal(namedConstruct("a && npx tsx --test x.test.ts"), "an `&&`");
  assert.equal(namedConstruct("a || npx tsx --test x.test.ts"), "a `||`");
  assert.equal(namedConstruct("npx tsx --test $(ls) "), "a subshell");
  assert.equal(namedConstruct("npx tsx --test x.test.ts > out.txt"), "a redirection");
  assert.equal(namedConstruct("a ; npx tsx --test x.test.ts"), "a `;`");
});

test("#728 THE CONTROL: the guard #419 built still discriminates -- this must not pass by refusing less", () => {
  const missing = testFileArgumentsResolve("npx tsx --test packages/lab/src/definitely-not-here.test.ts");
  assert.deepEqual(missing, { ok: false, missing: ["packages/lab/src/definitely-not-here.test.ts"] },
    "a genuinely missing file must still be named");
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test ${REAL_FILE}`), { ok: true },
    "and a real file must still pass");
});

test("#728: an ordinary command with no relocating construct is untouched", () => {
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test --test-concurrency=4 ${REAL_FILE}`),
    { ok: true });
  assert.deepEqual(testFileArgumentsResolve("npm run lint"), { ok: true },
    "and a line with no `tsx --test` is never inspected at all");
});
