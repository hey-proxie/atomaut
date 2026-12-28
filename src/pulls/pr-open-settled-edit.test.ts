/** HEY-543: `pr:open edit` of a merged or closed pull request, whose diff may be empty, sends its text without the checks of its files. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { defaultPullState } from "../pr-open/git-and-row-reads.ts";
import { REPO } from "../project/project-identity.ts";
import { ACCEPTANCE, BODY, BRANCH, gitFor, KEY, ticket } from "../ticket-mode/pull-opening/pr-open-ticket-fixture.ts";
import { EXIT_NOTHING_SENT, main, runFromCli } from "./pr-open.ts";
import type { MainOptions, MainSeams, PullStateReader } from "./pr-open.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const EMPTY = { files: [], added: [] };
const ACCEPTANCE_BODY = `${BODY}\nAcceptance:\n\`\`\`bash\ntrue\n\`\`\`\n`;
/** A body whose one `Mutation:` section holds a command, which {@link BODY}'s declaration of none would outrank. */
const MUTATING_BODY = `Closes ${KEY}\n\nAcceptance:\n\`\`\`bash\ntrue\n\`\`\`\n\nMutation:\n\`\`\`bash\npnpm run mutate x\n\`\`\`\n`;
const settledLine = (state: string) => `pr-open: #12 is ${state}, so its files are not compared with origin/main and its acceptance is not run.\n`;

/**
 * `edit 12` through `main`, with `flags` after the body, and what it sent, said, wrote and ran.
 * @param body the pull request body
 * @param over the seams a test replaces
 * @param flags further arguments of the edit
 */
function edit(body: string, over: MainSeams = {}, flags: readonly string[] = []) {
  const sent: string[][] = [];
  const said: string[] = [];
  const refused: string[] = [];
  const written: string[] = [];
  const ran: string[] = [];
  const code = main({ argv: ["edit", "12", "--body", body, ...flags], dependencies: {
    ticket: ticket(), git: gitFor(EMPTY), prHead: () => ({ ref: BRANCH, oid: "abc1234" }), pullState: () => "MERGED",
    run: (argv) => { sent.push(argv); }, write: (path) => { written.push(path); }, readFile: () => "",
    runAcceptance: (command) => { ran.push(command); return 0; }, runMutation: (command) => { ran.push(command); return 0; },
    rootFiles: new Set<string>(), lanes: { lanes: [] }, out: (line) => { said.push(line); }, err: (line) => { refused.push(line); }, ...over,
  } });
  return { code, sent, said: said.join(""), refused: refused.join(""), written, ran };
}

for (const state of ["MERGED", "CLOSED"]) {
  test(`HEY-543: the edit of a ${state.toLowerCase()} pull request is sent, and nothing is run or written`, () => {
    const result = edit(MUTATING_BODY, { pullState: () => state });
    assert.equal(result.code, 0, result.refused);
    assert.equal(result.sent.length, 1);
    assert.deepEqual([result.ran, result.written], [[], []]);
    const line = settledLine(state.toLowerCase());
    assert.ok(result.said.includes(line), result.said);
    assert.doesNotMatch(result.said, /ACCEPTANCE|MUTATION|FIRST-FLOW|REGION|CHANGESET/);
    assert.match(result.said, /CLOSES:/);
  });
}

test("HEY-543: the edit of an open pull request with an empty diff is refused as before, and writes the acceptance file", () => {
  const result = edit(ACCEPTANCE_BODY, { pullState: () => "OPEN" });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.refused, /the diff adds no file under \.acceptance/);
  assert.deepEqual([result.sent, result.written.length], [[], 1]);
});

test("HEY-543: a merged pull request's diff is checked against no Region and asked for no changeset", () => {
  const result = edit(BODY, { git: gitFor({ files: ["src/other.ts"], added: ["src/other.test.ts"] }), ticket: ticket({ hasChangesets: true }) });
  assert.equal(result.code, 0, result.refused);
  assert.equal(result.sent.length, 1);
  assert.doesNotMatch(result.said, /REGION|CHANGESET/);
});

test("HEY-543: the state is read of the pull request the edit names, in the repository it names", () => {
  const asked: string[][] = [];
  const pullState: PullStateReader = (repository, number) => { asked.push([repository, number]); return "MERGED"; };
  edit(BODY, { pullState });
  edit(BODY, { pullState }, ["--repo", "example/other"]);
  assert.deepEqual(asked, [[REPO, "12"], ["example/other", "12"]]);
});

test("HEY-543: the line of a settled pull request names the base the clone's default branch is", () => {
  const result = edit(BODY, { git: (commandArguments) => (commandArguments[0] === "symbolic-ref" ? "origin/develop" : gitFor(EMPTY)(commandArguments)) });
  assert.match(result.said, /not compared with origin\/develop /);
});

test("HEY-543: an edit from a tree that is not the pull request's head is refused before its state is read", () => {
  const result = edit(BODY, { prHead: () => ({ ref: BRANCH, oid: "def5678" }), pullState: () => { throw new Error("read"); } });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.refused, /PR #12's head is/);
  assert.doesNotMatch(result.refused, /could not be read/);
});

test("HEY-543: the edit of an open pull request still runs its acceptance and its `Mutation:` commands, and checks its Region", () => {
  const open = { pullState: () => "OPEN", git: gitFor(), readFile: () => ACCEPTANCE };
  const sent = edit(MUTATING_BODY, open);
  assert.equal(sent.code, 0, sent.refused);
  assert.deepEqual(sent.ran, ['node -e "process.exit(0)"', "pnpm run mutate x"]);
  const outside = edit(BODY, { ...open, git: gitFor({ files: ["src/other.ts"] }) });
  assert.match(outside.refused, /changed outside A11-74's Region/);
});

const UNREADABLE: [string, PullStateReader][] = [
  ["the read throws", () => { throw new Error("gh is down\nmore"); }],
  ["the answer names no state", () => null],
];

for (const [name, pullState] of UNREADABLE) {
  test(`HEY-543: an edit is refused when ${name}, naming the state and no missing paperwork`, () => {
    const result = edit(ACCEPTANCE_BODY, { pullState });
    assert.equal(result.code, EXIT_NOTHING_SENT);
    assert.match(result.refused, /the state of PR #12 could not be read from .* \((?:gh is down|the answer names no state)\)/);
    assert.doesNotMatch(result.refused, /missing|adds no|more/);
    assert.deepEqual([result.sent, result.written, result.ran], [[], [], []]);
  });
}

test("HEY-543: a merged pull request's body is still refused for a leak and for a Closes that names another ticket", () => {
  const leak = edit(`${BODY}\nThe box is at ${[192, 168, 1, 20].join(".")}.\n`);
  assert.equal(leak.code, EXIT_NOTHING_SENT, leak.said);
  const closes = edit("Closes A11-999\n");
  assert.equal(closes.code, EXIT_NOTHING_SENT, closes.said);
  assert.match(closes.said, /CLOSES: /);
  assert.deepEqual([leak.sent, closes.sent], [[], []]);
});

test("HEY-543: a merged row's edit is checked against no Region, and its claimed row is still asked", () => {
  const asked: string[] = [];
  const row: MainSeams = { ticket: undefined, owner: () => null, git: gitFor(EMPTY), code: [{ key: "", repo: REPO }],
    rowBody: () => { asked.push("region"); return "## Region\n\n```\nsrc/x.ts\n```\n"; }, claimedRows: () => { asked.push("claim"); return []; } };
  const closing = edit("Closes #4889\n", row);
  assert.equal(closing.code, 0, closing.refused);
  assert.deepEqual(asked, []);
  const closingNone = edit("Closes: none -- a follow-up\n", row);
  assert.equal(closingNone.code, 0, closingNone.refused);
  assert.deepEqual(asked, ["claim"]);
});

test("HEY-543: a merged row's bare Closes in another repository is still refused", () => {
  const lab = "example/other";
  const result = edit("Closes #4889\n", { ticket: undefined, owner: () => null, code: [{ key: "", repo: REPO }, { key: "lab", repo: lab }],
    git: (commandArguments) => (commandArguments[0] === "remote" ? `https://github.com/${lab}.git` : gitFor(EMPTY)(commandArguments)) });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.refused, /`Closes #4889` names an issue of example\/other/);
  assert.deepEqual(result.sent, []);
});

test("HEY-543: a create reads no state", () => {
  const refused: string[] = [];
  const code = main({ argv: ["create", "--body", BODY, "--title", "t"], dependencies: {
    ticket: ticket(), git: gitFor(), pullState: () => { throw new Error("read"); }, run: () => {}, runAcceptance: () => 0,
    readFile: () => ACCEPTANCE, rootFiles: new Set<string>(), lanes: { lanes: [] }, login: () => "a11ign-ai-workers", out: () => {}, err: (line) => { refused.push(line); },
  } });
  assert.equal(code, 0, refused.join(""));
});

for (const [name, environment] of [["a ticket run", { ATOMAUT_TICKET: KEY }], ["a row", {}]] as const) {
  test(`HEY-543: the CLI entry of ${name} hands \`main\` the reader of a pull request's state`, async () => {
    const given: MainOptions[] = [];
    await runFromCli(environment, { run: (options) => { given.push(options); return 0; }, readTicket: async () => ticket() });
    assert.equal(given[0]?.dependencies?.pullState, defaultPullState);
    assert.equal(given[0]?.dependencies?.ticket?.key, name === "a row" ? undefined : KEY);
  });
}
