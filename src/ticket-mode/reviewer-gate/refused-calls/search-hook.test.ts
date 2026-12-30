/** HEY-482: the wide-search refusal of a pull request reviewer, and how each engine is given it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { INSIDE, OUTSIDE } from "../../../review/review-trust.ts";
import { reviewerGate } from "../../reviewer-port/gate-modules.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import type { SearchRoots } from "../../wide-search/wide-search.types.ts";
import { claudeReviewerArguments } from "../claude-reviewer.ts";
import { spawnReviewerAsync } from "../reviewer-start-async.ts";
import { codexHookCommand, reviewerRoots, searchHookAnswer } from "./search-hook.ts";
import type { Run, SearchHookFor } from "./search-hook.types.ts";
import { codexHookArguments, guardedCodexReview, hostSearchHook } from "./search-hook-start.ts";

const ROOTS: SearchRoots = { home: "/srv/u", guarded: ["/srv/u", "/srv/trees"], siblings: ["/srv/trees"], clones: ["/srv/repos/a"] };
const KEY = "/<session-flags>/config.toml:pre_tool_use:0:0";
const listing = (roots: SearchRoots) => async () => [{ key: KEY, command: codexHookCommand(roots), source: "sessionFlags", currentHash: "sha256:abc" }];
const version = async () => "codex-cli 9";
const call = (tool: string, input: object) => JSON.stringify({ tool_name: tool, tool_input: input, cwd: "/srv/reviews/reviewer-7" });
const answer = (tool: string, input: object) => searchHookAnswer(JSON.stringify(reviewerRoots(ROOTS, "/srv/reviews/reviewer-7")), call(tool, input));

const WIDE = [["Bash", { command: "rg x /srv/trees" }], ["Bash", { command: "rg x /srv/reviews" }], ["Bash", { command: "ls -R .." }], ["Grep", { pattern: "x", path: "/srv/u" }],
  ["Glob", { pattern: "/srv/reviews/**/a" }], ["Bash", { command: "rg x /srv/reviews/reviewer-*" }], ["Bash", { command: "rg x /srv/trees/HEY-*" }], ["Bash", { command: "rg x ~" }]] as const;

for (const [tool, input] of WIDE) {
  test(`a reviewer's ${tool} search ${JSON.stringify(input)} exits 2 with the refusal`, () => {
    const { code, error } = answer(tool, input);
    assert.equal(code, 2);
    assert.match(error, /^refused, because/);
  });
}

test("a reviewer's search of its own checkout is allowed, and so is a call that is no search", () => {
  for (const command of ["rg x", "rg x /srv/reviews/reviewer-7", "cat /srv/trees/a"]) assert.deepEqual(answer("Bash", { command }), { code: 0, error: "" }, command);
});

for (const [name, roots, payload] of [["no folders", undefined, call("Bash", { command: "rg x /" })], ["a payload that is no JSON", JSON.stringify(ROOTS), "not json"]] as const) {
  test(`${name} allows the call, and says so`, () => {
    const { code, error } = searchHookAnswer(roots, payload);
    assert.equal(code, 0);
    assert.match(error, /could not judge the call/);
  });
}

test("Codex is given the hook and trust for that one hook, and never the bypass flag; the hash is asked once for a version and a hook", async () => {
  let asked = 0;
  const list = async () => { asked++; return listing(ROOTS)(); };
  const flags = await codexHookArguments(ROOTS, { version, list });
  assert.equal(flags[0], "-c");
  assert.ok(codexHookCommand(ROOTS).startsWith(`'${process.execPath}' `));
  assert.match(flags[1], /^hooks\.PreToolUse=\[\{matcher="\^Bash\$",hooks=\[\{type="command",command=".*ticket:search-hook/);
  assert.deepEqual(flags.slice(2), ["-c", `hooks.state={"${KEY}"={trusted_hash="sha256:abc"}}`]);
  assert.ok(flags.every((flag) => !flag.includes("dangerously")));
  assert.deepEqual(await codexHookArguments(ROOTS, { version, list }), flags);
  assert.equal(asked, 1);
  await codexHookArguments(ROOTS, { version: async () => "codex-cli 10", list });
  assert.equal(asked, 2);
});

test("a hook Codex does not list from the session's flags, with a key and a hash, is not trusted", async () => {
  const command = codexHookCommand({ ...ROOTS, home: "/unlisted" });
  for (const hook of [{ key: KEY, command, source: "user", currentHash: "h" }, { key: KEY, command: "other", source: "sessionFlags", currentHash: "h" }, { command, source: "sessionFlags", currentHash: "h" }, { key: KEY, command, source: "sessionFlags" }]) {
    await assert.rejects(codexHookArguments({ ...ROOTS, home: "/unlisted" }, { version, list: async () => [hook] }), /listed no such hook/);
  }
});

const herdr = () => {
  const calls: (readonly string[])[] = [];
  const run = async (commandArguments: readonly string[]) => { calls.push(commandArguments); return JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } }); };
  return { run, started: () => calls.find((commandArguments) => commandArguments.includes("start")) ?? [] };
};
const ORDER = { session: "reviewer-7", cause: "draft-awaiting-verdict", trust: INSIDE } as const;
const hooked: SearchHookFor = hostSearchHook({ roots: () => ROOTS, arguments: (roots) => codexHookArguments(roots, { version, list: listing(roots) }) });

for (const trust of [INSIDE, OUTSIDE]) {
  test(`a Codex reviewer, ${trust} the org, is started with the trusted hook and no bypass flag`, async () => {
    const { run, started } = herdr();
    const answered = await spawnReviewerAsync({ ...ORDER, trust }, [], { run, cwd: "/srv/reviews/reviewer-7", searchHook: hooked });
    assert.ok(!("refusal" in answered), JSON.stringify(answered));
    assert.ok(started().some((word) => word.startsWith("hooks.PreToolUse=") && word.includes("/srv/reviews")), started().join(" "));
    assert.ok(started().some((word) => word.startsWith("hooks.state=")));
    assert.ok(started().every((word) => !word.includes("bypass-hook-trust")));
  });
}

test("a Claude reviewer's settings run the hook before Bash, Grep and Glob, guarding the checkouts' folder", async () => {
  const { run, started } = herdr();
  await spawnReviewerAsync({ ...ORDER, engine: "claude" }, [], { run, cwd: "/srv/reviews/reviewer-7", claudeReady: async () => null, searchHook: hooked });
  const words = started();
  const [hook] = JSON.parse(words[words.indexOf("--settings") + 1]).hooks.PreToolUse;
  assert.equal(hook.matcher, "Bash|Grep|Glob");
  assert.deepEqual([hook.hooks[0].type, hook.hooks[0].command, hook.hooks[0].timeout], ["command", process.execPath, 30]);
  assert.equal(hook.hooks[0].args[1], "ticket:search-hook");
  assert.ok(JSON.parse(hook.hooks[0].args[2]).guarded.includes("/srv/reviews"));
});

test("a Claude reviewer with no guarded folders is given no hook", () => {
  const words = claudeReviewerArguments({ model: "opus", environment: {} });
  assert.equal(JSON.parse(words[words.indexOf("--settings") + 1]).hooks, undefined);
});

test("a trust that cannot be read starts the Codex reviewer without the hook and logs an error", async () => {
  const log: string[] = [];
  const searchHook = hostSearchHook({ roots: () => ROOTS, arguments: async () => { throw new Error("app-server is gone"); }, log: (line) => { log.push(line); } });
  const { run, started } = herdr();
  const answered = await spawnReviewerAsync(ORDER, [], { run, cwd: "/srv/reviews/reviewer-7", searchHook });
  assert.ok(!("refusal" in answered), JSON.stringify(answered));
  assert.ok(started().length > 0 && started().every((word) => !word.startsWith("hooks.")));
  assert.deepEqual(log, ["reviewer reviewer-7 starts with no refusal of a wide search: app-server is gone level=error"]);
});

/** What `run` writes to the log, which the gate's hook source writes to the console. */
async function loggedBy(run: Run): Promise<string> {
  const lines: string[] = [];
  const written = console.error;
  console.error = (line: string) => { lines.push(line); };
  await restoring(run, written);
  return lines.join("\n");
}

/** `run`, with `console.error` put back to `written` afterwards. */
async function restoring(run: Run, written: typeof console.error): Promise<void> {
  try {
    await run();
  } finally {
    console.error = written;
  }
}

test("the gate the board loads asks the host's hook for each reviewer it starts", async () => {
  await loadReviewerGate();
  const options = { run: herdr().run, cwd: temporaryDirectory("hooked-start-"), claudeReady: async () => null };
  const logged = await loggedBy(() => reviewerGate().wake.spawnReviewerAsync({ ...ORDER, engine: "claude" }, [], options));
  assert.match(logged, /^reviewer reviewer-7 starts with no refusal of a wide search: .*`clones`.* level=error$/);
});

const SETTINGS = { clones: { a: "/srv/repos/a" }, worktreeRoot: "/srv/trees", stateDir: "/srv/state" };
const ASK = { cwd: "/srv/trees/HEY-1/a", prompt: "p", model: "m", effort: "low" };

test("the local review runs under the hook, its own ticket's folder left open, and without it when Codex will not trust it", async () => {
  const seen: (readonly string[])[] = [];
  const review = async (_ask: unknown, options: readonly string[]) => { seen.push(options); return "verdict"; };
  let guarded: readonly string[] = [];
  assert.equal(await guardedCodexReview(ASK, SETTINGS, { review, arguments: async (roots) => { guarded = roots.guarded; return ["-c", "hook"]; } }), "verdict");
  const log: string[] = [];
  await guardedCodexReview(ASK, SETTINGS, { review, arguments: async () => { throw new Error("no codex"); }, log: (line) => { log.push(line); } });
  assert.deepEqual(seen, [["-c", "hook"], []]);
  assert.ok(guarded.includes("/srv/trees") && !guarded.includes("/srv/trees/HEY-1"), guarded.join(" "));
  assert.match(log.join(""), /no refusal of a wide search: no codex/);
});

test("HEY-559: a reviewer's whole check exits 2 with the refusal, and only as a shell command", () => {
  const { code, error } = answer("Bash", { command: "npm run check:changed" });
  assert.equal(code, 2);
  assert.match(error, /^refused, because this is the project's whole check/);
  assert.deepEqual(answer("Grep", { pattern: "x", command: "npm run check:changed" }), { code: 0, error: "" });
});
