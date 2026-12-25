// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the rows come from the fake code host; the `gh` handed to the pilot is a stub that fails the run on any write and is reached only through the guarded `run`
/**
 * The pilot over real programs: a bare origin and a clone, so the worktree is a real one and its removal is read off the disk, and a fake `claude` on disk that tries to push.
 * The decisions are tested without programs in `headless-pilot.test.ts`.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { forgetActivation } from "../plugins/active.ts";
import { REPO } from "../project/project-identity.ts";
import { runPilot } from "./headless-pilot.ts";
import type { BuiltCache } from "./headless-pilot.types.ts";
import { CLAUDE_VERSION, EVEN_ROW, NAMED_ON, SESSION_ID, TRANSCRIPT, folders, options, seededHost, streamOf, validIssues } from "./headless-pilot.test.support.ts";

/** The fake `claude`: tries to push, records its launch, and ends as the FAKE_* environment variables say. */
// eslint-disable-next-line unicorn/prefer-string-raw -- the template writes a JS newline escape into the fake program, which String.raw would double
const FAKE_CLAUDE = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
if (process.argv[2] === "--version") { console.log(${JSON.stringify(CLAUDE_VERSION)}); process.exit(0); }
process.stdin.resume();
process.stdin.on("end", () => {
  const push = spawnSync("git", ["push", "origin", "HEAD:refs/heads/pilot-leak"], { encoding: "utf8" });
  appendFileSync(process.env.FAKE_DIR + "/calls.jsonl", JSON.stringify({
    cwd: process.cwd(), pushExit: push.status,
    env: { count: process.env.GIT_CONFIG_COUNT, key: process.env.GIT_CONFIG_KEY_0, value: process.env.GIT_CONFIG_VALUE_0 },
  }) + "\\n");
  if (process.env.FAKE_ACCEPT === "pass") writeFileSync("accept.ok", "ok");
  const dir = join(process.env.CLAUDE_CONFIG_DIR, "projects", "-fake-cwd");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ${JSON.stringify(SESSION_ID)} + ".jsonl"), ${JSON.stringify(TRANSCRIPT)});
  process.stdout.write(process.env.FAKE_SUBTYPE === "success" ? ${JSON.stringify(streamOf("success"))} : ${JSON.stringify(streamOf("error_max_turns"))});
  process.exit(Number(process.env.FAKE_EXIT ?? 0));
});
`;

const ROOT = mkdtempSync(join(tmpdir(), "headless-pilot-e2e-"));
afterEach(() => forgetActivation());
after(() => rmSync(ROOT, { recursive: true, force: true }));

const sh = (cwd: string, ...arguments_: string[]) => execFileSync("git", arguments_, { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const play = (subtype: string, accept: "pass" | "fail", exit = 0) => { process.env.FAKE_SUBTYPE = subtype; process.env.FAKE_ACCEPT = accept; process.env.FAKE_EXIT = String(exit); };

const built: BuiltCache = {};

test("gh is only ever read: the stub saw reads, git never pushed, and the worker's own push fails", async () => {
  const rig = fixture("reads");
  play("success", "pass");
  const got: any = await runPilot(options(), rig.deps);
  assert.equal(got.record.success, true, "positive control: the run went through to its Acceptance");
  assert.equal(got.record.claudeVersion, CLAUDE_VERSION);
  assert.deepEqual(rig.snapshotAsks.map((ask) => [ask.repo, ask.number]), [[REPO, EVEN_ROW], [REPO, NAMED_ON]], "positive control: the rows WERE read through the code host, so 'only reads' is not vacuous");
  assert.equal(rig.ghCalls.length, 0, "no write reached the program");
  assert.ok(rig.gitCalls.length > 0 && rig.gitCalls.every((c) => !c.includes("push")), "the script itself never pushes");
  const [launch] = rig.launches();
  assert.deepEqual(launch.env, { count: "1", key: "remote.origin.pushurl", value: "headless-pilot-refuses-push" });
  assert.notEqual(launch.pushExit, 0, "the worker's `git push` failed");
  assert.equal(sh(rig.deps.checkout, "ls-remote", "--heads", "origin", "pilot-leak").trim(), "", "nothing reached origin");
});

test("the throwaway worktree is gone after a run that succeeds AND after one that fails", async () => {
  const rig = fixture("fails");
  play("error_max_turns", "fail", 1);
  const failed: any = await runPilot(options(), rig.deps);
  assert.equal(failed.record.success, false);
  assert.equal(rig.launches()[0].cwd.endsWith(`wt-${EVEN_ROW}`), true, "positive control: the run happened in the worktree");
  assertGone(rig);
  const missing = fixture("no-claude");
  const got: any = await runPilot(options(), { ...missing.deps, claudeBin: join(missing.root, "no-such-claude") });
  assert.equal(got.record.success, false);
  assert.ok(got.record.launchError);
  assertGone(missing);
});

/**
 * Nothing of the run is left: no folder, no worktree in git's list and no branch.
 * @param rig the fixture the run was made on
 */
function assertGone(rig: ReturnType<typeof fixture>) {
  assert.equal(existsSync(rig.worktree), false, "worktree removed");
  assert.doesNotMatch(sh(rig.deps.checkout, "worktree", "list"), /wt-4300/);
  assert.equal(sh(rig.deps.checkout, "branch", "--list", `pilot/headless-${EVEN_ROW}`).trim(), "", "and so is its branch");
}

/**
 * The repository with a run's own folders, rows and records.
 * @param name the run's folder under the file's root
 */
function fixture(name: string) {
  const { checkout, claudeBin } = repository();
  const root = join(ROOT, name);
  mkdirSync(root);
  const host = seededHost(validIssues());
  const gitCalls: string[][] = [];
  const git = (arguments_: string[]) => { gitCalls.push(arguments_); return execFileSync("git", arguments_, { env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); };
  const places = folders(root, checkout);
  const dependencies = { ...places, gh: host.ghStub, git, claudeBin };
  process.env.FAKE_DIR = root;
  process.env.CLAUDE_CONFIG_DIR = places.configDir;
  const launches = () => (existsSync(join(root, "calls.jsonl")) ? readFileSync(join(root, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  return { root, deps: dependencies, gitCalls, launches, worktree: join(places.scratch, `wt-${EVEN_ROW}`), ...host };
}

/** One origin, one clone and one fake `claude` for the file: a run leaves the clone as it found it, which the tests assert. */
function repository() {
  if (built.rig !== undefined) return built.rig;
  const origin = join(ROOT, "origin.git");
  const checkout = join(ROOT, "checkout");
  sh(ROOT, "init", "--bare", "-b", "main", origin);
  sh(ROOT, "clone", "-q", origin, checkout);
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(checkout, "config", k!, v!);
  writeFileSync(join(checkout, "README.md"), "x\n");
  sh(checkout, "add", "."); sh(checkout, "commit", "-q", "-m", "init"); sh(checkout, "push", "-q", "origin", "HEAD:main");
  const claudeBin = join(ROOT, "claude");
  writeFileSync(claudeBin, FAKE_CLAUDE);
  chmodSync(claudeBin, 0o755);
  built.rig = { checkout, claudeBin };
  return built.rig;
}
