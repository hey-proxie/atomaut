/** HEY-69: `interrupt:session liaison` sends Escape to a working liaison and to nothing else, over a recording herdr and a fixed roster. */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { homeSeatSession } from "../seat/seat-session.ts";
import type { LiaisonCommandOptions } from "./interrupt-session.types.ts";
import { interruptSession, main } from "./interrupt-session-program.ts";

const ESCAPE = ["--session", "org", "agent", "send-keys", "liaison", "esc"];

/** A liaison that is `status` is sent nothing, and the command says `outcome` and exits 0. */
function assertLeftAlone(status: string, outcome: string): void {
  const result = command(["liaison"], { status });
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

/** Runs the command with `argv` against a roster where the liaison is `status` (`absent` leaves it off), and a herdr that throws `fails`. */
function command(argv: string[], { status = "working", absent = false, fails }: LiaisonCommandOptions = {}) {
  const sent: string[][] = [];
  const out: string[] = [];
  const error: string[] = [];
  const agents = () => [{ label: "ceo", status: "working" }, { label: "worker-1", status: "working" }, ...(absent ? [] : [{ label: "liaison", status }])];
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
  const result = command(["liaison"], { status: "unknown" });
  assert.equal(result.code, 1);
  assert.deepEqual(result.sent, []);
  assert.match(result.err.join(""), /failed .*unknown/);
});

test("a liaison herdr does not list is refused with 2", () => {
  const result = command(["liaison"], { absent: true });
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
  const result = command(["liaison"], { fails: "spawn herdr ENOENT" });
  assert.equal(result.code, 1);
  assert.match(result.err.join(""), /ENOENT/);
});

test("a roster herdr will not give is `failed`, never `absent`", () => {
  assert.equal(interruptSession({ label: "liaison", agents: () => ({ unreadable: "herdr did not say which seats exist" }), run: () => "" }).outcome, "failed");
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

const LISTING = JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "liaison", agent_status: "working" }], panes: [] } });

/** The command over a herdr that lists a working liaison and records its argv; `session` is what resolves the herdr session, else the command's own. */
function commandOverHerdr(session?: string) {
  const calls: string[] = [];
  const said: string[] = [];
  const run = (arguments_: string[]) => (calls.push(arguments_.join(" ")), arguments_.includes("list") ? LISTING : "");
  const code = main(["liaison"], { run, session, out: (line) => { said.push(line); }, err: (line) => { said.push(line); } });
  return { code, calls, said: said.join("\n") };
}

/** A host file holding `host`, and the herdr session the command resolves from it, or from no host file for null. */
function sessionOn(host: unknown | null): string {
  if (host === null) return homeSeatSession({ env: {} });
  return homeSeatSession({ env: { ATOMAUT_HOST: hostFileOf(host) } });
}

function hostFileOf(host: unknown): string {
  const path = join(temporaryDirectory("interrupt-session-"), "host.json");
  writeFileSync(path, JSON.stringify(host));
  return path;
}

test("HEY-103: the command on a ticket-only host that sets no session uses the board's default, `tickets`", () => {
  assert.deepEqual(commandOverHerdr(sessionOn({ tickets: {} })).calls, ["--session tickets workspace list", "--session tickets agent send-keys liaison esc"]);
});

/** The herdr calls an interrupt of a working liaison makes in `session`. */
const callsIn = (session: string): string[] => [`--session ${session} workspace list`, `--session ${session} agent send-keys liaison esc`];

test("the command on a project host uses the board's session, and with no board, or no host file, uses `org`", () => {
  assert.deepEqual(commandOverHerdr(sessionOn({ primary: "app", tickets: { herdrSession: "board-x" } })).calls, callsIn("board-x"));
  assert.deepEqual(commandOverHerdr(sessionOn({ primary: "app" })).calls, callsIn("org"));
  assert.deepEqual(commandOverHerdr(sessionOn(null)).calls, callsIn("org"));
});
