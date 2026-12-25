// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is injected or a fake `herdr` on PATH; no case asks which GitHub account the host declares
/** HEY-69: `interrupt:session liaison` sends Escape to a working liaison and to nothing else, over a recording herdr and a fixed roster. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "interrupt-session-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Runs `interrupt:session liaison` as its own process, over a `herdr` on its PATH that records its argv, with `host` (a host file's JSON, or null for none) as `$ATOMAUT_HOST`. */
function commandOnHost(host: unknown | null): { code: number | null; calls: string[]; stderr: string; } {
  const dir = mkdtempSync(join(scratch, "run-"));
  const log = join(dir, "calls");
  writeFileSync(join(dir, "herdr"), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in *list*) echo '{"result":{"workspaces":[{"workspace_id":"w1","label":"liaison","agent_status":"working"}],"panes":[]}}';; esac\n`);
  chmodSync(join(dir, "herdr"), 0o755);
  const hostFile = join(dir, "host.json");
  if (host !== null) writeFileSync(hostFile, JSON.stringify(host));
  const env: Record<string, string> = { PATH: `${dir}:${process.env.PATH ?? ""}`, HOME: dir, ...(host === null ? {} : { ATOMAUT_HOST: hostFile }) };
  const ran = spawnSync(process.execPath, [new URL("./interrupt-session.ts", import.meta.url).pathname, "liaison"], { env, encoding: "utf8" });
  const calls = linesOf(log);
  return { code: ran.status, calls, stderr: ran.stderr };
}

/** The lines `file` holds, none when herdr was never called and so wrote nothing. */
function linesOf(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

test("HEY-103: the command on a ticket-only host whose file sets tickets.herdrSession sends Escape in that session", () => {
  const ran = commandOnHost({ tickets: { herdrSession: "board-x" } });
  assert.equal(ran.code, 0, ran.stderr);
  assert.deepEqual(ran.calls, ["--session board-x workspace list", "--session board-x agent send-keys liaison esc"]);
});

test("HEY-103: the command on a ticket-only host that sets no session uses the board's default, `tickets`", () => {
  assert.deepEqual(commandOnHost({ tickets: {} }).calls, ["--session tickets workspace list", "--session tickets agent send-keys liaison esc"]);
});

test("HEY-103: the command on a project host, or with no host file, uses `org` as before", () => {
  for (const host of [{ primary: "app", tickets: { herdrSession: "board-x" } }, null]) {
    assert.deepEqual(commandOnHost(host).calls, ["--session org workspace list", "--session org agent send-keys liaison esc"], JSON.stringify(host));
  }
});

test("HEY-103: a host whose file names a session that is no herdr session name fails with 1 and calls herdr never", () => {
  const ran = commandOnHost({ tickets: { herdrSession: "has space" } });
  assert.equal(ran.code, 1);
  assert.deepEqual(ran.calls, []);
  assert.match(ran.stderr, /tickets\.herdrSession must be a herdr session name/);
});
