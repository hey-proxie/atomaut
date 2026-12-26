// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every read of a consumer's file is an injected function, or a `gh` answered in this process; nothing here reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConsumerDeclarations, valueAtKey, doesValueMatch } from "./consumer-declaration.ts";
import type { ConsumerReading } from "./consumer-declaration.types.ts";
import { consumerDeclarationReport, consumerDeclarationStep, consumerDeclarationVerdict, main } from "../closes-mismatch-check-program.ts";
import { extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { type ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import { answeringPrograms } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const LABEL = "Consumer-declaration:";
const CONSUMER = "a11ign/a11ign";
const FILE = ".agent-org/project.json";
const LINE = `${LABEL} ${CONSUMER}:${FILE} routing.question=choice`;

/** The acceptance file of agent-org#782, in the lines that matter here: the prose that let #4904 close, and the structured line that now refuses it. */
const ACCEPTANCE_782 = [
  "The engineer route is ONE choice put to Jev (a11ign#4904).",
  "",
  "- **Not in this change:** `wake.ts`, `decision-provider.ts` and a11ign's own `.agent-org/project.json` (see below).",
  LINE,
  "",
].join("\n");

const CLOSES_4904 = extractClosesDeclaration("Closes a11ign/a11ign#4904");
const NONE: ClosesDeclaration = extractClosesDeclaration("Closes: none -- the consumer's switch row closes it");

/** A reader over an in-memory consumer, recording every ask. `files` is keyed `owner/repo:path`; a missing key is a file that cannot be read. */
function reader(files: Record<string, string>): ConsumerReading {
  const asked: string[] = [];
  return { asked, read: (repository, path) => { asked.push(`${repository}:${path}`); return files[`${repository}:${path}`] ?? null; } };
}
const WITHOUT_KEY = JSON.stringify({ schema: 1, routing: { routes: ["haiku/high"] }, github: { identity: "a11ign-ai-workers" } });
const WITH_KEY = JSON.stringify({ schema: 1, routing: { question: "choice" } });
const failedText = (report: ReturnType<typeof consumerDeclarationReport>) => (report.ok ? "" : report.reasons.join("\n"));

test("the grammar: one line per option, several lines, each with its own line number", () => {
  const text = ["# a heading", `${LABEL} a/b:.agent-org/project.json routing.question=choice`, "prose", `- ${LABEL} c/d:conf/x.json github.identity=a11ign-ai-workers`].join("\n");
  const parsed = parseConsumerDeclarations(text);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.declarations.map(({ repo, path, key, value, line }) => ({ repo, path, key, value, line })), [
    { repo: "a/b", path: ".agent-org/project.json", key: "routing.question", value: "choice", line: 2 },
    { repo: "c/d", path: "conf/x.json", key: "github.identity", value: "a11ign-ai-workers", line: 4 },
  ]);
});

test("the grammar: no line reads exactly as before, a value may hold `=`, and a mention inside prose is not a line", () => {
  assert.deepEqual(parseConsumerDeclarations("Acceptance: `node --test x`\nCloses a/b#1\n"), { declarations: [], errors: [] });
  assert.deepEqual(parseConsumerDeclarations(`The line \`${LINE}\` is how it is said.`), { declarations: [], errors: [] }, "a backticked mention is prose");
  assert.equal(parseConsumerDeclarations(`${LABEL} a/b:p.json k.j=x=y`).declarations[0]?.value, "x=y");
});

test("the grammar: `none -- <reason>` is not a declaration and not an error; `none` alone is an error; a `Closes: none` line is nobody's here", () => {
  assert.deepEqual(parseConsumerDeclarations(`${LABEL} none -- a11ign carries it already`), { declarations: [], errors: [] });
  assert.deepEqual(parseConsumerDeclarations("Closes: none -- the consumer's switch row closes it"), { declarations: [], errors: [] });
  const bare = parseConsumerDeclarations(`${LABEL} none`);
  assert.equal(bare.declarations.length, 0);
  assert.equal(bare.errors.length, 1);
  assert.equal(bare.errors[0].line, 1);
});

function assertMalformedLineIsAnError(line: string, why: RegExp) {
  const parsed = parseConsumerDeclarations(`first line\n${line}\n`);
  assert.deepEqual(parsed.declarations, [], line);
  assert.equal(parsed.errors.length, 1, line);
  assert.equal(parsed.errors[0].line, 2, line);
  assert.equal(parsed.errors[0].text, line.trim());
  assert.match(parsed.errors[0].reason, why, line);
}

test("the grammar: a malformed line is an error that names the line and its text, never skipped", () => {
  const bad: [string, RegExp][] = [
    [`${LABEL} a/b:p.json routing.question`, /no `=`/],
    [`${LABEL} a/b:p.json routing.question=`, /names no value/],
    [`${LABEL} a/b.p.json k=v`, /no `:`/],
    [`${LABEL} justone:p.json k=v`, /not an `owner\/repo`/],
    [`${LABEL} a/b:../secrets.json k=v`, /not a file path/],
    [`${LABEL} a/b:/etc/passwd k=v`, /not a file path/],
    [`${LABEL} a/b:p.json?x k=v`, /not a file path/],
    [`${LABEL} a/b:p.json routing..question=v`, /not a dotted key path/],
    [`${LABEL} a/b:p.json k1 k2=v`, /one target, one space, one key/],
    [`${LABEL}`, /no `=`/],
  ];
  for (const [line, why] of bad) {
    assertMalformedLineIsAnError(line, why);
  }
});

test("valueAtKey and doesValueMatch: absent is not null, a path through a non-object is absent, spellings are JSON's", () => {
  const json = { a: { b: "x", n: 0.7, t: true, z: null, list: [1, 2] } };
  assert.deepEqual(valueAtKey(json, "a.b"), { found: true, value: "x" });
  assert.deepEqual(valueAtKey(json, "a.z"), { found: true, value: null });
  assert.deepEqual(valueAtKey(json, "a.missing"), { found: false });
  assert.deepEqual(valueAtKey(json, "a.b.c"), { found: false }, "through a string");
  assert.deepEqual(valueAtKey(json, "a.list.0"), { found: false }, "an array is not walked by index");
  assert.deepEqual(valueAtKey(json, "a.constructor"), { found: false }, "an inherited name is not a key the file wrote");
  assert.ok(doesValueMatch("x", "x"));
  assert.ok(doesValueMatch(0.7, "0.7") && doesValueMatch(true, "true") && doesValueMatch(null, "null") && doesValueMatch([1, 2], "[1,2]"));
  assert.ok(!doesValueMatch("x", "y") && !doesValueMatch(0.7, "0.70") && !doesValueMatch(undefined, "undefined"));
});

test("POSITIVE CONTROL: the exact shape of agent-org#782 -- a `routing.question=choice` line, `Closes a11ign/a11ign#4904`, the consumer's file without the key -- is REFUSED", () => {
  const { read } = reader({ [`${CONSUMER}:${FILE}`]: WITHOUT_KEY });
  const report = consumerDeclarationReport(CLOSES_4904, ACCEPTANCE_782, read);
  assert.equal(report.ok, false, "a check that cannot refuse is the defect this row exists to remove");
  const text = failedText(report);
  assert.match(text, /a11ign\/a11ign:\.agent-org\/project\.json/, "names the file");
  assert.match(text, /`routing\.question`/, "names the key");
  assert.match(text, /\(absent\)/, "says what it holds now");
  assert.match(text, /`choice`/, "and what it must hold");
  const verdict = consumerDeclarationVerdict(report);
  assert.equal(verdict?.exit, 1);
  const printed = verdict?.lines.join("\n") ?? "";
  assert.match(printed, /\(a\) write `Closes: none -- <reason>`/);
  assert.match(printed, /\(b\) land the consumer's declaration first/);
});

test("the refusal names what the key holds when it holds another value", () => {
  const { read } = reader({ [`${CONSUMER}:${FILE}`]: JSON.stringify({ routing: { question: "traits" } }) });
  const text = failedText(consumerDeclarationReport(CLOSES_4904, ACCEPTANCE_782, read));
  assert.match(text, /`routing\.question` = "traits" and must hold `choice`/);
});

test("it PASSES with no line: asked nothing of the consumer, and the verdict has nothing to say", () => {
  const { read, asked } = reader({});
  const report = consumerDeclarationReport(CLOSES_4904, "The engineer route is ONE choice.\n\nCloses a11ign/a11ign#4904\n", read);
  assert.deepEqual(report, { ok: true, note: null });
  assert.equal(consumerDeclarationVerdict(report), null);
  assert.deepEqual(asked, []);
});

test("it PASSES when the key already holds the value, having read the file once", () => {
  const { read, asked } = reader({ [`${CONSUMER}:${FILE}`]: WITH_KEY });
  const text = `${LINE}\n${LABEL} ${CONSUMER}:${FILE} schema=1\n`;
  const report = consumerDeclarationReport(CLOSES_4904, text, read);
  assert.equal(report.ok, true);
  assert.deepEqual(asked, [`${CONSUMER}:${FILE}`], "two lines naming one file are one read");
});

test("it PASSES `Closes: none -- <reason>` with a line, and does not read the consumer (the directing row stays open)", () => {
  const { read, asked } = reader({ [`${CONSUMER}:${FILE}`]: WITHOUT_KEY });
  const report = consumerDeclarationReport(NONE, ACCEPTANCE_782, read);
  assert.equal(report.ok, true);
  assert.match(report.ok ? report.note ?? "" : "", /closes no row/);
  assert.deepEqual(asked, []);
});

test("a malformed line is still named when the PR closes nothing, and REFUSES when it closes a row", () => {
  const text = `${LABEL} a/b:p.json routing.question\n`;
  const none = consumerDeclarationReport(NONE, text, reader({}).read);
  assert.equal(none.ok, true);
  assert.match(none.ok ? none.note ?? "" : "", /line 1/);
  const closing = consumerDeclarationReport(CLOSES_4904, text, reader({}).read);
  assert.equal(closing.ok, false);
  assert.match(failedText(closing), /line 1 `.*routing\.question` is not a Consumer-declaration: line/);
});

test("a file that cannot be READ, or is not JSON, is a refusal naming that, never a pass", () => {
  const unread = consumerDeclarationReport(CLOSES_4904, ACCEPTANCE_782, reader({}).read);
  assert.equal(unread.ok, false);
  assert.match(failedText(unread), /could not READ a11ign\/a11ign:\.agent-org\/project\.json/);
  const notJson = consumerDeclarationReport(CLOSES_4904, ACCEPTANCE_782, reader({ [`${CONSUMER}:${FILE}`]: "<html>" }).read);
  assert.equal(notJson.ok, false);
  assert.match(failedText(notJson), /is not JSON/);
});

test("one satisfied declaration does not excuse another: each unmet key is its own reason", () => {
  const { read } = reader({ [`${CONSUMER}:${FILE}`]: WITH_KEY });
  const text = `${LINE}\n${LABEL} ${CONSUMER}:${FILE} github.identity=a11ign-ai-workers\n`;
  const report = consumerDeclarationReport(CLOSES_4904, text, read);
  assert.equal(report.ok, false);
  assert.equal(report.ok === false ? report.reasons.length : 0, 1);
  assert.match(failedText(report), /line 2.*`github\.identity` \(absent\)/);
});

test("the step: a source with no text is skipped and says why; it is never read as a PR that declares nothing", () => {
  const skipped = consumerDeclarationStep(CLOSES_4904, () => ({ text: null, named: "ACCEPTANCE-SOURCE: none (no file)" }), reader({}).read);
  assert.equal(skipped?.exit, 0);
  assert.match(skipped?.lines.join("\n") ?? "", /skipped the consumer-declaration comparison -- ACCEPTANCE-SOURCE: none/);
  const refused = consumerDeclarationStep(CLOSES_4904, () => ({ text: ACCEPTANCE_782, named: "ACCEPTANCE-SOURCE: file x" }), reader({ [`${CONSUMER}:${FILE}`]: WITHOUT_KEY }).read);
  assert.equal(refused?.exit, 1);
});

const CHECK_CLI = new URL("../closes-mismatch-check.ts", import.meta.url);

/** A `gh` that answers the consumer's file, the one `file` asked for by its `args` (`consumerFile` is its text), and no `git` repository where the command stands. */
const consumerGh = (consumerFile: string | null): StandIn => ({ file, args }) => {
  if (file === "git") return { status: 128, stderr: "fatal: not a git repository\n" };
  if (file !== "gh") return undefined;
  if (!args.join(" ").includes("contents/")) return { status: 1, stderr: `unexpected gh call: ${args.join(" ")}\n` };
  return consumerFile === null ? { status: 1 } : { stdout: consumerFile };
};

/**
 * The command's entry as CI runs it, run here. The body is the acceptance source, because the temporary directory is no git repository and has no `.acceptance/` file to read.
 * @param body the pull request body, which carries the declaration line
 * @param consumerFile the consumer's file text, answered as the `gh` read, or `null` for a file that cannot be read
 * @param author the pull request author's login
 */
async function runCli(body: string, consumerFile: string | null, author = "dependabot[bot]") {
  const entry = asProgram(CHECK_CLI, ["4999"], () => main());
  const ran = await answeringPrograms(consumerGh(consumerFile), () => inProcess(entry, { PR_BODY: body, PR_AUTHOR: author }, temporaryDirectory("consumer-declaration-")));
  return { status: ran.status, out: ran.stdout };
}

test("CLI: agent-org#782's shape exits 1 with the file, the key and both ways out, and asks for the one file", async () => {
  const { status, out } = await runCli(`Closes a11ign/a11ign#4904\n\n${LINE}\n`, WITHOUT_KEY);
  assert.equal(status, 1, out);
  assert.match(out, /^CLOSES MISMATCH: REFUSED -- this PR says a consumer's declaration must carry a value/);
  assert.match(out, /a11ign\/a11ign:\.agent-org\/project\.json has no `routing\.question` \(absent\)/);
  assert.match(out, /\(b\) land the consumer's declaration first/);
});

test("CLI: a file that cannot be read exits 1 naming that", async () => {
  const { status, out } = await runCli(`Closes a11ign/a11ign#4904\n\n${LINE}\n`, null);
  assert.equal(status, 1, out);
  assert.match(out, /could not READ a11ign\/a11ign:\.agent-org\/project\.json/);
});

test("CLI: an author whose body is no source has its comparison skipped and named, never read as declaring nothing", async () => {
  const { out } = await runCli(`Closes a11ign/a11ign#4904\n\n${LINE}\n`, WITHOUT_KEY, "someone-else");
  assert.match(out, /skipped the consumer-declaration comparison -- ACCEPTANCE-SOURCE: none/);
  assert.doesNotMatch(out, /REFUSED -- this PR says a consumer's declaration/);
});
