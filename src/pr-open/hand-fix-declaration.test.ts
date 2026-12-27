/** A `Hand-fix:` line of a pull request body: its shape, and what `pr:open` does with a line that is not in it. */
import { afterEach, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { declarationsIn, declarationRefusal, HAND_FIX_FORMAT } from "./hand-fix-declaration.ts";
import { main as prOpen, EXIT_NOTHING_SENT } from "../pulls/pr-open.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());
beforeEach(() => substituteCodeHost(createFakeCodeHost()));

const EM = "—";

/**
 * The pull request body is no longer an acceptance source: the diff adds the acceptance file, and `readFile` returns the text the body meant to carry.
 * @param body the acceptance text the added file holds
 */
const withAcceptanceFile = (body: string) => ({
  git: (commandArguments: string[]) => (commandArguments[0] === "diff" ? ".acceptance/agent~example-1.md" : "x"), readFile: () => body,
});

test("#2939 the Hand-fix line's shape: an em dash and both halves, in any of the body's usual dressings", () => {
  const ok = [`Hand-fix: a ${EM} b`, `- Hand-fix: a ${EM} b`, `**Hand-fix:** a ${EM} b`, `> hand-fix: a ${EM} b`];
  for (const line of ok) assert.equal(declarationsIn(line).handFixes.length, 1, line);
  const bad = ["Hand-fix: a - b", "Hand-fix: a -- b", `Hand-fix: ${EM} b`, `Hand-fix: a ${EM}`, "Hand-fix:", "Hand-fix: just prose"];
  for (const line of bad) assertMalformedHandFixLine(line);
  assert.deepEqual(declarationsIn("the Hand-fix: word mid-line is prose"), { handFixes: [], notHandFixes: [], malformed: [] });
});

function assertMalformedHandFixLine(line: string) {
  const read = declarationsIn(line);
  assert.equal(read.handFixes.length, 0, `${line} does not count`);
  assert.deepEqual(read.malformed, [line], `${line} is REPORTED, not silently dropped`);
}

test("#2939 a `Not-a-hand-fix:` line names a decision, a credential or a publish: a kind outside the three is malformed", () => {
  const publish = declarationsIn(`Not-a-hand-fix: publish ${EM} the ceo's publish order, which only a person can give\n`);
  assert.deepEqual([publish.notHandFixes.length, publish.malformed.length], [1, 0], "CONTROL: a named kind is read");
  assert.deepEqual(declarationsIn(`Not-a-hand-fix: whim ${EM} because\n`).malformed.length, 1, "a kind outside the three is malformed");
});

function assertPrOpenRefusesMalformedHandFix(mode: string) {
  const sent: string[][] = [];
  const out: string[] = [];
  const error: string[] = [];
  let acceptance = 0;
  const body = "## Acceptance\n\nnode -e \"process.exit(0)\"\n\nCloses #2939\nHand-fix: the gate did not file it - hyphen\n";
  const code = prOpen([mode, mode === "create" ? "--draft" : "7", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`], {
    run: (a: string[]) => { sent.push(a); }, git: () => "x", prHead: () => ({ ref: "x", oid: "x" }),
    runAcceptance: () => { acceptance += 1; return 0; }, owner: () => "ceo",
    out: (line: string) => { out.push(line); }, err: (line: string) => { error.push(line); },
  });
  const said = error.join("");
  assert.equal(code, EXIT_NOTHING_SENT, mode);
  assert.deepEqual(sent, [], `${mode}: nothing was sent`);
  assert.equal(acceptance, 0, `${mode}: refused before the Acceptance ran`);
  assert.ok(said.includes(HAND_FIX_FORMAT), "the exact format is printed");
  assert.ok(said.includes("IGNORED: Hand-fix: the gate did not file it - hyphen"), "the offending line is quoted");
}

test("#2939 pr-open REFUSES a malformed Hand-fix line, naming the format, and sends nothing", () => {
  for (const mode of ["create", "edit"]) assertPrOpenRefusesMalformedHandFix(mode);
});

test("#2939 pr-open ACCEPTS a well-formed Hand-fix line, and a body with none is untouched", () => {
  assert.equal(declarationRefusal("Closes #1\n"), null);
  assert.equal(declarationRefusal(`Closes #1\nHand-fix: a ${EM} b\n`), null);
  const sent: string[][] = [];
  const body = `## Acceptance\n\nnode -e "process.exit(0)"\n\nCloses #2939\nHand-fix: the gate should have filed it ${EM} work-gate.ts\n`;
  const code = prOpen(["create", "--draft", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`], {
    run: (a: string[]) => { sent.push(a); }, ...withAcceptanceFile(body), prHead: () => ({ ref: "x", oid: "x" }),
    runAcceptance: () => 0, runMutation: () => 0, owner: () => "ceo", out: () => {}, err: () => {},
  });
  assert.equal(code, 0);
  assert.ok(sent.some((a) => a[0] === "fake-pull-write" && a[1] === "create"), "the PR was created");
});
