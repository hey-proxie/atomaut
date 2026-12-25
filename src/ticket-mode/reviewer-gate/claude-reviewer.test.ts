// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, bwrap, git and the trust writer are all injected; nothing is spawned
/** HEY-397: how the gate starts a reviewer on Claude Code. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CLAUDE_REVIEWER_SHELL, claudeReviewerArguments, claudeReviewerEnvironment, prepareClaudeReviewer } from "./claude-reviewer.ts";
import { startInvocation } from "./reviewer-invocation.ts";
import { spawnReviewerAsync } from "./reviewer-start-async.ts";

const ORDER = { session: "reviewer-7", cause: "draft-awaiting-verdict", trust: INSIDE, engine: "claude", model: "sonnet", hidden: "/state/tickets" } as const;

const after = (commandArguments: readonly string[], flag: string): string => commandArguments[commandArguments.indexOf(flag) + 1] ?? "";

test("claude is started with four tools that edit nothing, no settings file, no MCP server, and no memory", () => {
  const commandArguments = claudeReviewerArguments({ model: "opus", hidden: "/state/tickets", environment: { CODEX_HOME: "/moved/codex" } });
  assert.equal(after(commandArguments, "--model"), "opus");
  assert.equal(after(commandArguments, "--effort"), "high");
  assert.equal(after(commandArguments, "--setting-sources"), "");
  assert.equal(after(commandArguments, "--tools"), "Bash,Read,Grep,Glob");
  assert.ok(commandArguments.includes("--strict-mcp-config") && commandArguments.includes("--dangerously-skip-permissions"));
  const settings = JSON.parse(after(commandArguments, "--settings"));
  assert.deepEqual([settings.autoMemoryEnabled, settings.skipDangerousModePermissionPrompt], [false, true]);
  assert.deepEqual(settings.permissions.deny, ["Read(~/.claude/**)", "Read(~/.claude.json*)", "Read(~/.codex/**)", "Read(~/.ssh/**)", "Read(//proc/**)", "Read(//state/tickets/**)", "Read(//moved/codex/**)"]);
});

test("the pane's shell commands run through the sandbox script, told the checkout and the hidden folder", () => {
  assert.deepEqual(claudeReviewerEnvironment({ checkout: "/r/reviewer-7", hidden: "/state/tickets" }), { CLAUDE_CODE_SHELL_PREFIX: CLAUDE_REVIEWER_SHELL, ATOMAUT_REVIEW_CHECKOUT: "/r/reviewer-7", ATOMAUT_REVIEW_HIDDEN: "/state/tickets" });
});

test("an order on Claude starts claude with its model; an outside one is refused", () => {
  const started = startInvocation(ORDER, "reviewer-7", "w1:p1");
  assert.ok(!("refusal" in started));
  assert.deepEqual(started.profile, { kind: "claude", model: "sonnet", effort: "high" });
  assert.equal(after(started.args, "--kind"), "claude");
  assert.match("refusal" in startInvocation({ ...ORDER, trust: OUTSIDE }, "reviewer-7", "w1:p1") ? "refused" : "", /refused/);
});

test("the start opens the pane with the sandbox environment, and starts nothing when the sandbox does not work", async () => {
  const calls: (readonly string[])[] = [];
  const run = async (commandArguments: readonly string[]) => { calls.push(commandArguments); return JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } }); };
  const cwd = temporaryDirectory("claude-start-");
  const refused = await spawnReviewerAsync(ORDER, [], { run, cwd, claudeReady: async () => "bwrap cannot make a sandbox on this host" });
  assert.match("refusal" in refused ? refused.refusal : "", /no reviewer spawn for "reviewer-7": bwrap cannot/);
  assert.equal(calls.length, 0);
  const started = await spawnReviewerAsync(ORDER, [], { run, cwd, claudeReady: async () => null });
  assert.ok(!("refusal" in started), JSON.stringify(started));
  const create = calls.find((commandArguments) => commandArguments.includes("create"))!;
  assert.ok(create.includes(`CLAUDE_CODE_SHELL_PREFIX=${CLAUDE_REVIEWER_SHELL}`) && create.includes(`ATOMAUT_REVIEW_CHECKOUT=${cwd}`), create.join(" "));
});

const answer = (status: number, stdout = "", stderr = "") => ({ status, stdout, stderr });
const trustedExec = async (file: string) => (file === "bwrap" ? answer(0) : answer(0, "/clones/atomaut/.git\n"));
const brokenTrust = () => { throw new Error("config is not JSON"); };

test("before a start: the sandbox is checked, then the checkout and its clone are trusted", async () => {
  const trusted: string[][] = [];
  assert.equal(await prepareClaudeReviewer("/r/reviewer-7", { exec: trustedExec, trust: (directories) => { trusted.push([...directories]); } }), null);
  assert.deepEqual(trusted, [["/r/reviewer-7", "/clones/atomaut"]]);
});

test("before a start: a broken sandbox, a clone that is not found and a config that cannot be written each say why", async () => {
  assert.match(await prepareClaudeReviewer("/r/x", { exec: async () => answer(1, "", "bwrap: setting up uid map: Permission denied"), trust: brokenTrust }) ?? "", /bwrap cannot make a sandbox on this host \(bwrap: setting up uid map/);
  assert.match(await prepareClaudeReviewer("/r/x", { exec: async (file) => (file === "bwrap" ? answer(0) : answer(128, "", "not a git repository")), trust: brokenTrust }) ?? "", /the clone of \/r\/x could not be found/);
  assert.match(await prepareClaudeReviewer("/r/x", { exec: async () => answer(0, "/c/.git\n"), trust: brokenTrust }) ?? "", /could not be told to trust \/r\/x: config is not JSON/);
});
