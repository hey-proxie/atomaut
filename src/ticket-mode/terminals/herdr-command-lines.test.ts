/**
 * What herdr's implementation sends (HEY-697): the exact arguments, seam and time limit of each operation.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import type { Recording, Sent } from "./herdr-command-lines.types.ts";
import { herdrTerminals } from "./herdr-terminals.ts";
import type { HerdrHost } from "./herdr-terminals.types.ts";
import { terminalsFixture } from "./terminals-fixture.ts";
import { terminalsOf } from "./terminals-of.ts";

const CREATED = JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } });

const call = (arguments_: string, ...options: unknown[]): Sent => ["herdrCall", `--session tickets ${arguments_}`, 30_000, ...options];

test("HEY-697: each operation on a pane sends one command line over herdrCall, with 30 s", async () => {
  const { sent, terminals } = recording();
  await terminals.read("w1:p1", { part: "screen" });
  await terminals.read("w1:p1", { part: "screenTail", lines: 6 });
  await terminals.read("w1:p1", { part: "history", lines: 40 });
  await terminals.prompt("w1:p1", "go on");
  await terminals.prompt("w1:p1", "again", { resent: true });
  await terminals.press("w1:p1", ["down", "enter"]);
  await terminals.close("w1");
  await terminals.panes();
  assert.deepEqual(sent, [
    call("agent read w1:p1 --source visible"),
    call("pane read w1:p1 --source visible --lines 6"),
    call("agent read w1:p1 --source recent --lines 40"),
    call("agent prompt w1:p1 go on"),
    call("agent prompt w1:p1 again", { resent: true }),
    call("agent send-keys w1:p1 down enter"),
    call("workspace close w1"),
    call("pane list"),
  ]);
});

test("HEY-697: the two pids ask herdr for the pane's process info", async () => {
  const { sent, terminals } = recording();
  await terminals.shellPid("w1:p1", () => "");
  await terminals.claudePid("w1:p1", () => "");
  assert.deepEqual(sent, [call("pane process-info --pane w1:p1"), call("pane process-info --pane w1:p1")]);
});

test("HEY-697: a listing goes over herdrCall, the watch's listing and the session ids over herdrAsync, and the occupants over herdrCall", async () => {
  const { sent, terminals } = recording({ answers: () => JSON.stringify({ result: { workspaces: [], agents: [] } }) });
  await terminals.list();
  await terminals.list({ watch: true });
  await terminals.sessions();
  await terminals.occupants();
  assert.deepEqual(sent, [
    call("workspace list"),
    ["herdrAsync", "--session tickets workspace list", 30_000],
    ["herdrAsync", "--session tickets agent list", 30_000],
    call("workspace list"),
    call("agent list"),
  ]);
});

test("HEY-697: a listing hands the line about a pane that is gone to the caller's say", async () => {
  const said: string[] = [];
  const workspaces = [{ label: "t-nbf-1", agent_status: "unknown", workspace_id: "w1" }];
  const { terminals } = recording({ answers: (verb) => {
    if (verb === "pane read") throw Object.assign(new Error("herdr exited 1"), { stderr: "pane_not_found" });
    return JSON.stringify({ result: { workspaces } });
  } });
  await terminals.list({ say: (line) => { said.push(line); } });
  assert.equal(said.length, 1);
  assert.match(said[0], /t-nbf-1/);
});

test("HEY-697: an agent with no session id is not in the sessions, and a workspace with no status is unknown", async () => {
  const workspaces = [{ label: "t-nbf-1", workspace_id: "w1" }, { label: "t-nbf-3", workspace_id: "w3", agent_status: "idle" }];
  const agents = [{ workspace_id: "w2" }, { workspace_id: "w4", agent_session: { value: "session-4" } }];
  const { terminals } = recording({ answers: () => JSON.stringify({ result: { workspaces, agents } }) });
  assert.deepEqual([...(await terminals.sessions())], [["w4", "session-4"]]);
  const occupants = present(await terminals.occupants(), "the occupants");
  assert.deepEqual(occupants.map(({ workspace, status }) => [workspace, status]), [["w1", "unknown"], ["w3", "idle"], ["w2", "unknown"], ["w4", "unknown"]]);
});

test("HEY-697: occupants are null when herdr's agents are no list", async () => {
  const { terminals } = recording({ answers: () => JSON.stringify({ result: { workspaces: [] } }) });
  assert.equal(await terminals.occupants(), null);
});

test("HEY-697: ready asks over herdrProbe, starts the server when it does not answer, and asks again", async () => {
  const started: string[] = [];
  let isUp = false;
  const { sent, terminals } = recording({ answers: () => (isUp ? JSON.stringify({ result: { workspaces: [] } }) : "{}"), deps: { startServer: (session) => { started.push(session); isUp = true; } } });
  await terminals.ready();
  await terminals.ready();
  const probe: Sent = ["herdrProbe", "--session tickets workspace list", 30_000];
  assert.deepEqual(started, ["tickets"]);
  assert.deepEqual(sent, [probe, probe, probe]);
});

test("HEY-697: ready starts herdr's unit when the machine has a registered service, and says when the server never answers", async () => {
  const started: string[] = [];
  const service = { registered: () => true, start: () => { started.push("unit"); } };
  const { terminals, sent } = recording({ deps: { herdrService: service, startServer: () => { started.push("spawned"); } } });
  await assert.rejects(terminals.ready(), /herdr's tickets session did not start; start it with: herdr --session tickets server/);
  assert.deepEqual(started, ["unit"]);
  assert.equal(sent.length, 21);
});

const ORDER = { name: "t-nbf-1", folder: "/work/nbf-1", env: { KEY: "NBF-1" }, agentArguments: ["--model", "sonnet"], what: "NBF-1", beforeAgent: async () => {} };

test("HEY-697: a start creates the workspace over herdrCall and starts Claude over herdrAsync with 90 s", async () => {
  const { sent, terminals } = recording({ answers: (verb) => (verb === "workspace create" ? CREATED : "{}") });
  await terminals.start(ORDER);
  const [create, start, ...rest] = sent;
  assert.deepEqual(rest, []);
  assert.equal(create[0], "herdrCall");
  assert.match(create[1], /^--session tickets workspace create --label t-nbf-1 --no-focus --cwd \/work\/nbf-1 .*--env KEY=NBF-1/);
  assert.equal(create[2], 30_000);
  assert.deepEqual(start, ["herdrAsync", "--session tickets agent start t-nbf-1 --kind claude --pane w1:p1 -- --model sonnet", 90_000]);
});

/** A herdr that refuses the first `times` starts with `code`. */
function busy(times: number, code = "agent_pane_busy") {
  let refusals = times;
  const waits: number[] = [];
  const made = recording({ wait: async (ms) => { waits.push(ms); }, answers: (verb) => {
    if (verb === "agent start" && refusals-- > 0) throw Object.assign(new Error("herdr exited 1"), { stderr: JSON.stringify({ error: { code } }) });
    return verb === "workspace create" ? CREATED : JSON.stringify({ result: { workspaces: [] } });
  } });
  const starts = () => made.sent.filter(([, arguments_]) => arguments_.includes("agent start")).length;
  return { ...made, waits, starts };
}

/** A host whose three seams record what they are sent, each answering with what `answers` gives for the call's verb; `over` replaces parts of it. */
function recording({ answers = () => "{}", ...over }: Recording = {}) {
  const sent: Sent[] = [];
  const seam = (name: Sent[0]): HerdrAsync => async (arguments_, timeoutMs, ...options) => {
    sent.push([name, arguments_.join(" "), timeoutMs, ...options]);
    return answers(arguments_.slice(2, 4).join(" "));
  };
  const host: HerdrHost = { herdrCall: seam("herdrCall"), herdrAsync: seam("herdrAsync"), herdrProbe: seam("herdrProbe"), settings: { herdrSession: "tickets" }, wait: async () => {}, ...over };
  return { sent, host, terminals: herdrTerminals(host) };
}

test("HEY-697: a start refused because the shell is not ready is tried again every 500 ms, 30 times in all", async () => {
  const soon = busy(2);
  await soon.terminals.start(ORDER);
  assert.deepEqual([soon.starts(), soon.waits], [3, [500, 500]]);
  const never = busy(99);
  await assert.rejects(never.terminals.start(ORDER), /could not start Claude for NBF-1/);
  assert.equal(never.starts(), 30);
});

test("HEY-697: a start refused for any other reason is not tried again, and the listing is asked and the workspace closed", async () => {
  const other = busy(99, "invalid_agent_name");
  await assert.rejects(other.terminals.start(ORDER), /the workspace it opened \(w1\) was closed/);
  assert.equal(other.starts(), 1);
  assert.deepEqual(other.sent.slice(2), [call("workspace list"), call("workspace close w1")]);
});

test("HEY-697: a workspace herdr will not open is refused with herdr's failure as the cause", async () => {
  const refusal = new Error("herdr exited 1");
  const { terminals } = recording({ answers: () => { throw refusal; } });
  await assert.rejects(terminals.start(ORDER), (error: Error) => error.message.startsWith('herdr could not open a pane for "t-nbf-1"') && error.cause === refusal);
});

test("HEY-697: a host with only herdrCall is asked at it for the watch, the probe and the start", async () => {
  const sent: string[] = [];
  const terminals = herdrTerminals({ settings: { herdrSession: "tickets" }, herdrCall: async (arguments_) => { sent.push(arguments_.slice(2, 4).join(" ")); return arguments_.includes("create") ? CREATED : JSON.stringify({ result: { workspaces: [] } }); } });
  await terminals.list({ watch: true });
  await terminals.ready();
  await terminals.start(ORDER);
  assert.deepEqual(sent, ["workspace list", "workspace list", "workspace create", "agent start"]);
});

test("HEY-697: terminalsOf gives the host's own terminals, and otherwise herdr's over the host's calls as they are now", async () => {
  const { host, sent } = recording();
  const own = terminalsFixture().terminals;
  assert.equal(terminalsOf({ ...host, terminals: own }), own);
  await terminalsOf(host).close("w1");
  assert.deepEqual(sent, [call("workspace close w1")]);
});
