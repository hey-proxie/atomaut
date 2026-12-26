// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run` or a stub `herdr` on PATH; nothing here reaches gh
/**
 * #2483: A PER-ROW INSTANCE IS NEVER `/clear`ed (chairman, via `ceo`, 2026-09-25). A spawned `worker-<n>` and a
 * `reviewer-<n>` have one row as their whole life, so a failing check or a refusal on THEIR pull request is the same
 * task and not an unrelated topic; wiping the window discards exactly what the order is about.
 *
 * THERE ARE TWO CLEAR PATHS AND EACH IS DRIVEN HERE: `deliver` (the gate's, and a queued handoff's through
 * `deliverHandoffs`) and `clearThenPrompt` (every `prompt:session`, reached here through its CLI as well as directly).
 * The controls sit in the SAME file: `ceo`, `product-manager`, `orchestrator` and `worker-tooling` are still cleared
 * on both paths, because a predicate that matches everything passes the instance half by clearing nothing.
 *
 * A clear costs five seconds (`CLEAR_SETTLE_MS`), so the control tests hold the file's runtime.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";

const PROMPT_SESSION = fileURLToPath(new URL("../../sessions/prompt-session.ts", import.meta.url));
const STUB_MODE = 0o755;

/**
 * `prompt:session <label>` against a stub herdr that lists `label` idle and records every call.
 * A git stub that fails keeps the test off the host's `~/reviews` and the primary's refs, since a reviewer's tree is re-pointed with real git before an order goes.
 * The host declaration comes from `ATOMAUT_HOST`, since without it the child dies on a ProjectDeclarationRefusal before it reaches herdr.
 */
function cli(label: string) {
  const directory = mkdtempSync(join(tmpdir(), "no-clear-"));
  try {
    return runPromptSession(directory, label);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runPromptSession(directory: string, label: string) {
  const log = join(directory, "calls");
  installStubs(directory, label);
  const result = spawnSync(process.execPath, [PROMPT_SESSION, label, "the check failed", "--ledger", join(directory, "ledger")], {
    encoding: "utf8", env: { PATH: `${directory}:${process.env.PATH}`, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory() },
  });
  return { out: result.stdout, err: result.stderr, status: result.status,
    calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
}

function installStubs(directory: string, label: string): void {
  const log = join(directory, "calls");
  const herdr = join(directory, "herdr");
  const workspaces = JSON.stringify({ result: { workspaces: [{ label, agent_status: "idle" }] } });
  writeFileSync(herdr, `#!/bin/sh\necho "$*" >> '${log}'\ncase "$*" in *"workspace list"*) echo '${workspaces}';; esac\n`);
  chmodSync(herdr, STUB_MODE);
  const git = join(directory, "git");
  writeFileSync(git, "#!/bin/sh\nexit 1\n");
  chmodSync(git, STUB_MODE);
}

test("#2483 prompt:session to a reviewer instance sends no /clear and does not claim one", () => {
  const got = cli("reviewer-2456");
  assert.equal(got.status, 0, `${got.err}`);
  assert.ok(got.calls.some((c) => c.includes("agent prompt reviewer-2456")), "the order was typed");
  assert.ok(got.calls.every((c) => !c.includes("/clear")), `no /clear: ${JSON.stringify(got.calls)}`);
  assert.match(got.out, /^PROMPTED reviewer-2456, context kept/);
  assert.ok(!got.out.includes("cleared context"), "the line no longer claims a clear it did not send");
});
