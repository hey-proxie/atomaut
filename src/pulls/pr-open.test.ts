/**
 * A rate-limited `pr create` is held, not failed: the wrapper exits 75 for a write it queued, so pr-open does not call that a failure, attaches the arm and the session label to the held entry, and tells the author in words that stop a second copy and a question to a human.
 * The real process's status, terminal and variables are tested in `plugins/github/rows/runners-inherit.test.ts`, not here.
 * `openPulls` is wired into `main` for `create` only, so a refusal there is the wiring working and not just the check.
 * With `--repo`, the arm and the label name the tree's own branch, because gh refuses a merge with `--repo` and no selector.
 * The branch is read once per create, because a second read could name a different branch for the arm and the label.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { REPO } from "../project/project-identity.ts";
import { armAfterCreate, checkRegion, draftRefusal, EXIT_NOTHING_SENT, labelAfterCreate, main, sendToGitHub } from "./pr-open.ts";
import type { AskedRun, MainSeams, OpenPullsOf, Pull } from "./pr-open.types.ts";

/**
 * The body of a draft check, with one line of the Draft-because part.
 * @param line the line to put in the body
 */
const draftBodyWith = (line: string) => `## Acceptance\n\ntrue\n\nCloses #1\n${line}\n`;

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

test("a create GitHub refuses for a rate limit is exit 1, nothing sent, with the cause, and nothing after it is attempted", () => {
  const said: string[] = [];
  const ran: string[][] = [];
  const code = sendToGitHub("create", ["--head", "agent/x", "--title", "t", "--body", "b"], {
    run: (argv) => { ran.push(argv); throw new Error("GraphQL: API rate limit already exceeded"); },
    git: () => "abc1234", err: (line) => { said.push(line); }, owner: () => "ceo", labelExists: () => true,
  });
  assert.equal(code, EXIT_NOTHING_SENT);
  assert.match(said.join(""), /API rate limit already exceeded/);
  assert.deepEqual(ran.map((argv) => argv[1]), ["create"], "neither the arm nor the label of a pull request that does not exist");
});

test("THROUGH THE DEFAULT `run`: the code host's runner is asked for the terminal and the variable the wrapper refuses a create without", () => {
  const asked: AskedRun[] = [];
  const base = createFakeCodeHost();
  substituteCodeHost({ ...base, rows: { ...base.rows, runnerWith: (request) => (arguments_: readonly string[]) => {
    asked.push({ request, args: arguments_ });
    throw new Error("refused");
  } } });
  const code = sendToGitHub("create", ["--draft", "--head", "agent/x"], { git: () => "x", err: () => {}, owner: () => null });
  assert.equal(code, EXIT_NOTHING_SENT);
  assert.equal(asked.length, 1, "the create was made once and not repeated");
  assert.deepEqual(asked[0].args, ["fake-pull-write", "create", "--draft", "--head", "agent/x"]);
  assert.equal(asked[0].request?.inherit, true, "the author sees what gh says");
  assert.equal(asked[0].request?.env?.A11Y_PR_OPEN, "1");
});

/**
 * Runs the wrapper's own success path with a `run` that records argv. A PR opens ready and armed unless the author says --draft.
 * @param mode the pr:open mode, `create` or `edit`
 * @param rest the arguments after the mode
 * @returns the exit code and every argv the run was given
 */
const sendOk = (mode: string, rest: string[]) => {
  const ran: string[][] = [];
  const code = sendToGitHub(mode, rest, { run: (a) => { ran.push(a); }, git: () => "abc1234", err: () => {}, owner: () => null, labelExists: () => true });
  return { code, ran };
};

test("#4968: a create without --draft sends no --draft and is armed straight after", () => {
  const outcome = sendOk("create", ["--head", "agent/x", "--title", "t", "--body", "b"]);
  assert.equal(outcome.code, 0);
  assert.ok(!outcome.ran[0].includes("--draft"), "the wrapper never adds --draft");
  assert.equal(outcome.ran[1][0], "fake-arm", "armed at creation, as a docs-and-tests PR always was");
  assert.deepEqual(outcome.ran[1].slice(2), ["--head", "agent/x", "--title", "t", "--body", "b"], "the arm is built from the arguments the author gave");
});

test("#4968: an explicit --draft creates a draft that is NOT armed", () => {
  const outcome = sendOk("create", ["--draft", "--head", "agent/x", "--title", "t", "--body", "b"]);
  assert.ok(outcome.ran[0].includes("--draft"), "the explicit not-now is passed through");
  assert.deepEqual(outcome.ran.map((a) => a[1]), ["create"], "no merge step follows a draft");
  assert.equal(outcome.ran.some((a) => a[0] === "fake-arm"), false);
  assert.deepEqual(armAfterCreate("create", ["--draft"]), []);
});

test("#4968: edit never arms, draft or not", () => {
  const outcome = sendOk("edit", ["--body", "b"]);
  assert.deepEqual(outcome.ran.map((a) => a[1]), ["edit"]);
  assert.deepEqual(armAfterCreate("edit", ["--head", "agent/x"]), []);
  assert.equal(armAfterCreate("create", ["--head", "agent/x"]).length, 1, "positive control: a plain create does arm");
  assert.deepEqual(labelAfterCreate("edit", ["--head", "agent/x"], { owner: "ceo", branch: null }), [], "nor does an edit label");
});

const SECOND = "a11ign/second-half";
const CODE = [{ key: "agent-org", repo: REPO }, { key: "second", repo: SECOND }];
const ROW = `${REPO}#923`;
const regionRow = (paths: string[]) => `## What it is\n\nx\n\n## Region\n\n\`\`\`\n${paths.join("\n")}\n\`\`\`\n\n## Acceptance\n\nx\n`;
const SPANS = regionRow(["agent-org:src/row-file/row-file.ts", "second:src/other.ts"]);
const ONE_REPO = regionRow(["agent-org:src/row-file/row-file.ts"]);
const ACCEPTANCE_FILE_923 = ".acceptance/agent~pr-open-refuses-a-agent-org-923.md";
const openIn = (pulls: Pull[]) => (asked: string): Pull[] | null => (asked === SECOND ? pulls : []);
const SECOND_NAMES_ROW: Pull[] = [{ number: 4969, body: `Closes ${ROW}\n` }];

/** A `git` that answers what the Region check and `main` ask: the diff (`changed`), the added Acceptance file, and the head reads. */
const gitFor923 = (changed: string[]) => (arguments_: string[]) => {
  if (arguments_[0] === "diff") return (arguments_.includes("--diff-filter=A") ? [ACCEPTANCE_FILE_923] : changed).join("\0");
  if (arguments_[0] === "remote") return "deadbeef";
  if (arguments_.includes("--abbrev-ref")) return "agent/pr-open-refuses-a-agent-org-923";
  if (arguments_.includes("--short")) return "abc1234";
  return "deadbeef";
};

/**
 * Runs the Region check on a `Closes` of a row whose Region spans two repositories. A `Closes` of such a row is refused while another repository's open pull request names that row, because that half is still open.
 * @param openPulls lists a repository's open pull requests, or null when the list cannot be read
 * @param options the row's body and the files the diff changes
 * @param options.body the row's body as the check reads it
 * @returns the check's refusal, or null, and its note
 */
const checkWith = (openPulls: OpenPullsOf, { body = SPANS } = {}) =>
  checkRegion("Closes #923\n", ["--repo", REPO], { git: gitFor923(["src/row-file/row-file.ts"]), rowBody: () => body, rootFiles: new Set(), code: CODE, openPulls });

test("#923 done-when 1 (POSITIVE CONTROL): a Closes of a two-repository row, with an open pull request in the other repository naming the row, is REFUSED, "
  + "and the refusal names that pull request and the `Closes: none -- first half of` spelling", () => {
  const outcome = checkWith(openIn(SECOND_NAMES_ROW));
  assert.ok(outcome.refusal !== null, "refused");
  assert.equal(outcome.note, null);
  assert.ok(outcome.refusal.includes(`${SECOND}#4969`), "the pull request that holds the other half is named");
  assert.ok(outcome.refusal.includes(`Closes: none -- first half of ${ROW}`), "the spelling for this pull request is named");
});

test("#923 POSITIVE CONTROL (Refs): a `Refs` line in the other half's open pull request names the row too, and refuses", () => {
  const outcome = checkWith(openIn([{ number: 4970, body: `Refs ${ROW}\n` }]));
  assert.ok(outcome.refusal !== null && outcome.refusal.includes(`${SECOND}#4970`));
});

test("#923 done-when 2 (NEGATIVE CONTROL): the same row with NO other open pull request passes", () => {
  const outcome = checkWith(openIn([]));
  assert.equal(outcome.refusal, null, "nothing names the row, so the Closes stands");
  assert.notEqual(outcome.note, null, "and the pass says what it read");
});

test("#923 done-when 2 (NEGATIVE CONTROL): a single-repository row passes, even with an open pull request in the other repository naming it", () => {
  const outcome = checkWith(openIn(SECOND_NAMES_ROW), { body: ONE_REPO });
  assert.equal(outcome.refusal, null, "one repository's Region has no other half to be open");
});

test("#923 done-when 2 (NEGATIVE CONTROL): an open pull request that names ANOTHER row does not refuse", () => {
  const outcome = checkWith(openIn([{ number: 4971, body: `Closes ${REPO}#924\n` }]));
  assert.equal(outcome.refusal, null);
});

test("#923 done-when 2 (NEGATIVE CONTROL): an unreadable open-pull list REFUSES, naming the repository whose list it could not read", () => {
  const outcome = checkWith(() => null);
  assert.ok(outcome.refusal !== null, "refused, not passed as an empty list");
  assert.ok(outcome.refusal.includes(SECOND), "the repository is named");
  assert.match(outcome.refusal, /could not be read/);
});

test("#923 POSITIVE CONTROL (main): `create` of that Closes is refused by pr-open before anything is sent, and the Acceptance does not run", () => {
  const body = `## Acceptance\n\nnode -e "process.exit(0)"\n\nCloses #923\nMutation: none -- these tests drive the Region check\nDraft-because: the Region check is under test, not a review\n`;
  const argv = ["create", "--draft", "--repo", REPO, "--body", body];
  const sent: string[][] = [];
  const error: string[] = [];
  let acceptance = 0;
  const code = main({ argv, dependencies: {
    run: (arguments_: string[]) => { sent.push(arguments_); },
    git: gitFor923(["src/row-file/row-file.ts"]),
    prHead: () => ({ ref: "agent/pr-open-refuses-a-agent-org-923", oid: "deadbeef" }),
    runAcceptance: () => { acceptance += 1; return 0; },
    readFile: () => body,
    rowBody: () => SPANS,
    rootFiles: new Set(),
    code: CODE,
    owner: () => "ceo",
    login: () => "a11ign-ai-workers",
    openPulls: openIn(SECOND_NAMES_ROW),
    out: () => {},
    err: (line: string) => { error.push(line); },
  } });
  assert.equal(code, EXIT_NOTHING_SENT);
  assert.deepEqual(sent, [], "nothing was sent to GitHub");
  assert.equal(acceptance, 0, "refused before the Acceptance ran");
  assert.ok(error.join("").includes(`Closes: none -- first half of ${ROW}`));
});

/**
 * Runs `main` on `argv` with the sends and the Acceptance recorded. `--draft` is refused unless the body says why, and that refusal comes ahead of the Acceptance and of anything sent, so no acceptance runner or `gh` is reachable on the refused path.
 * @param argv the pr:open arguments
 * @param tree what is read from the checkout, for a case that has to get past the Acceptance
 * @returns the exit code, what was sent, how many Acceptance runs there were, and what was said
 */
const draftMain = (argv: string[], tree: MainSeams = {}) => {
  const sent: string[][] = [];
  const error: string[] = [];
  let acceptance = 0;
  const code = main({ argv, dependencies: {
    run: (arguments_: string[]) => { sent.push(arguments_); }, git: () => "", runAcceptance: () => { acceptance += 1; return 0; },
    readFile: () => "", owner: () => "ceo", login: () => "a11ign-ai-workers", out: () => {}, err: (line: string) => { error.push(line); }, ...tree,
  } });
  return { code, sent, acceptance, said: error.join("") };
};

test("a11ign#5036: `--draft` with no Draft-because line is REFUSED before anything is sent or run, and the remedy is named", () => {
  const outcome = draftMain(["create", "--draft", "--repo", REPO, "--title", "t", "--body", "## Acceptance\n\ntrue\n\nCloses #1\n"]);
  assert.equal(outcome.code, EXIT_NOTHING_SENT);
  assert.deepEqual(outcome.sent, [], "nothing was sent to GitHub");
  assert.equal(outcome.acceptance, 0, "refused before the Acceptance ran");
  assert.match(outcome.said, /--draft` without a reason/);
  assert.match(outcome.said, /Draft-because: <reason>/);
});

/**
 * Asserts that `mode` sends a pull request whose body has a `Hand-fix:` line of no set shape.
 * @param mode the pr:open mode, `create` or `edit`
 * @param option the argument after the mode
 */
function assertSentWithHandFixLine(mode: string, option: string): void {
  const body = "## Acceptance\n\nnode -e \"process.exit(0)\"\n\nCloses #1\nHand-fix: the gate did not file it - hyphen\nDraft-because: a test of the wrapper, not a review\n";
  const outcome = draftMain([mode, option, "--body", body], {
    git: (commandArguments: string[]) => (commandArguments[0] === "diff" ? ".acceptance/agent~example-1.md" : (commandArguments[0] === "remote" ? `https://github.com/${REPO}.git` : "x")), readFile: () => body,
    prHead: () => ({ ref: "x", oid: "x" }), runMutation: () => 0,
  });
  assert.equal(outcome.code, 0, `${mode}: ${outcome.said}`);
  assert.ok(outcome.sent.some(([write, asked]) => write === "fake-pull-write" && asked === mode), `${mode} was sent`);
}

test("a `Hand-fix:` line of any shape is prose: a create and an edit with one are sent", () => {
  assertSentWithHandFixLine("create", "--draft");
  assertSentWithHandFixLine("edit", "7");
});

test("a11ign#5036: a Draft-because line with a reason lets `--draft` through, and an EMPTY one does not", () => {
  assert.equal(draftRefusal("create", ["--draft"], draftBodyWith("Draft-because: work in progress, do not review")), null);
  assert.equal(draftRefusal("create", ["--draft"], draftBodyWith("Draft-because:   ")) === null, false, "a label with no reason is not a reason");
  assert.equal(draftRefusal("create", ["--draft"], draftBodyWith("not a Draft-because: line in prose")) === null, false, "the line starts the line");
});

test("a11ign#5036 (NEGATIVE CONTROL): a create without --draft, and an edit, are never refused for a missing reason", () => {
  assert.equal(draftRefusal("create", ["--head", "agent/x"], "no reason, and no draft"), null);
  assert.equal(draftRefusal("edit", ["--draft"], "an edit has no --draft to explain"), null);
});

const ATOMAUT_REPO = "a11ign/agent-org";
test("#952: the arm and the label are built from the tree's branch AND the arguments the author gave, which is the code host's to turn into the steps (the real argument lists: plugins/github/rows/pullwork-rows.test.ts)", () => {
  assert.deepEqual(armAfterCreate("create", ["--repo", ATOMAUT_REPO, "--title", "t"], "agent/x"), [["fake-arm", "agent/x", "--repo", ATOMAUT_REPO, "--title", "t"]]);
  assert.deepEqual(labelAfterCreate("create", ["--repo", ATOMAUT_REPO], { owner: "ceo", branch: "agent/x" }), [["fake-label", "session:ceo", "agent/x", "--repo", ATOMAUT_REPO]]);
});

test("#952 (NEGATIVE CONTROL): --draft arms nothing with --repo, and an owner who is not a live session labels nothing", () => {
  assert.deepEqual(armAfterCreate("create", ["--draft", "--repo", ATOMAUT_REPO], "agent/x"), []);
  assert.deepEqual(labelAfterCreate("create", ["--repo", ATOMAUT_REPO], { owner: null, branch: "agent/x" }), [], "a tree nobody stamped");
  assert.deepEqual(labelAfterCreate("create", ["--repo", ATOMAUT_REPO], { owner: "nobody-lives-here", branch: "agent/x" }), [], "an owner no live session answers for");
});

test("#952 THROUGH sendToGitHub: the arm and the label of a `--repo` create reach `run` naming the branch", () => {
  const ran: string[][] = [];
  const rest = ["--repo", ATOMAUT_REPO, "--title", "t", "--body", "b"];
  const code = sendToGitHub("create", rest, {
    run: (a) => { ran.push(a); }, git: (a) => (a.includes("--abbrev-ref") ? "agent/x" : "abc1234"), err: () => {},
    owner: () => "ceo", labelExists: () => true,
  });
  assert.equal(code, 0);
  assert.deepEqual(ran, [["fake-pull-write", "create", ...rest], ["fake-arm", "agent/x", ...rest], ["fake-label", "session:ceo", "agent/x", ...rest]]);
});

test("#952 (READ ONCE): the tree's branch is read once per create, and the arm and the label name that one read", () => {
  const ran: string[][] = [];
  let reads = 0;
  const git = (a: string[]) => (a.includes("--abbrev-ref") ? `agent/${++reads}` : "abc1234");
  const code = sendToGitHub("create", ["--repo", ATOMAUT_REPO, "--title", "t", "--body", "b"], {
    run: (a) => { ran.push(a); }, git, err: () => {}, owner: () => "ceo", labelExists: () => true,
  });
  assert.equal(code, 0);
  assert.equal(reads, 1);
  assert.deepEqual([ran[1][1], ran[2][2]], ["agent/1", "agent/1"], "the arm and the label name one branch");
});

test("#952 (NO READ OUTSIDE CREATE): an edit reads no branch at all, so the happy path pays no git subprocess it does not use", () => {
  let reads = 0;
  const git = (a: string[]) => { if (a.includes("--abbrev-ref")) reads++; return "abc1234"; };
  const ran: string[][] = [];
  const code = sendToGitHub("edit", ["42", "--repo", ATOMAUT_REPO, "--title", "t"], {
    run: (a) => { ran.push(a); }, git, err: () => {}, owner: () => "ceo", labelExists: () => true,
  });
  assert.equal(code, 0);
  assert.equal(reads, 0);
  assert.deepEqual(ran, [["fake-pull-write", "edit", "42", "--repo", ATOMAUT_REPO, "--title", "t"]]);
});
