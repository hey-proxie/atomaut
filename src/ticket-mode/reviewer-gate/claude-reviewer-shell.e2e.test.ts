// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs bash and bwrap on temporary folders; nothing reaches the network
/** HEY-397: the sandbox each shell command of a Claude reviewer runs in (ADR 0031). Skipped where `bwrap` cannot make a sandbox, as on a runner whose kernel refuses user namespaces. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CLAUDE_REVIEWER_SHELL } from "./claude-reviewer.ts";

const hasSandbox = spawnSync("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "true"]).status === 0;
const skip = hasSandbox ? false : "bwrap cannot make a sandbox here";

/** A home with a login and transcripts, a checkout and a tickets folder. It is made beside this file, since the sandbox writes the whole of `/tmp`. */
function laid() {
  const base = temporaryDirectory("claude-shell-", process.cwd());
  const home = join(base, "home");
  const checkout = join(base, "checkout");
  const hidden = join(base, "tickets");
  for (const directory of [join(home, ".claude", "projects"), join(home, ".codex"), checkout, hidden]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(home, ".claude", ".credentials.json"), "claude-login");
  writeFileSync(join(home, ".codex", "auth.json"), "codex-login");
  writeFileSync(join(home, ".claude", "projects", "transcript"), "notes");
  writeFileSync(join(hidden, "brief.md"), "brief");
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".ssh", "id"), "ssh-login");
  writeFileSync(join(home, ".claude.json.backup"), "config-login");
  writeFileSync(join(checkout, ".git"), "gitdir: elsewhere");
  const run = (command: string, environment: Record<string, string> = {}) => spawnSync(CLAUDE_REVIEWER_SHELL, [command], { cwd: checkout, encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: home, ATOMAUT_REVIEW_CHECKOUT: checkout, ATOMAUT_REVIEW_HIDDEN: hidden, ANTHROPIC_API_KEY: "key", ...environment } });
  return { base, home, checkout, hidden, run };
}

test("the checkout is written and nothing else on the disk", { skip }, () => {
  const { base, checkout, run } = laid();
  assert.equal(run("echo ok > inside").status, 0);
  assert.ok(existsSync(join(checkout, "inside")));
  assert.notEqual(run(`echo no > ${join(base, "outside")}`).status, 0);
  assert.ok(!existsSync(join(base, "outside")));
});

test("the logins, the transcripts and the tickets folder cannot be read, and no API key is passed on", { skip }, () => {
  const { home, hidden, run } = laid();
  const read = run(`cat ${home}/.claude/.credentials.json ${home}/.codex/auth.json ${home}/.claude.json.backup ${home}/.ssh/id; ls ${home}/.claude/projects ${hidden}; echo "key=$ANTHROPIC_API_KEY"`);
  assert.doesNotMatch(read.stdout, /login|transcript|brief/);
  assert.match(read.stdout, /key=$/m);
});

test("the checkout's .git cannot be changed or replaced", { skip }, () => {
  const { checkout, run } = laid();
  run("echo no > .git; rm -f .git; mv .git away");
  assert.equal(readFileSync(join(checkout, ".git"), "utf8"), "gitdir: elsewhere");
});

test("with no checkout named it runs nothing", { skip: false }, () => {
  const { run } = laid();
  const ran = run("echo ran", { ATOMAUT_REVIEW_CHECKOUT: "" });
  assert.deepEqual([ran.status, ran.stdout], [126, ""]);
});

test("a command that reads input nobody gives ends at once (HEY-430)", { skip }, async () => {
  const { checkout, home } = laid();
  const child = spawn(CLAUDE_REVIEWER_SHELL, ["cat > /dev/null; echo after"], { cwd: checkout, env: { PATH: process.env.PATH ?? "", HOME: home, ATOMAUT_REVIEW_CHECKOUT: checkout } });
  let stdout = "";
  child.stdout.on("data", (chunk) => { stdout += String(chunk); });
  const limit = setTimeout(() => child.kill("SIGKILL"), 30_000);
  const code = await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(limit);
  assert.deepEqual([code, stdout], [0, "after\n"]);
});
