// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the machine's busctl and /proc, over processes this test starts and ends itself
/** HEY-141, ON THE HOST: a command that allocates past its run's cap is killed alone, and herdr and the board stay up. Run with AGENT_ORG_HOST_TESTS=1 on a Linux host with a user systemd bus. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { capShell } from "./scope.ts";
import { liveScopeSeams } from "./live.ts";

const CAP_BYTES = 256 * 1024 * 1024;
const BOARD = ["agent-org-herdr", "agent-org-instance", "agent-org-ui"];
const DEADLINE_MS = 10_000;

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.AGENT_ORG_HOST_TESTS !== "1") return "it makes a real systemd scope: set AGENT_ORG_HOST_TESTS=1 to run it";
  return hasUserBus() ? false : "this machine has no user bus that busctl reaches";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const boardState = () => BOARD.map((unit) => execFileSync("systemctl", ["--user", "show", "-p", "ActiveState", "-p", "MainPID", unit], { encoding: "utf8" }));

/** 8 MB buffers, each written so the kernel holds it, up to 1 GB: four times the cap, and no harm to a host where the cap did not act. */
const ALLOCATOR = "const held = []; const more = setInterval(() => { held.push(Buffer.alloc(8 * 1024 * 1024, 1)); if (held.length === 128) clearInterval(more); }, 1)";

/** A child at once, then the allocator only on a line: a stdin that just closes, as when the test fails first, starts nothing. */
const SCRIPT = `sleep 30 & echo $!; read go || { kill $!; exit 1; }; "$0" -e "$1"; echo "allocator $?"; read end; kill $!`;

/** `systemd-run`'s arguments that start the shell in a scope that is no run's, as a new pane's shell is: run from inside a run, it would otherwise be born in that run's scope, and get none of its own. */
const OUTSIDE_A_RUN = ["--user", "--scope", "--quiet", "--slice=app.slice", "--"];

test("HEY-141: an allocator past the cap is killed alone, in a scope made around a shell that already had a child", { skip: whyNot(), timeout: 60_000 }, async (context) => {
  const before = boardState();
  const shell = spawn("systemd-run", [...OUTSIDE_A_RUN, "sh", "-c", SCRIPT, process.execPath, ALLOCATOR], { stdio: ["pipe", "pipe", "ignore"] });
  context.after(() => { shell.stdin.end(); });
  const lines: string[] = [];
  shell.stdout.on("data", (chunk) => lines.push(...String(chunk).split("\n").filter(Boolean)));
  const seams = { ...liveScopeSeams(), totalMemory: () => Math.ceil(CAP_BYTES / 0.6) };
  const line = async (from: number): Promise<string> => {
    for (const deadline = Date.now() + DEADLINE_MS; lines.length <= from; await seams.wait(20)) assert.ok(Date.now() < deadline, `no line ${from} within ${DEADLINE_MS} ms: ${lines.join(" | ")}`);
    return lines[from]!;
  };
  const child = Number(await line(0));

  assert.equal(await capShell(seams, { unit: "agent-org-run-hosttest", at: Date.now(), shellPid: shell.pid! }), null);
  const cgroupOf = (pid: number) => /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))![1]!;
  const scope = cgroupOf(shell.pid!);
  assert.match(scope, /\/agent-org-runs\.slice\/agent-org-run-hosttest-\d+\.scope$/);
  assert.equal(cgroupOf(child), scope, "the child born before the move was moved too");
  const limit = (file: string) => readFileSync(`/sys/fs/cgroup${scope}/${file}`, "utf8").trim();
  assert.equal(limit("memory.swap.max"), "0");
  assert.ok(Math.abs(Number(limit("memory.max")) - CAP_BYTES) < 1024 * 1024, limit("memory.max"));
  assert.equal(readFileSync(`/proc/${child}/oom_score_adj`, "utf8").trim(), "500");

  shell.stdin.write("go\n");
  assert.equal(await line(1), "allocator 137", "ended by SIGKILL");
  assert.match(limit("memory.events"), /^oom_kill [1-9]/m);
  assert.equal(cgroupOf(child), scope, "the run's other processes go on");
  assert.deepEqual(boardState(), before, "herdr, the instance and the ui are as they were");
  context.diagnostic(`scope ${scope}`);
  context.diagnostic(`memory.events: ${limit("memory.events").replace(/\n/g, ", ")}`);
  context.diagnostic(`board: ${before.map((state, i) => `${BOARD[i]} ${state.trim().replace(/\n/g, " ")}`).join("; ")}`);
});
