/**
 * No repository and no process: the project is `memoryProject`, held to a real one by `verify-stamp-project.e2e.test.ts`.
 * The gate's own git and shell are run in `pr-open-requires-verify-stamp.e2e.test.ts`.
 */
import { afterEach, test, beforeEach } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT_NOTHING_SENT, main } from "../../pulls/pr-open.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { VERIFY_STATE, readingFromCheck, verifyDeclaration, withVerifyStamps, worktreeAtHead } from "../../specs/verify-stamp.ts";
import { BODY, memoryProject as fixture } from "../verify-stamp/verify-stamp-project.test.support.ts";
import type { StampOpenSettings } from "./pr-open-requires-verify-stamp.types.ts";
import type { StampOver, StampProject } from "../verify-stamp/verify-stamp-project.test.support.types.ts";
import assert from "node:assert/strict";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

/** The body is no longer an acceptance source, so the open's diff adds this file, and `readFile` returns the body's text as its content. */
const ACCEPTANCE_FILE = ".acceptance/agent~x.md";

test("#3215 (1): a READY open with no stamp is REFUSED naming the command that writes one; with a green stamp for this head it proceeds", () => {
  const project = fixture();
  const head = project.commit("one");
  const refused = open(project, { draft: false });
  assert.equal(refused.code, EXIT_NOTHING_SENT, refused.err);
  assert.deepEqual(refused.sent, [], "nothing was sent to GitHub");
  assert.match(refused.err, /no stamp/);
  assert.match(refused.err, /pnpm run verify -- --draft-body=body\.md/, "the line names the command that makes it green, with the body file the open was given");

  project.stamp(head);
  const accepted = open(project, { draft: false });
  assert.equal(accepted.code, 0, `POSITIVE CONTROL: the same open with a green stamp for this head proceeds: ${accepted.err}`);
  assert.equal(accepted.sent.some((arguments_) => arguments_[1] === "create"), true, "and sends the create");
});

test("#3215 (2): a stamp for an EARLIER head is refused as stale with both SHAs; a stamp for this head and another body is refused", () => {
  const project = fixture();
  const first = project.commit("one");
  project.stamp(first);
  const second = project.commit("two");
  const stale = open(project, { draft: false });
  assert.equal(stale.code, EXIT_NOTHING_SENT);
  assert.ok(stale.err.includes(`the stamp is for head ${first.slice(0, 9)}, this is ${second.slice(0, 9)}`), stale.err);

  project.stamp(second, { body: `${BODY}\n\nan edit after the stamp` });
  const other = open(project, { draft: false });
  assert.equal(other.code, EXIT_NOTHING_SENT);
  assert.match(other.err, /another body than the one now/);

  project.stamp(second);
  assert.equal(open(project, { draft: false }).code, 0, "POSITIVE CONTROL: the stamp for this head and this body is accepted");
});

test("#3215 (3): a stamp with a FAILED or a MISSING step is refused naming the step", () => {
  const project = fixture();
  const head = project.commit("one");
  const failed = openAfterStamp(project, head, { steps: { ts: "fail" } });
  assert.equal(failed.code, EXIT_NOTHING_SENT);
  assert.match(failed.err, /step ts: fail/);
  assert.doesNotMatch(failed.err, /step agentOrg/, "only the red step is named");

  const missing = openAfterStamp(project, head, { steps: { agentOrg: "" } });
  assert.equal(missing.code, EXIT_NOTHING_SENT);
  assert.match(missing.err, /step agentOrg: did not run/);
});

test("#3215 (4): a DRAFT with no stamp opens when the body reports pass, and is REFUSED when a body report fails", () => {
  const project = fixture();
  project.commit("one");
  const opened = open(project, { draft: true });
  assert.equal(opened.code, 0, opened.err);
  assert.equal(opened.sent.some((arguments_) => arguments_.includes("--draft")), true, "the draft was sent with no stamp at all");

  const refused = open(project, { draft: true, acceptance: 1 });
  assert.equal(refused.code, EXIT_NOTHING_SENT, "the control: the same draft is still refused for a failing body, so the door can say no");
  assert.deepEqual(refused.sent, []);
  assert.doesNotMatch(refused.err, /verify stamp/, "and not for a stamp");
});

test("#3215 (6): a project that declares no verify command is NOT refused, and says so by name", () => {
  const project = fixture({ declares: false });
  project.commit("one");
  assert.deepEqual(verifyDeclaration(project.author).script, null);
  const result = open(project, { draft: false });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /no verify declared for fixture-project/);

  const declared = fixture();
  declared.commit("one");
  assert.equal(open(declared, { draft: false }).code, EXIT_NOTHING_SENT, "THE CONTROL: the same open in a project that declares one is refused");
});

/**
 * Stamps `head` (with `over`), then runs the READY `pr-open create` that the stamp is meant to let through or refuse.
 * @param project the fixture project to stamp and open in
 * @param head the commit the stamp is written for
 * @param over the stamp's overrides, when any
 * @param over.body the body the stamp is written for, in place of the default
 * @param over.steps the status of each step, in place of a pass
 */
function openAfterStamp(project: StampProject, head: string, over?: StampOver) {
  project.stamp(head, over);
  return open(project, { draft: false });
}

/**
 * `pr-open create` from the author's tree, through the reading of the fixture's stamp.
 * @param project the fixture project whose author's tree is opened from
 * @param options the open's settings
 * @param options.draft whether the open is a draft
 * @param options.acceptance the exit status the body's acceptance check answers with
 */
function open(project: StampProject, { draft, acceptance = 0 }: StampOpenSettings) {
  const body = BODY;
  const sent: string[][] = [];
  const out: string[] = [];
  const error: string[] = [];
  const head = project.head();
  const code = main(["create", ...(draft ? ["--draft"] : []), "--head", "agent/x", "--body-file", "body.md", "--body", draft ? `${body}\nDraft-because: a test of the wrapper, not a review\n` : body], {
    run: (arguments_) => { sent.push(arguments_); },
    git: (arguments_) => (arguments_[0] === "diff" ? (arguments_.includes("--diff-filter=A") ? ACCEPTANCE_FILE : `work.txt\0${ACCEPTANCE_FILE}`) : (arguments_.includes("--abbrev-ref") ? "agent/x" : head)),
    readFile: () => body,
    prHead: () => ({ ref: "agent/x", oid: head }),
    runAcceptance: () => acceptance,
    runMutation: () => 0,
    owner: () => "ceo",
    verifyStamp: (text: string) => project.read({ dir: project.author, body: text }),
    out: (line) => { out.push(line); },
    err: (line) => { error.push(line); },
  });
  return { code, sent, out: out.join(""), err: error.join("") };
}

/**
 * A convinced-verdict draft at `head` from a reviewer who is not its author, owned by `worker-3215`.
 * @param head the commit the draft is at
 */
const convincedDraft = (head: string) => ({
  number: 7, isDraft: true, headRefOid: head, body: BODY, headRefName: "agent/x",
  statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }],
  author: { login: "a11ign-ai-workers" }, isCrossRepository: false, labels: [{ name: "session:worker-3215" }],
  comments: [{ body: `Review of #7 at \`${head.slice(0, 8)}\`, by \`reviewer\`: convinced.` }],
});
const stamped = (project: StampProject, prs: unknown[]) => withVerifyStamps(prs as never[], { checkout: project.checkout, git: project.git, read: project.read }) as any[];
test("#3215: a head with no worktree is red, an unreadable manifest is red and not a crash, and a pull request nobody read is not accused", () => {
  const project = fixture();
  const head = project.commit("one");
  assert.equal(worktreeAtHead({ checkout: project.checkout, head, git: project.git }), project.author,
    "the linked worktree is found by its HEAD");

  const [unknown] = stamped(project, [convincedDraft("f".repeat(40))]);
  assert.equal(unknown.verifyStamp.state, VERIFY_STATE.RED);
  assert.match(unknown.verifyStamp.reasons[0], /no worktree of fixture-project is at head fffffffff/);

  writeFileSync(join(project.checkout, "package.json"), "{ not json");
  const [broken] = stamped(project, [convincedDraft(head)]);
  assert.equal(broken.verifyStamp.state, VERIFY_STATE.RED);
  assert.match(broken.verifyStamp.reasons[0], /could not be read/);

  assert.equal(withVerifyStamps([convincedDraft(head)], { checkout: undefined })[0].verifyStamp, undefined, "no checkout to read: unstamped, accusing nobody");
  const ready = { ...convincedDraft(head), isDraft: false };
  assert.equal(stamped(project, [ready])[0].verifyStamp, undefined, "only drafts, the pull requests the ready action reaches");
});

test("the gate stamps the drafts of a list and leaves the ready pull requests beside them unstamped", () => {
  const project = fixture();
  const head = project.commit("one");
  const [draft, ready] = stamped(project, [convincedDraft(head), { ...convincedDraft(head), isDraft: false }]);
  assert.equal(draft.verifyStamp.state, VERIFY_STATE.RED);
  assert.equal(ready.verifyStamp, undefined);
});

test("the gate stamps a draft of a project with no verify script as no-verify, not green", () => {
  const project = fixture({ declares: false });
  const [draft] = stamped(project, [convincedDraft(project.commit("one"))]);
  assert.deepEqual(draft.verifyStamp, { state: VERIFY_STATE.NO_VERIFY, reasons: [], project: "fixture-project" });
});

/** A manifest that is there and cannot be opened. */
const denied = () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); };

test("a manifest that is there and cannot be opened is a refusal, never a project with no verify", () => {
  assert.throws(() => verifyDeclaration("/somewhere/project", denied), /package\.json cannot be read: permission denied/);
});

test("a check that exits red and names no reason did not answer, and says what it printed last", () => {
  const reading = readingFromCheck({ status: 1, stdout: "Error: cannot find verify\n", stderr: "" }, "p");
  assert.deepEqual(reading.reasons, ["the project's verify check did not answer (exit 1): Error: cannot find verify"]);
});

test("a red check's reasons are the lines it lists on stdout, one for one", () => {
  const reading = readingFromCheck({ status: 1, stdout: "verify: RED\n  - step ts: fail\n  - step changed: did not run\n", stderr: "warning: slow\n" }, "p");
  assert.deepEqual(reading.reasons, ["step ts: fail", "step changed: did not run"]);
});
