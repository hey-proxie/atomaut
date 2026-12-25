/** What the monitoring tunnel's key may do on the shipping host: `release-tunnel.sh`, run by a real `sh` over a stand-in for the tunnel's sshd. `tunnel.host.test.ts` asks a real sshd. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { installReleaseScript, RELEASE_SCRIPT } from "./tunnel.ts";

const skip = existsSync("/proc/self/stat") ? false : "the script reads /proc";

/** The start time of the process `pid`, which the script records for a session so that a later process with its number is never ended. */
const startedAt = (pid: number): string => readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /, "").split(" ")[19] ?? "";

/** A shipping host in a folder of its own: the installed script, and one recorded session, a process named like sshd that waits. */
function shipper(): { dir: string; session: ChildProcess; login: (command?: string) => { status: number | null; stdout: string; stderr: string } } {
  const dir = temporaryDirectory("release-tunnel-");
  installReleaseScript(dir);
  writeFileSync(join(dir, "sshd-stand-in"), "#!/bin/sh\nread -r line\n", { mode: 0o755 });
  const session = spawn("./sshd-stand-in", { cwd: dir, stdio: ["pipe", "ignore", "ignore"] });
  mkdirSync(join(dir, "tunnel-sessions"));
  writeFileSync(join(dir, "tunnel-sessions", String(session.pid)), `${startedAt(session.pid ?? 0)}\n`);
  const login = (command?: string) => spawnSync("sh", [join(dir, RELEASE_SCRIPT)], { encoding: "utf8", env: { ...process.env, SSH_ORIGINAL_COMMAND: command } });
  return { dir, session, login };
}

test("a login that asks for anything but the release is refused, says which key it used and leaves the tunnel's session alone", { skip }, () => {
  const { dir, session, login } = shipper();
  const refused = (command?: string) => {
    const { status, stdout, stderr } = login(command);
    assert.deepEqual([command, status, stdout], [command, 1, ""]);
    assert.match(stderr, /this key opens the monitoring tunnel and runs no command: use another key/);
    assert.deepEqual(readdirSync(join(dir, "tunnel-sessions")), [String(session.pid)], `the record stays after ${command}`);
    assert.equal(readFileSync(`/proc/${session.pid}/comm`, "utf8"), "sshd-stand-in\n", `the session runs on after ${command}`);
  };
  try {
    ["hostname; free -g", "true", "release now", "hold; true", "", undefined].forEach((command) => refused(command));
  } finally {
    session.kill("SIGKILL");
  }
});

test("the tunnel's own `release` ends the recorded session and answers that a session can be held", { skip }, async () => {
  const { dir, session, login } = shipper();
  const ended = once(session, "exit");
  const { status, stdout } = login("release");
  assert.deepEqual([status, stdout], [0, "atomaut-monitoring:hold\n"]);
  assert.deepEqual(await ended, [null, "SIGKILL"]);
  assert.deepEqual(readdirSync(join(dir, "tunnel-sessions")), []);
});
