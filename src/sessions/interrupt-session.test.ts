// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every herdr call here is injected or a fake `herdr` on PATH; no case asks which GitHub account the host declares
/** HEY-69: `interrupt:session liaison` sends Escape to a working liaison and to nothing else, over a recording herdr and a fixed roster. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { interruptSession, main } from "./interrupt-session.ts";
import type { CommandOptions } from "./interrupt-session.types.ts";

const ESCAPE = ["--session", "org", "agent", "send-keys", "liaison", "esc"];

/** A liaison that is `status` is sent nothing, and the command says `outcome` and exits 0. */
function assertLeftAlone(status: string, outcome: string): void {
  const result = command(["liaison"], status);
  assert.equal(result.code, 0, status);
  assert.deepEqual(result.sent, [], status);
  assert.deepEqual(result.out, [`interrupt:session liaison: ${outcome}`]);
}

/** The command given `argv` exits 2, sends nothing and says `why`. */
function assertRefused(argv: string[], why: RegExp): void {
  const result = command(argv);
  assert.equal(result.code, 2, argv.join(" "));
  assert.deepEqual(result.sent, [], argv.join(" "));
  assert.match(result.err.join(""), why);
}

/** Runs the command with `argv` against a roster where the liaison is `status` (`null` leaves it off), and a herdr that throws `fails`. */
function command(argv: string[], status: string | null = "working", { fails }: CommandOptions = {}) {
  const sent: string[][] = [];
  const out: string[] = [];
  const error: string[] = [];
  const agents = () => [{ label: "ceo", status: "working" }, { label: "worker-1", status: "working" }, ...(status === null ? [] : [{ label: "liaison", status }])];
  const code = main(argv, {
    agents,
    run: (arguments_) => { if (fails !== undefined) throw new Error(fails); sent.push(arguments_); return ""; },
    out: (line) => { out.push(line); },
    err: (line) => { error.push(line); },
  });
  return { code, sent, out, err: error };
}

test("a working liaison is sent exactly Escape, and the command exits 0", () => {
  const result = command(["liaison"]);
  assert.equal(result.code, 0);
  assert.deepEqual(result.sent, [ESCAPE]);
  assert.deepEqual(result.out, ["interrupt:session liaison: interrupted"]);
});

test("an idle, done or blocked liaison is sent nothing and the command exits 0", () => {
  for (const [status, outcome] of [["idle", "not-working"], ["done", "not-working"], ["blocked", "blocked"]]) assertLeftAlone(status, outcome);
});

test("a liaison herdr cannot classify is a failure, not nothing to interrupt", () => {
  const result = command(["liaison"], "unknown");
  assert.equal(result.code, 1);
  assert.deepEqual(result.sent, []);
  assert.match(result.err.join(""), /failed .*unknown/);
});

test("a liaison herdr does not list is refused with 2", () => {
  const result = command(["liaison"], null);
  assert.equal(result.code, 2);
  assert.deepEqual(result.sent, []);
  assert.match(result.err.join(""), /absent/);
});

test("any other name is refused with 2 and sends nothing, even for a working seat", () => {
  for (const label of ["ceo", "worker-1", "--help"]) assertRefused([label], /refused/);
});

test("no name, or a second argument, is the usage with 2", () => {
  for (const argv of [[], ["liaison", "ceo"]]) assertRefused(argv, /usage: pnpm run interrupt:session liaison/);
});

test("a herdr that throws is a failure with 1, and the error is said", () => {
  const result = command(["liaison"], "working", { fails: "spawn herdr ENOENT" });
  assert.equal(result.code, 1);
  assert.match(result.err.join(""), /ENOENT/);
});

test("a roster herdr will not give is `failed`, never `absent`", () => {
  assert.equal(interruptSession({ label: "liaison", agents: () => null, run: () => "" }).outcome, "failed");
});

/** A herdr that answers `workspace list` with a working liaison and records every call; `calls()` is what it was asked. */
function recordingHerdr() {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return arguments_.includes("list") ? JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "working" }], panes: [] } }) : "";
  };
  return { run, calls };
}

test("HEY-103: a ticket host's liaison is listed and sent Escape in the host's herdr session", () => {
  const herdr = recordingHerdr();
  const result = interruptSession({ label: "liaison", session: "board-x", run: herdr.run });
  assert.equal(result.outcome, "interrupted");
  assert.deepEqual(herdr.calls, [["--session", "board-x", "workspace", "list"], ["--session", "board-x", "agent", "send-keys", "liaison", "esc"]]);
});

test("HEY-103: with no session given, the host this test run lays (a project host) is `org`, for the roster and for Escape", () => {
  const herdr = recordingHerdr();
  assert.equal(interruptSession({ label: "liaison", run: herdr.run }).outcome, "interrupted");
  assert.deepEqual(herdr.calls, [["--session", "org", "workspace", "list"], ESCAPE]);
});

const scratch = mkdtempSync(join(tmpdir(), "interrupt-session-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Runs `interrupt:session liaison` as its own process, over a `herdr` on its PATH that records its argv, with `host` (a host file's JSON, or null for none) as `$ATOMAUT_HOST`. */
function commandOnHost(host: unknown | null): { code: number | null; calls: string[]; stderr: string; } {
  const directory = mkdtempSync(join(scratch, "run-"));
  const log = join(directory, "calls");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in *list*) echo '{"result":{"workspaces":[{"workspace_id":"w1","label":"liaison","agent_status":"working"}],"panes":[]}}';; esac\n`);
  chmodSync(join(directory, "herdr"), 0o755);
  const hostFile = join(directory, "host.json");
  if (host !== null) writeFileSync(hostFile, JSON.stringify(host));
  const environment: Record<string, string> = { PATH: `${directory}:${process.env.PATH ?? ""}`, HOME: directory, ...(host === null ? {} : { ATOMAUT_HOST: hostFile }) };
  const ran = spawnSync(process.execPath, [new URL("./interrupt-session.ts", import.meta.url).pathname, "liaison"], { env: environment, encoding: "utf8" });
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
