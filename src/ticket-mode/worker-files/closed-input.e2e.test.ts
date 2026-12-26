// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs shells in temporary directories; nothing reaches `gh`, `herdr` or the network
/** HEY-430: the script a worker's settings add to `CLAUDE_ENV_FILE`, run as Claude Code runs it, before a command in the command's shell, whose standard input the test holds open. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { workerSettings } from "./worker-files.ts";
import type { HeldRun, HeldRunOptions, ClosingSettings } from "./closed-input.e2e.types.ts";

/** Long enough that a loaded runner does not end a command that would have ended. */
const ENDS_WITHIN_MS = 30_000;
const HANGS_AFTER_MS = 1000;

const SETTINGS = workerSettings({ model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "node", bin: "bin" } }) as ClosingSettings;
const SCRIPT = SETTINGS.hooks.SessionStart[0]!.hooks[0]!.args.at(-1)!;

/**
 * `command` run by `shell` through `eval`, after `environmentFile` when one is given, with a standard input that is never closed. A command still running at the limit is killed with its whole
 * group, since a `cat` the shell started holds the output open after the shell is gone.
 * @param shell the shell that runs it
 * @param command what it is asked to run
 * @param options how it is run
 * @param options.cwd the folder it runs in
 * @param options.environmentFile the script run first, in the same shell
 * @param options.limitMs how long it may take
 */
function runHeld(shell: string, command: string, { cwd, environmentFile = "/dev/null", limitMs = ENDS_WITHIN_MS }: HeldRunOptions): Promise<HeldRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ["-c", '. "$1"; eval "$2"', shell, environmentFile, command], { cwd, detached: true, env: sandboxGitEnvironment() });
    const output = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => { output.stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { output.stderr += String(chunk); });
    let hasEnded = true;
    const limit = setTimeout(() => { hasEnded = false; process.kill(-child.pid!, "SIGKILL"); }, limitMs);
    child.on("error", reject);
    child.on("close", (code) => { clearTimeout(limit); resolve({ hasEnded, code, ...output }); });
  });
}

test("`cat > file; echo after` ends at once and prints `after`, beside a heredoc", async () => {
  const cwd = temporaryDirectory("closed-input-");
  const command = "cat > nothing 2>/dev/null; echo after\ncat > written <<'X'\nbody\nX";
  const before = await runHeld("bash", command, { cwd, limitMs: HANGS_AFTER_MS });
  assert.deepEqual([before.hasEnded, before.stdout], [false, ""], "POSITIVE CONTROL: with no script the command does not end");
  assert.deepEqual(await runHeld("bash", command, { cwd, environmentFile: SCRIPT }), { hasEnded: true, code: 0, stdout: "after\n", stderr: "" });
  assert.equal(readFileSync(join(cwd, "written"), "utf8"), "body\n");
});

const SHAPES: Record<string, string> = {
  "a heredoc": "cat <<'X'\nin the heredoc\nX\nexit 3",
  "a pipe": String.raw`printf 'b\na\n' | sort`,
  "a `<`": "sort < lines",
  "a multi-line script": "# a comment first\nfor n in 1 2; do\n  echo \"$n\"\ndone\nwhile read -r line; do echo \"got $line\"; done < lines\n(exit 4)",
  "an error that names its line": "echo one\nno-such-command-here",
};

for (const shell of ["bash", "zsh"]) {
  const skip = spawnSync(shell, ["-c", "true"], { env: sandboxGitEnvironment() }).status === 0 ? false : `${shell} is not installed here`;
  for (const [name, command] of Object.entries(SHAPES)) {
    test(`${name} gives in ${shell} what it gave before`, { skip }, async () => {
      const cwd = temporaryDirectory("closed-input-");
      writeFileSync(join(cwd, "lines"), "two\none\n");
      const before = await runHeld(shell, command, { cwd });
      assert.equal(before.hasEnded, true);
      assert.deepEqual(await runHeld(shell, command, { cwd, environmentFile: SCRIPT }), before);
    });
  }
}

test("the SessionStart hook given no `CLAUDE_ENV_FILE` ends well and writes nothing, so the session starts as before", () => {
  const cwd = temporaryDirectory("closed-input-");
  const { command, args } = SETTINGS.hooks.SessionStart[0]!.hooks[0]!;
  const ran = spawnSync(command, args, { cwd, env: withoutKeys(sandboxGitEnvironment(), "CLAUDE_ENV_FILE"), encoding: "utf8" });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr, readdirSync(cwd)], [0, "", "", []]);
});
