// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is a stub that answers from a list and records each call: no network
/**
 * HEY-392: whether the board can push to a repository, from what a dry run says
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../../src/lib/test-each.ts";
import type { ExecResult } from "../../../src/plugins/manifest.types.ts";
import type { ExecOptions } from "../../../src/plugins/manifest.types.ts";
import { canPushTo } from "./push-access.ts";
import type { PushCall } from "./push-access.types.ts";

const FROM = { checkout: "/repos/atomaut", origin: "https://github.com/a11ign/agent-org.git" };
const OK: ExecResult = { status: 0, stdout: "", stderr: "" };
const refused = (stderr: string): ExecResult => ({ status: 128, stdout: "", stderr });
const DENIED = refused("remote: Permission to hey-proxie/atomaut.git denied to a-bot[bot].\nfatal: unable to access 'https://github.com/hey-proxie/atomaut.git/': The requested URL returned error: 403");

const git = (...answers: ExecResult[]) => {
  const calls: PushCall[] = [];
  const run = async (file: string, arguments_: readonly string[], options?: ExecOptions): Promise<ExecResult> => {
    calls.push({ args: [file, ...arguments_], options });
    return answers[calls.length - 1] ?? OK;
  };
  return { run, calls };
};

test("HEY-392: a dry run that is let through is true, asked as the worker over the current name", async () => {
  const { run, calls } = git(OK);
  assert.equal(await canPushTo("hey-proxie/atomaut", FROM, run), true);
  assert.deepEqual(calls.map(({ args }) => args), [["git", "-C", "/repos/atomaut", "push", "--dry-run", "--no-verify", "https://github.com/hey-proxie/atomaut.git", "HEAD:refs/heads/atomaut-push-check"]]);
  assert.deepEqual(calls[0].options, { timeoutMs: 30_000, env: { GIT_TERMINAL_PROMPT: "0", ATOMAUT_GH_ROLE: "workers" } });
});

test("HEY-392: an SSH origin is asked over SSH", async () => {
  const { run, calls } = git(OK);
  await canPushTo("hey-proxie/atomaut", { ...FROM, origin: "git@github.com:a11ign/agent-org.git" }, run);
  assert.ok(calls[0].args.includes("git@github.com:hey-proxie/atomaut.git"));
});

testEach("a refusal seen twice is false", [
  { name: "denied", said: DENIED.stderr },
  { name: "not granted", said: "remote: Write access to repository not granted.\nfatal: The requested URL returned error: 403" },
  { name: "archived", said: "remote: This repository was archived so it is read-only.\nfatal: The requested URL returned error: 403" },
  { name: "denied over SSH", said: "ERROR: Permission to hey-proxie/atomaut.git denied to a-user.\nfatal: Could not read from remote repository." },
], async ({ said }) => {
  const { run, calls } = git(refused(said as string), refused(said as string));
  assert.equal(await canPushTo("hey-proxie/atomaut", FROM, run), false);
  assert.equal(calls.length, 2);
});

testEach("anything else is could-not-ask", [
  { name: "a server error", answer: refused("remote: Internal Server Error\nfatal: unable to access: The requested URL returned error: 500") },
  { name: "a rate limit on a 403", answer: refused("remote: You have exceeded a secondary rate limit. Permission to x/y denied.\nfatal: The requested URL returned error: 403") },
  { name: "a timeout", answer: { status: null, stdout: "", stderr: "", signal: "SIGTERM" } },
  { name: "a repository not found", answer: refused("remote: Repository not found.\nfatal: repository 'https://github.com/x/y.git/' not found") },
  { name: "a failed login", answer: refused("fatal: Authentication failed for 'https://github.com/x/y.git/'") },
  { name: "an SSH key that is not accepted", answer: refused("git@github.com: Permission denied (publickey).") },
  { name: "a checkout that is not one", answer: refused("fatal: not a git repository") },
], async ({ answer }) => {
  const { run } = git(answer as ExecResult);
  assert.equal(await canPushTo("x/y", FROM, run), null);
});

test("HEY-392: one refusal followed by a dry run that is let through is not a no", async () => {
  const { run } = git(DENIED, OK);
  assert.equal(await canPushTo("x/y", FROM, run), true);
});
