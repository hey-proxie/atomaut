import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, afterEach, beforeEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { EXIT_NOTHING_SENT, main as prOpen, sendToGitHub, unstampableRefusal } from "../../pulls/pr-open.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));

/**
 * The acceptance text comes from the file the diff adds, because the pull request body is no longer an acceptance source.
 * @param body the text the acceptance file carries
 */
const withAcceptanceFile = (body: string) => ({
  git: (arguments_: string[]) => (arguments_[0] === "diff" ? ".acceptance/agent~example-1.md" : "x"), readFile: () => body,
});

/** The private directories the filing tests wrote state into, removed when the file is done (`private-tmp` refuses a test that leaves one). */
const scratch: string[] = [];
after(() => { for (const directory of scratch) rmSync(directory, { recursive: true, force: true }); });

afterEach(() => forgetActivation());

test("(11) pr:open: a create with no nameable owner is REFUSED before anything is sent; a live one is stamped (and the label made when absent)", () => {
  assert.equal(unstampableRefusal("create", "ceo"), null, "control: a live session stamps");
  assert.match(present(unstampableRefusal("create", null), "the refusal of a create with no owner"), /REFUSED -- no session could be named as its owner[\s\S]*Closes <owner\/repo>#<n>[\s\S]*Nothing was sent/);
  assert.match(present(unstampableRefusal("create", "worker-0"), "the refusal of a create owned by worker-0"), /`worker-0` is not a live session/);
  assert.equal(unstampableRefusal("edit", null), null, "an edit never creates a label");

  const sent: string[][] = [];
  const error: string[] = [];
  const body = "## Acceptance\n\nnode -e \"process.exit(0)\"\n\nCloses: none -- a test fixture\n";
  const open = (owner: string | null) => prOpen({ argv: ["create", "--draft", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`], dependencies: { run: (a) => { sent.push(a); }, ...withAcceptanceFile(body),
    prHead: () => ({ ref: "x", oid: "x" }), runAcceptance: () => 0, runMutation: () => 0, owner: () => owner, rowLabels: () => [],
    labelExists: () => false, out: () => {}, err: (line) => { error.push(line); } } });
  assert.equal(open(null), EXIT_NOTHING_SENT);
  assert.equal(sent.length, 0, "nothing reached gh");
  assert.match(error.join(""), /pr-open: REFUSED -- no session could be named/);
  assert.equal(open("ceo"), 0);
  assert.deepEqual(sent.map((a) => a.slice(0, 2).join(" ")), ["fake-pull-write create", "fake-label-create session:ceo", "fake-label session:ceo"], "the label is created in the repository the PR is opened in, then stamped (the steps the code host builds; their real argument lists are plugins/github/rows/pulls/pullwork-rows.test.ts)");
  assert.ok(sent[2].includes("session:ceo"));
});

test("A11-464: the person's interactive session opens a draft with no Draft-because line, labelled with it and not armed; a worker session still needs the line", () => {
  const body = "## Acceptance\n\nnode -e \"process.exit(0)\"\n\nCloses: none -- a test fixture\n";
  const open = (owner: string | null, argv: string[]) => {
    const sent: string[][] = [];
    const error: string[] = [];
    const code = prOpen({ argv: ["create", ...argv, "--body", body], dependencies: { run: (a) => { sent.push(a); }, ...withAcceptanceFile(body),
      prHead: () => ({ ref: "x", oid: "x" }), runAcceptance: () => 0, runMutation: () => 0, owner: () => owner, rowLabels: () => [],
      labelExists: () => true, out: () => {}, err: (line) => { error.push(line); } } });
    return { code, sent, said: error.join("") };
  };
  const draft = open("interactive", ["--draft"]);
  assert.equal(draft.code, 0, draft.said);
  assert.deepEqual(draft.sent.map((a) => a[0]), ["fake-pull-write", "fake-label"]);
  assert.ok(draft.sent[1].includes("session:interactive"));
  const ready = open("interactive", []);
  assert.deepEqual(ready.sent.map((a) => a[0]), ["fake-pull-write", "fake-label"], "a ready create of the interactive session is labelled, never armed: the person merges");
  const worker = open("ceo", ["--draft"]);
  assert.equal(worker.code, EXIT_NOTHING_SENT);
  assert.match(worker.said, /`--draft` without a reason/);
  const workerReady = open("ceo", []);
  assert.equal(workerReady.sent[0][0], "fake-pull-write");
  assert.ok(workerReady.sent.some((a) => a[0] === "fake-arm"), "control: a worker's ready create is armed");
});

test("(12) sendToGitHub is unchanged for a stamped create: the label step still runs after the arm", () => {
  const ran: string[][] = [];
  assert.equal(sendToGitHub("create", ["--draft"], { run: (a) => { ran.push(a); }, git: () => "", err: () => {}, owner: () => "ceo", labelExists: () => true }), 0);
  assert.deepEqual(ran.map((a) => a[0]), ["fake-pull-write", "fake-label"], "the create, then the label step (a draft is not armed)");
});
