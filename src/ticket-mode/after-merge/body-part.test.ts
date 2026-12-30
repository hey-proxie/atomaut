import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { POST_MERGE_RULE } from "../../../plugins/atomic-reviewer/prompt/after-merge-rules.ts";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { REPO } from "../../project/project-identity.ts";
import { EXIT_NOTHING_SENT, main } from "../../pulls/pr-open.ts";
import { acceptanceFileForBranch } from "../../specs/acceptance-file.ts";
import { readTicketContext } from "../pull-opening/pr-open-ticket.ts";
import type { TicketContext } from "../pull-opening/pr-open-ticket.types.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { briefText } from "../worker-files/worker-files.ts";
import { AFTER_MERGE_BRIEF_RULE } from "./body-part.ts";
import type { OpenSeams } from "./body-part.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const KEY = "A11-74";
const BRANCH = "admin/a11-74-x";
const TREE = `/work/.tickets/${KEY}/agent-org`;
const ACCEPTANCE_FILE = acceptanceFileForBranch(BRANCH);
const ACCEPTANCE = "## Acceptance\n\nnode -e \"process.exit(0)\"\n";
const BODY = `Closes ${KEY}\n\nMutation: none -- these tests drive the body part\n`;
const HEADING = "## After merge: how and by whom";

const OWNED = "The chairman: reads the page.";
const PLANNED = "The next five pull requests get no finding.";
const PLAIN = "The page loads in a second.";
const described = (...lines: string[]): string => `## Done-when\n\n### Before merge\n\n- a test\n\n### After merge\n\n${lines.map((line) => `- ${line}`).join("\n")}\n`;
const PLAN = `## After-merge checks\n\n- \`${PLANNED}\`\n  - Runner: person\n  - Escalation: outward\n  - Evidence: the totals\n`;

const gitFor = (arguments_: string[]): string => {
  if (arguments_[0] === "diff") return arguments_.includes("--diff-filter=A") ? ACCEPTANCE_FILE : "src/x.ts";
  if (arguments_[0] === "remote") return `https://github.com/${REPO}.git`;
  if (arguments_.includes("--abbrev-ref")) return BRANCH;
  if (arguments_.includes("--show-toplevel")) return TREE;
  return "abc1234";
};

/** The ticket context as `pr:open` reads it, from a ticket with `description` and, when given, an attached `plan`. */
async function contextOf(description: string, plan?: string): Promise<TicketContext> {
  const tracker = createFakeTracker([fakeTicket(KEY, { description, branch: BRANCH, team: "A11" })]);
  if (plan !== undefined) tracker.attach(KEY, `attachment-1-${KEY}-0001-plan-x.md`, plan);
  const context = await readTicketContext({ ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH }, {
    settings: () => parseTicketSettings({ clones: { "agent-org": TREE }, tickets: { worktreeRoot: "/work/.tickets", plan: String.raw`-plan-[^/]*\.md$` } }),
    source: () => tracker, git: gitFor, exists: () => false });
  return { ...context, readyRun: true };
}

test("HEY-343: a ticket with two After-merge lines shows the part in the body, with who from the line and from the plan, and the worker's how", async () => {
  const ticket = await contextOf(described(OWNED, PLANNED), PLAN);
  const result = open(ticket, ["--body", `${BODY}\nAfter-merge-how: 1 — open the page\nAfter-merge-how: 2 — count the reviews\n`, "--title", "t"]);
  assert.equal(result.code, 0, result.refused);
  assert.ok(result.body.endsWith(`${HEADING}\n\n- "${OWNED}"\n  - **Who:** The chairman\n  - **How:** open the page\n- "${PLANNED}"\n  - **Who:** run by the person\n  - **How:** count the reviews\n`), result.body);
  assert.doesNotMatch(result.body, /After-merge-how:/);
  assert.deepEqual(result.argv.slice(0, 4), ["fake-pull-write", "create", "--title", "t"]);
});

test("HEY-343: a line neither the ticket nor a plan gives a runner is an agent's", async () => {
  const result = open(await contextOf(described(PLAIN)), ["--body", `${BODY}\nAfter-merge-how: 1 — time the load\n`]);
  assert.match(result.body, /\*\*Who:\*\* run by an agent\n {2}- \*\*How:\*\* time the load/);
});

test("HEY-343: a ticket with no After-merge line shows no such part, and its arguments are sent as given", async () => {
  const arguments_ = ["--body", BODY, "--title", "t"];
  const result = open(await contextOf("## Done-when\n\n- a test\n"), arguments_);
  assert.equal(result.code, 0, result.refused);
  assert.deepEqual(result.argv, ["fake-pull-write", "create", ...arguments_]);
});

function assertRefusedForHow(ticket: TicketContext, extra: string): void {
  const result = open(ticket, ["--body", `${BODY}\n${extra}`]);
  assert.equal(result.code, EXIT_NOTHING_SENT, extra);
  assert.equal(result.sent.length, 0, extra);
  assert.match(result.refused, /1\. "The page loads in a second\."\n {5}After-merge-how: 1 — <how this line is run>/, extra);
}

test("HEY-343: a missing, blank or placeholder how is refused with the line to add, and nothing is sent", async () => {
  const ticket = await contextOf(described(PLAIN));
  const emptyPart = `${HEADING}\n\n- "${PLAIN}"\n  - **Who:** run by an agent\n  - **How:**\n`;
  for (const extra of ["", "After-merge-how: 1 —   \n", "After-merge-how: 1 — <how this line is run>\n", emptyPart]) assertRefusedForHow(ticket, extra);
  const filled = open(ticket, ["--body", `${BODY}\n${emptyPart}\nAfter-merge-how: 1 — time it\n`]);
  assert.equal(filled.body.match(/The page loads/g)?.length, 1, "the empty item is replaced, not repeated");
  assert.match(filled.body, /\*\*How:\*\* time it/);
});

test("HEY-343: a body that names every line, wrapped and in other quotes, is sent with its arguments unchanged", async () => {
  const arguments_ = ["--body", `${BODY}\n### After merge\n\nAn agent times it: \`The page loads\n  in a second.\`\n`, "--title", "t"];
  const result = open(await contextOf(described(PLAIN)), arguments_);
  assert.deepEqual(result.argv, ["fake-pull-write", "create", ...arguments_]);
});

test("HEY-343: a how given for a line the body only quotes is sent, not dropped", async () => {
  const result = open(await contextOf(described(PLAIN)), ["--body", `${BODY}\n## After merge\n\n- "${PLAIN}"\n\nAfter-merge-how: 1 — time it\n`]);
  assert.match(result.body, /\*\*How:\*\* time it/);
});

test("HEY-343: a body with CRLF endings, and a how wrapped onto indented lines, give the whole how", async () => {
  const ticket = await contextOf(described(PLAIN));
  const crlf = open(ticket, ["--body", `${BODY}\r\nAfter-merge-how: 1 — time it\r\n`]);
  assert.equal(crlf.code, 0, crlf.refused);
  assert.match(crlf.body, /\*\*How:\*\* time it\n/);
  const wrapped = open(ticket, ["--body", `${BODY}\nAfter-merge-how: 1 — open the page\n  and time the load\n`]);
  assert.match(wrapped.body, /\*\*How:\*\* open the page and time the load\n/);
  assert.equal(wrapped.body.match(/time the load/g)?.length, 1);
});

test("HEY-343: the part is added outside a code fence the body leaves open", async () => {
  const result = open(await contextOf(described(PLAIN)), ["--body", `${BODY}\nAfter-merge-how: 1 — time it\n\n~~~\nlog\n`]);
  assert.match(result.body, /log\n~~~\n\n## After merge: how and by whom/);
});

test("HEY-343: a ready create's verify stamp is read against the body the worker verified, and names its file", async () => {
  const written = `${BODY}\nAfter-merge-how: 1 — time it\n`;
  const read: string[] = [];
  const result = open(await contextOf(described(PLAIN)), ["--body", written], { verifyStamp: (body) => {
    read.push(body);
    return { state: "green", reasons: [], project: "p" };
  } });
  assert.equal(result.code, 0, result.refused);
  assert.deepEqual(read, [written]);
});

test("HEY-343: a body that names one line of two gains only the other, at the end of its own part", async () => {
  const own = `${HEADING}\n\n- "${OWNED}"\n  - **Who:** The chairman\n  - **How:** by hand\n\n## Notes\n\nlast\n`;
  const result = open(await contextOf(described(OWNED, PLAIN)), ["--body", `${BODY}\n${own}\nAfter-merge-how: 2 — time it\n`]);
  assert.equal(result.body.match(/The chairman: reads the page\./g)?.length, 1);
  assert.match(result.body, /\*\*How:\*\* by hand\n- "The page loads in a second\."\n.*\n.*time it\n\n## Notes\n\nlast/);
});

function assertBodyFileAndEdit(ticket: TicketContext, file: string): void {
  const written = `${BODY}\nAfter-merge-how: 1 — time it\n`;
  writeFileSync(file, written);
  const created = open(ticket, ["--body-file", file, "--title", "t"]);
  assert.ok(!created.argv.includes("--body-file") && !created.argv.includes(file), created.argv.join(" "));
  assert.match(created.body, /## After merge: how and by whom/);
  const edited = open(ticket, ["7", "--body", written], { mode: "edit" });
  assert.equal(edited.code, 0, edited.refused);
  assert.equal(edited.body, created.body);
  assert.equal(readFileSync(file, "utf8"), written, "the worker's file is not rewritten");
}

test("HEY-343: a body file is read and not rewritten, and an edit gets the same part", async () => {
  const directory = mkdtempSync(join(tmpdir(), "body-part-test-"));
  try {
    assertBodyFileAndEdit(await contextOf(described(PLAIN)), join(directory, "body.md"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("HEY-343: the part added after a closing Acceptance block leaves its commands as they were", async () => {
  const body = `${BODY}\nAfter-merge-how: 1 — time it\n\nAcceptance:\nnode -e "process.exit(0)"\n`;
  const result = open(await contextOf(described(PLAIN)), ["--body", body]);
  assert.equal(result.code, 0, result.refused);
  assert.match(result.body, /## After merge: how and by whom/);
  assert.deepEqual(extractAcceptanceSection(result.body), extractAcceptanceSection(body));
});

test("HEY-343: a line with a closing word next to a ticket key is quoted without the key, and passes the closes report", async () => {
  const result = open(await contextOf(described("The board closes A11-31 when it runs.")), ["--body", `${BODY}\nAfter-merge-how: 1 — read the board\n`]);
  assert.equal(result.code, 0, result.said + result.refused);
  assert.match(result.body, /"The board closes \[ticket\] when it runs\."/);
});

test("HEY-343: the brief says the reviewer's rule in the reviewer's words, for draft and ready runs", () => {
  const shared = "names how that line will be run and by whom";
  assert.ok(POST_MERGE_RULE.includes(shared));
  assert.ok(AFTER_MERGE_BRIEF_RULE.includes(shared));
  for (const drafts of [true, false]) {
    const brief = briefText({ ticket: fakeTicket(KEY), folder: "/f", ticketDir: "/d", attachments: [], clones: {}, worktreeCommand: "w", prOpenCommand: "pr:open", drafts, keywords: DEFAULT_KEYWORDS });
    assert.ok(brief.includes(AFTER_MERGE_BRIEF_RULE), `drafts: ${drafts}`);
  }
});

function open(ticket: TicketContext, arguments_: string[], { mode = "create", verifyStamp }: OpenSeams = {}) {
  const sent: string[][] = [];
  const refused: string[] = [];
  const said: string[] = [];
  const code = main({ argv: [mode, ...arguments_], dependencies: {
    ticket, verifyStamp, git: gitFor, run: (argv) => { sent.push(argv); }, runAcceptance: () => 0, readFile: () => ACCEPTANCE,
    prHead: () => ({ ref: BRANCH, oid: "abc1234" }), rootFiles: new Set<string>(), lanes: { lanes: [] }, login: () => "a11ign-ai-workers",
    out: (line) => { said.push(line); }, err: (line) => { refused.push(line); },
  } });
  const argv = sent[0] ?? [];
  return { code, sent, refused: refused.join(""), said: said.join(""), argv, body: argv[argv.indexOf("--body") + 1] ?? "" };
}

const NO_LINES = "## Done-when\n\n- a test\n";
const emptyPartsOf = [
  `${HEADING}\n`,
  `${HEADING}\n\n<!-- who and how -->\n\n<how this is run>\n`,
  `${HEADING}\n\n-\n- **Who:**\n  - **How:** <how>\n<!--\ntwo lines\n-->\n`,
];

test("HEY-363: a partial pull request with an empty After merge section is refused, and nothing is sent", async () => {
  const ticket = await contextOf(NO_LINES);
  for (const part of emptyPartsOf) assertRefusedAsEmpty(ticket, part);
});

function assertRefusedAsEmpty(ticket: TicketContext, part: string): void {
  const result = open(ticket, ["--body", `${BODY}\nPartial: step 1 of 2, the rest\n\n${part}`]);
  assert.deepEqual([result.code, result.sent.length], [EXIT_NOTHING_SENT, 0], part);
  assert.match(result.refused, /section is empty, and this pull request is partial \(step 1 of 2\)\. Write under it how, and by whom, the later step checks this one\./, part);
}

test("HEY-363: any other pull request is sent without the empty heading", async () => {
  const ticket = await contextOf(NO_LINES);
  for (const part of emptyPartsOf) assertHeadingTakenOut(ticket, part);
});

function assertHeadingTakenOut(ticket: TicketContext, part: string): void {
  const result = open(ticket, ["--body", `${BODY}\n${part}\n## Notes\n\nkept\n`]);
  assert.equal(result.code, 0, result.refused);
  assert.equal(result.body, `${BODY}\n## Notes\n\nkept\n`, part);
}

test("HEY-363: a section with words, or a fenced heading, is sent as given", async () => {
  const ticket = await contextOf(NO_LINES);
  for (const part of [`${HEADING}\n\nNone.\n`, `${HEADING}\n\n- **How:** the next step reads the log\n`, `~~~\n${HEADING}\n~~~\n`]) {
    const arguments_ = ["--body", `${BODY}\n${part}`];
    assert.deepEqual(open(ticket, arguments_).argv, ["fake-pull-write", "create", ...arguments_], part);
  }
});

test("HEY-549: a labelled line under Acceptance is in the part pr:open writes", async () => {
  const result = open(await contextOf(`## Acceptance\n\n- After merge: ${PLAIN}\n`), ["--body", `${BODY}\nAfter-merge-how: 1 — time the load\n`]);
  assert.equal(result.code, 0, result.refused);
  assert.ok(result.body.includes(`${HEADING}\n\n- "After merge: ${PLAIN}"\n  - **Who:** run by an agent\n  - **How:** time the load`), result.body);
  assert.match(AFTER_MERGE_BRIEF_RULE, /^For every After-merge line of the ticket, wherever it stands,/);
});

test("HEY-549: the worker's push step says an After-merge line is not partial wherever it stands", () => {
  const brief = briefText({ ticket: fakeTicket(KEY), folder: "/f", ticketDir: "/d", attachments: [], clones: {}, worktreeCommand: "w", prOpenCommand: "pr:open", drafts: false, keywords: DEFAULT_KEYWORDS });
  assert.ok(brief.includes("An After-merge line of the ticket, wherever it stands, is not partial"));
});
