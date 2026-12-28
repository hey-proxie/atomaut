/** HEY-511: a container of the metrics store that restarted or was killed for memory is listed, with how often and why; a test's own kill is not */
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PROJECT } from "../../monitoring/install-program.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { LISTED_MS } from "./look.ts";
import { journalAnswer, PROJECT_LABEL } from "./read.ts";
import type { FixtureContainer, KernelLine } from "./store-restarts.types.ts";
import { storeRecordPath, syncStoreRestarts } from "./sweep.ts";

const ID = "b0b1fa34babda202c0794cd9aa28b1759cf0c0901e5ce65f06ca924c48a63f3c";
const OTHER = "9bbd2ff0715b".padEnd(64, "0");
const NAME = "atomaut-monitoring-victoriametrics-1";
const MB = 1024 ** 2;
const START = Date.parse("2026-12-27T23:00:00Z");
const MINUTE = 60_000;

/** The kernel's line for a kill of the container `id` under `constraint`, as ai-server printed it: its own limit's by default. */
const containerKill = (id = ID, constraint = "CONSTRAINT_MEMCG") => `oom-kill:constraint=${constraint},nodemask=(null),cpuset=docker-${id}.scope,mems_allowed=0,oom_memcg=/system.slice/docker-${id}.scope,task_memcg=/system.slice/docker-${id}.scope,task=victoria-metric,pid=3179000,uid=0`;

/** A kill inside a limit a test set on its own scope, as ai-server printed it. */
const SCOPE = "/user.slice/user-1000.slice/user@1000.service/agent.slice/agent-org.slice/agent-org-runs.slice/atomaut-break-check-2224356-2.scope";
const TEST_KILL = `oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=user.slice,mems_allowed=0,oom_memcg=${SCOPE},task_memcg=${SCOPE},task=MainThread,pid=2224594,uid=1000`;

const container = (over: Partial<FixtureContainer> = {}): FixtureContainer => ({ id: ID, name: NAME, restarts: 0, oomKilled: false, limit: 128 * MB, ...over });

/** A board and its host with `containers`: the test moves the clock, the containers and the kernel's lines. */
function host(containers: FixtureContainer[] = [container()]) {
  const stateDirectory = temporaryDirectory("store-restarts-");
  const composeFile = join(stateDirectory, "compose.yaml");
  writeFileSync(composeFile, "services: {}\n");
  const state = { now: START, containers, lines: [] as KernelLine[], dockerError: "", journalError: "" };
  const calls: string[][] = [];
  const said: string[] = [];
  const seams = {
    composeFile,
    say: (line: string) => void said.push(line),
    docker: async (commandArguments: readonly string[]) => {
      calls.push(["docker", ...commandArguments]);
      if (state.dockerError !== "") throw new Error(state.dockerError);
      if (commandArguments[0] === "ps") return state.containers.map(({ id }) => `${id}\n`).join("");
      return state.containers.map(({ id, name, restarts, oomKilled, limit }) => `${id} /${name} ${restarts} ${oomKilled} ${limit}\n`).join("");
    },
    journal: async (commandArguments: readonly string[]) => {
      calls.push(["journalctl", ...commandArguments]);
      if (state.journalError !== "") throw new Error(state.journalError);
      return state.lines.map(({ at, message }) => `${JSON.stringify({ __REALTIME_TIMESTAMP: String(at * 1000), MESSAGE: message })}\n`).join("");
    },
  };
  const context = { settings: { stateDir: stateDirectory } as never, now: () => state.now };
  const look = async (minutes = 1) => {
    state.now += minutes * MINUTE;
    await syncStoreRestarts(context, seams);
    return loadSignals(stateDirectory);
  };
  const reasons = async (minutes = 1) => {
    const signals = await look(minutes);
    return signals.map(({ reason }) => reason);
  };
  const reason = async (): Promise<string> => {
    const [first = ""] = await reasons();
    return first;
  };
  const kill = (message = containerKill(), ago = 30_000) => void state.lines.push({ at: state.now + MINUTE - ago, message });
  return { state, calls, said, stateDirectory, composeFile, look, reasons, reason, kill };
}

test("a restart count that rose gives the line, with the name, how often and the kernel's reason", async () => {
  const board = host();
  await board.look();
  board.kill(containerKill(), 40_000);
  board.kill(containerKill(), 20_000);
  board.state.containers = [container({ restarts: 2 })];
  const [signal, ...others] = await board.look();
  assert.deepEqual(others, []);
  assert.equal(signal?.reason, `${NAME} restarted 2 times in the last 24 hours, last at 23:01Z; the kernel killed it for memory 2 times, at its limit of 128 MB`);
  assert.equal(signal.kind, "store-restarted");
  assert.equal(signal.key, null);
  assert.equal(signal.target, NAME);
  assert.equal(signal.since, board.state.now);
  assert.match(signal.act, /host\/monitoring\/compose\.yaml.*file_ticket/);
});

test("a count that did not rise gives none, and the kernel is not asked", async () => {
  const board = host([container({ restarts: 59 })]);
  await board.look();
  assert.deepEqual(await board.look(), []);
  assert.ok(board.calls.every(([program]) => program === "docker"));
  assert.equal(existsSync(boardSignalsPath(board.stateDirectory)), false);
});

test("a test's own kill gives none, and a restart beside it is not for memory", async () => {
  const board = host();
  await board.look();
  board.kill(TEST_KILL);
  assert.deepEqual(await board.look(), []);
  board.kill(TEST_KILL);
  board.state.containers = [container({ restarts: 1 })];
  assert.deepEqual(await board.reasons(), [`${NAME} restarted 1 time in the last 24 hours, last at 23:03Z; not for memory: read \`docker logs ${NAME}\``]);
});

test("another container's kill is not this one's", async () => {
  const board = host();
  await board.look();
  board.kill(containerKill(OTHER));
  board.state.containers = [container({ restarts: 1 })];
  assert.match(await board.reason(), /not for memory/);
});

test("fewer kills than restarts says both numbers and that the rest ended for another reason", async () => {
  const board = host();
  await board.look();
  board.kill();
  board.state.containers = [container({ restarts: 3 })];
  assert.match(await board.reason(), /restarted 3 times .* killed it for memory 1 time, at its limit of 128 MB; the rest ended for another reason$/);
});

test("a kill for the host's memory is not laid on the container's limit, and both are counted apart", async () => {
  const board = host();
  await board.look();
  board.kill(containerKill(ID, "CONSTRAINT_NONE"));
  board.state.containers = [container({ restarts: 1 })];
  assert.match(await board.reason(), /killed it for memory 1 time, while the host was out of memory$/);
  board.kill();
  board.state.containers = [container({ restarts: 2 })];
  assert.match(await board.reason(), /killed it for memory 2 times, 1 at its limit of 128 MB and 1 while the host was out of memory$/);
});

test("a container with no limit says so", async () => {
  const board = host([container({ limit: 0 })]);
  await board.look();
  board.kill();
  board.state.containers = [container({ restarts: 1, limit: 0 })];
  assert.match(await board.reason(), /at a limit Docker does not name$/);
});

test("a kill with no restart is said, once, although Docker's flag stays true", async () => {
  const board = host();
  await board.look();
  board.kill();
  board.state.containers = [container({ oomKilled: true })];
  const line = `${NAME} was killed for memory 1 time in the last 24 hours, last at 23:01Z, at its limit of 128 MB`;
  assert.deepEqual(await board.reasons(), [line]);
  assert.deepEqual(await board.reasons(), [line]);
});

test("a kill whose restart Docker counts a look later is still its reason, and is counted once", async () => {
  const board = host();
  await board.look();
  await board.look();
  board.kill(containerKill(), MINUTE + 30_000);
  board.state.containers = [container({ restarts: 1 })];
  assert.match(await board.reason(), /restarted 1 time .* killed it for memory 1 time/);
  board.state.containers = [container({ restarts: 2 })];
  assert.match(await board.reason(), /restarted 2 times .* killed it for memory 1 time.*the rest ended for another reason/);
});

test("the kernel's lines are asked for the last 24 hours, or from the last look when that is longer ago", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  const near = board.state.now;
  board.state.containers = [container({ restarts: 2 })];
  await board.look((2 * LISTED_MS) / MINUTE);
  const asked = board.calls.filter(([program]) => program === "journalctl").map((call) => call.at(-1));
  assert.deepEqual(asked, [`--since=@${(near - LISTED_MS) / 1000}`, `--since=@${near / 1000}`]);
});

test("a kill not counted yet is counted after quiet looks, and one older than 24 hours is not", async () => {
  const board = host();
  await board.look();
  board.kill();
  await board.look();
  await board.look(60);
  board.state.containers = [container({ restarts: 1 })];
  assert.match(await board.reason(), /killed it for memory 1 time/);
  const old = host();
  await old.look();
  old.kill();
  await old.look();
  await old.look(LISTED_MS / MINUTE);
  old.state.containers = [container({ restarts: 1 })];
  assert.match(await old.reason(), /not for memory/);
});

test("after 24 hours with no look, the line names the gap and not the last 24 hours", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 10 })];
  assert.deepEqual(await board.reasons((3 * LISTED_MS) / MINUTE), [`${NAME} restarted 10 times since 2026-12-27 23:01Z, when the board had last looked; not for memory: read \`docker logs ${NAME}\``]);
});

test("a kill in such a gap is counted, with its own time", async () => {
  const board = host();
  await board.look();
  board.kill();
  board.state.containers = [container({ restarts: 1 })];
  assert.match(await board.reason(), /last at 23:01Z/);
  const gap = host();
  await gap.look();
  gap.kill();
  gap.state.containers = [container({ restarts: 1 })];
  const [line = ""] = await gap.reasons((3 * LISTED_MS) / MINUTE);
  assert.match(line, /restarted 1 time since 2026-12-27 23:01Z, when the board had last looked, last at 23:01Z; the kernel killed it for memory 1 time/);
});

test("the first look only takes the counts down, and a kill before it is never counted", async () => {
  const board = host([container({ restarts: 59, oomKilled: true })]);
  board.kill();
  assert.deepEqual(await board.look(), []);
  assert.deepEqual(await board.look(), []);
  assert.deepEqual(board.said, []);
  assert.equal(existsSync(storeRecordPath(board.stateDirectory)), true);
});

test("a container an update replaced gives no line, and one unknown to the record counts from 0", async () => {
  const board = host([container({ restarts: 59 })]);
  await board.look();
  board.state.containers = [container({ id: OTHER })];
  assert.deepEqual(await board.look(), []);
  board.state.containers = [container({ id: ID.replace("b", "c"), restarts: 2 })];
  assert.match(await board.reason(), /restarted 2 times/);
});

test("a count that went down began again from 0", async () => {
  const board = host([container({ restarts: 5 })]);
  await board.look();
  board.state.containers = [container({ restarts: 2 })];
  assert.match(await board.reason(), /restarted 2 times/);
});

test("unreadable kernel lines give the reason as unread, never a guess", async () => {
  const board = host();
  await board.look();
  board.state.journalError = "No journal files were opened due to insufficient permissions.";
  board.state.containers = [container({ restarts: 1 })];
  assert.deepEqual(await board.reasons(), [`${NAME} restarted 1 time in the last 24 hours, last at 23:02Z; the reason could not be read (No journal files were opened due to insufficient permissions.)`]);
  board.state.journalError = "";
  board.kill();
  board.state.containers = [container({ restarts: 3 })];
  assert.match(await board.reason(), /restarted 3 times .* killed it for memory 1 time, at its limit of 128 MB; the reason for the rest could not be read \(No journal/);
});

test("a kill Docker names while the lines cannot be read is said once", async () => {
  const board = host();
  await board.look();
  board.state.journalError = "denied";
  board.state.containers = [container({ oomKilled: true })];
  assert.deepEqual(await board.reasons(), [`${NAME} was killed for memory in the last 24 hours, last at 23:02Z; the reason could not be read (denied)`]);
  await board.look();
  const again = await board.reasons();
  assert.equal(again.length, 1);
  assert.match(await board.reason(), /last at 23:02Z/);
});

test("the line goes 24 hours after the last rise", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  const late = await board.look(LISTED_MS / MINUTE - 1);
  assert.equal(late.length, 1);
  assert.deepEqual(await board.look(), []);
});

test("each container that rose is one item of its own", async () => {
  const logs = container({ id: OTHER, name: "atomaut-monitoring-victorialogs-1" });
  const board = host([container(), logs]);
  await board.look();
  board.state.containers = [container({ restarts: 1 }), { ...logs, restarts: 2 }];
  const listed = await board.look();
  assert.deepEqual(listed.map(({ target }) => target), [logs.name, NAME]);
});

test("a failed read of Docker is said once until a read works, and what was listed stands until it ages out", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  board.state.dockerError = "Cannot connect to the Docker daemon";
  await board.look();
  assert.equal(board.said.length, 1);
  const first = await board.look();
  const second = await board.look();
  assert.deepEqual([first.length, second.length], [1, 1]);
  assert.deepEqual(board.said, ["store restarts: the store's containers could not be read: Cannot connect to the Docker daemon"]);
  assert.deepEqual(await board.look(LISTED_MS / MINUTE), []);
  board.state.dockerError = "";
  await board.look();
  board.state.dockerError = "gone";
  await board.look();
  assert.equal(board.said.length, 2);
});

test("a host with no store asks Docker nothing, keeps no record, and drops what an earlier store left", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  rmSync(board.composeFile);
  board.calls.length = 0;
  assert.deepEqual(await board.look(), []);
  assert.deepEqual(board.calls, []);
  const bare = host();
  rmSync(bare.composeFile);
  await bare.look();
  assert.equal(existsSync(storeRecordPath(bare.stateDirectory)), false);
  assert.equal(existsSync(boardSignalsPath(bare.stateDirectory)), false);
});

test("a store with no container asks for no inspect", async () => {
  const board = host([]);
  assert.deepEqual(await board.look(), []);
  assert.deepEqual(board.calls.map((call) => call[1]), ["ps"]);
});

test("the containers asked for are the installer's project's, the stopped ones too", async () => {
  const board = host();
  await board.look();
  assert.equal(PROJECT_LABEL, `com.docker.compose.project=${PROJECT}`);
  assert.deepEqual(board.calls[0], ["docker", "ps", "--all", "--quiet", "--no-trunc", "--filter", `label=${PROJECT_LABEL}`]);
});

const exit = (code: number) => Object.assign(new Error("failed"), { code });

test("journalctl's silent exit 1 is no line, and a refusal is not read as one", () => {
  assert.equal(journalAnswer(null, "{}\n", "a warning"), "{}\n");
  assert.equal(journalAnswer(null, "", ""), "");
  assert.equal(journalAnswer(exit(1), "", ""), "");
  assert.throws(() => journalAnswer(exit(1), "", "Hint: You are currently not seeing messages from other users."), /not seeing messages/);
  assert.throws(() => journalAnswer(exit(2), "", ""), /failed/);
  assert.throws(() => journalAnswer(exit(2), "{}\n", ""), /failed/);
});

test("the board's sweep runs the source before the stalls", () => {
  const names = SOURCES.map(({ name }) => name);
  assert.ok(names.includes("store restarts") && names.indexOf("store restarts") < names.indexOf("stalls"));
});

test("the containers are inspected by their ids, and the kernel is asked for its oom-kill lines", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  const [, inspect] = board.calls;
  assert.deepEqual(inspect, ["docker", "inspect", "--format", "{{.Id}} {{.Name}} {{.RestartCount}} {{.State.OOMKilled}} {{.HostConfig.Memory}}", ID]);
  const asked = board.calls.find(([program]) => program === "journalctl");
  assert.deepEqual(asked?.slice(0, -1), ["journalctl", "-k", "--output=json", "--no-pager", "--grep", "oom-kill:"]);
});

test("a container that did not rise is left out although another did, whatever the kernel gave", async () => {
  const quiet = container({ id: OTHER, name: "atomaut-monitoring-victorialogs-1" });
  const board = host([container(), quiet]);
  await board.look();
  board.kill(containerKill(OTHER));
  board.state.containers = [container({ restarts: 1 }), quiet];
  const first = await board.look();
  assert.deepEqual(first.map(({ target }) => target), [NAME]);
  board.state.journalError = "denied";
  board.state.containers = [container({ restarts: 2 }), quiet];
  const listed = await board.look();
  assert.deepEqual(listed.map(({ target }) => target), [NAME]);
});

test("Docker's flag alone, with no kill in the readable lines, is no line", async () => {
  const board = host();
  await board.look();
  board.state.containers = [container({ oomKilled: true })];
  assert.deepEqual(await board.look(), []);
});

test("a flag that stood at the first look is not said when the lines cannot be read", async () => {
  const board = host([container({ oomKilled: true })]);
  await board.look();
  board.state.journalError = "denied";
  assert.deepEqual(await board.look(), []);
});

test("a counted kill is not counted again after quiet looks", async () => {
  const board = host();
  await board.look();
  board.kill();
  board.state.containers = [container({ restarts: 1 })];
  await board.look();
  await board.look();
  board.state.containers = [container({ restarts: 2 })];
  assert.match(await board.reason(), /restarted 2 times .* killed it for memory 1 time/);
});

test("a container the record does not know has its kills counted", async () => {
  const board = host();
  await board.look();
  board.kill(containerKill(OTHER));
  board.state.containers = [container({ id: OTHER, restarts: 1 })];
  assert.match(await board.reason(), /killed it for memory 1 time/);
});

test("a long reason for unread lines is cut at 160 characters", async () => {
  const board = host();
  await board.look();
  board.state.journalError = "x".repeat(200);
  board.state.containers = [container({ restarts: 1 })];
  const line = await board.reason();
  assert.ok(line.endsWith(`(${"x".repeat(160)})`), line);
});

test("a Docker that cannot be read on the first look lists nothing and is said", async () => {
  const board = host();
  board.state.dockerError = "gone";
  assert.deepEqual(await board.look(), []);
  assert.equal(board.said.length, 1);
});

test("a rise is listed for 24 hours, and a limit of 512 MB is said as 512 MB", async () => {
  assert.equal(LISTED_MS, 86_400_000);
  const board = host([container({ limit: 512 * MB })]);
  await board.look();
  board.kill();
  board.state.containers = [container({ restarts: 1, limit: 512 * MB })];
  assert.match(await board.reason(), /at its limit of 512 MB$/);
});

test("a journal that only says why it shows nothing is not read as no line, although it exits well", () => {
  assert.throws(() => journalAnswer(null, "", "Hint: not seeing messages"), /not seeing messages/);
});

test("the sweep's own entry runs the source, and a host with no store lists nothing", async () => {
  const board = host();
  const entry = SOURCES.find(({ name }) => name === "store restarts");
  await entry?.sync({ settings: { stateDir: board.stateDirectory }, now: () => START } as never);
  assert.equal(existsSync(boardSignalsPath(board.stateDirectory)), false);
  assert.ok(entry);
});
