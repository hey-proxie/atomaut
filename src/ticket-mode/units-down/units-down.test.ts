/** HEY-330: an enabled unit of ours that is failed is an item for as long as it is failed, on its own host's board and on the board that reads the log store */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, test } from "node:test";

import { fakePortHost, oldCopy, UID } from "../../install/terminal-holder/port-host-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MONITORING_DIR } from "../../monitoring/journal.ts";
import { loadSignals } from "../board-signals/store.ts";
import { syncFailureAlerts } from "../failure-alerts/sweep.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import type { MonitoringSettings } from "../settings/monitoring-settings.types.ts";
import type { UnitsDownSeams } from "./own-host.types.ts";
import { AGAIN_MS } from "./sync.ts";
import type { ClosableServer, LogRow, ShownFields } from "./units-down.types.ts";

const servers: ClosableServer[] = [];

/**
 * How many items a sync lists, once it has run.
 * @param pending the sync, as it is run
 */
const countOf = async (pending: Promise<readonly unknown[]>): Promise<number> => {
  const listed = await pending;
  return listed.length;
};
after(() => { for (const server of servers) server.close() });

const START = Date.parse("2026-12-23T06:00:00Z");
const DAY_MS = 86_400_000;
const INSTALLED = "/home/alice/.config/systemd/user";
const SERVER_UNIT = "a11ign-event-receiver.service";
const TERMINAL = "atomaut-terminal.service";
const SINCE = Date.parse("2026-12-23T05:24:00Z");
const APP = "/user.slice/user-501.slice/user@501.service/app.slice";

const shownText = (name: string, over: ShownFields): string => Object.entries({
  Id: name, ActiveState: name.endsWith(".timer") ? "active" : "failed", UnitFileState: "enabled", FragmentPath: `${INSTALLED}/${name}`, InactiveEnterTimestamp: `@${SINCE / 1000}`, ...over,
}).map(([key, value]) => `${key}=${value}`).join("\n");

/** The terminal of a machine whose port 7318 the process `pid` (4242, or none seen) of `uid`, in `cgroup`, holds. */
function held(cgroup: string, uid = UID, pid: number | null = 4242) {
  const made = machine("agents", fakePortHost({ listeners: [{ uid, pid }], processes: [[4242, oldCopy({ uid, cgroup })]] }));
  made.state.units.set(TERMINAL, {});
  return made;
}

/** A host named `host` with the port reads of `processes`, whose failed units are `units`, which a test changes as it goes. */
function machine(host = "agents", processes = fakePortHost({ listeners: [] })) {
  const state = { units: new Map<string, ShownFields>(), timers: new Map<string, string>(), line: "it broke", broken: false, said: [] as string[], journalReads: 0 };
  const seams: UnitsDownSeams = {
    host, platform: "linux", uid: UID, installedDir: INSTALLED, prefix: "a11ign-",
    systemctl: async (arguments_) => {
      if (state.broken) return { status: 1, stdout: "", stderr: "Failed to connect to bus" };
      const stdout = arguments_[1] === "list-units"
        ? state.units.keys().map((name) => `${name} loaded failed failed ${name}`).toArray().join("\n")
        : arguments_.slice(arguments_.findIndex((argument) => argument.startsWith("--property=")) + 1)
          .map((name) => shownText(name, name.endsWith(".timer") ? { UnitFileState: state.timers.get(name) ?? "" } : state.units.get(name) ?? {})).join("\n\n");
      return { status: 0, stdout, stderr: "" };
    },
    journal: async () => { state.journalReads += 1; return `${state.line}\n`; },
    read: () => "[Service]\nEnvironment=\"PORT=7318\"\n",
    portHost: processes.host,
    say: (line) => { state.said.push(line); },
  };
  return { state, seams, ports: processes.ports };
}

function board(seams: UnitsDownSeams, monitoring: MonitoringSettings | null = null, stateDirectory = temporaryDirectory("units-down-")) {
  const clock = { at: START };
  const context = { settings: { stateDir: stateDirectory, monitoring }, now: () => clock.at, calls: createCallLedger(() => clock.at), deps: { unitsDown: seams } } as never;
  const sync = async () => { await syncFailureAlerts(context); return loadSignals(stateDirectory); };
  return { clock, sync, stateDir: stateDirectory };
}

/** A stand-in log store and Grafana: `lines` are the boards' newest lines, `own` what a listed unit's lines are. */
async function store() {
  const state = { lines: [] as LogRow[], own: [] as string[], status: 200, queries: [] as string[] };
  const server = createServer(async (request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const query = new URLSearchParams(Buffer.concat(chunks).toString()).get("query");
    if (query !== null) state.queries.push(query);
    const rows = query?.includes("partition by (host)") === true ? state.lines : state.own.map((line) => ({ _msg: line }));
    response.writeHead(state.status).end(query === null ? "" : rows.map((row) => JSON.stringify(row)).join("\n"));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { state, url, reading: { grafana: null, tokenFile: null, logs: url, metrics: null } satisfies MonitoringSettings };
}

test("HEY-330: a unit that gave up is one item with its last line and since when, and is still there 4 days on", async () => {
  const made = machine();
  made.state.units.set(SERVER_UNIT, {});
  const { sync, clock } = board(made.seams);
  const [item, ...more] = await sync();
  assert.deepEqual(more, []);
  assert.equal(item?.kind, "failure-repeats");
  assert.equal(item?.since, SINCE);
  assert.equal(item?.target, `unit-down agents ${SERVER_UNIT}`);
  assert.equal(item?.reason, `${SERVER_UNIT} on agents is failed and nothing will start it again; its last line: "it broke"`);
  assert.match(item?.act ?? "", new RegExp(`^on agents: journalctl --user -u ${SERVER_UNIT} -n 50.*reset-failed ${SERVER_UNIT}.*disable ${SERVER_UNIT} if it is not wanted$`));
  clock.at += 4 * DAY_MS;
  assert.equal(await countOf(sync()), 1);
});

for (const [what, name, over] of ([
  ["disabled on purpose", SERVER_UNIT, { UnitFileState: "disabled" }],
  ["masked", SERVER_UNIT, { UnitFileState: "masked" }],
  ["static with no timer enabled", SERVER_UNIT, { UnitFileState: "static" }],
  ["running", SERVER_UNIT, { ActiveState: "active" }],
  ["not ours by its name", "other-thing.service", {}],
  ["not ours by its folder", SERVER_UNIT, { FragmentPath: `/usr/lib/systemd/user/${SERVER_UNIT}` }],
] as const)) {
  test(`HEY-330: a unit that is ${what} is not listed`, async () => {
    const made = machine();
    made.state.units.set(name, over);
    made.state.timers.set("a11ign-event-receiver.timer", "disabled");
    assert.deepEqual(await board(made.seams).sync(), []);
  });
}

test("HEY-344: a failed service that an enabled timer runs is listed, and its item never says to start it", async () => {
  const made = machine();
  const service = "atomaut-kernel-reboot.service";
  made.state.units.set(service, { UnitFileState: "static" });
  made.state.timers.set("atomaut-kernel-reboot.timer", "enabled");
  const [item] = await board(made.seams).sync();
  assert.equal(item?.target, `unit-down agents ${service}`);
  assert.equal(item?.reason, `${service} on agents is failed until its timer's next run; its last line: "it broke"`);
  assert.match(item?.act ?? "", /disable --now atomaut-kernel-reboot\.timer/);
  assert.doesNotMatch(item?.act ?? "", /systemctl --user start/);
  assert.ok(made.state.said[0]?.includes(`"timer":true`), "the other boards are told it is timed");
});

test("HEY-330: a unit of the tool's and one of the monitoring stack are ours, also where the project's prefix cannot be read", async () => {
  const made = machine();
  made.state.units.set("monitoring-vector.service", {});
  made.state.units.set(TERMINAL, {});
  made.state.units.set(SERVER_UNIT, {});
  const seams = { ...made.seams, prefix: "" };
  const synced = await board(seams).sync();
  assert.deepEqual(synced.map(({ target }) => target), ["unit-down agents monitoring-vector.service", `unit-down agents ${TERMINAL}`]);
});

test("HEY-330: a unit that runs again has no item at the next refresh, also while Grafana cannot be read", async () => {
  const grafana = await store();
  const tokenFile = join(temporaryDirectory("units-down-token-"), "token");
  writeFileSync(tokenFile, "made-up-token\n");
  grafana.state.status = 500;
  const made = machine();
  made.state.units.set(SERVER_UNIT, {});
  const { sync } = board(made.seams, { grafana: grafana.url, tokenFile, logs: null, metrics: null });
  assert.equal(await countOf(sync()), 1);
  made.state.units.clear();
  assert.deepEqual(await sync(), []);
});

test("HEY-330: a systemd that does not answer keeps the item, after a restart of the board too, and writes no line", async () => {
  const made = machine();
  made.state.units.set(SERVER_UNIT, {});
  const first = board(made.seams);
  await first.sync();
  made.state.broken = true;
  made.state.said.length = 0;
  const restarted = board(made.seams, null, first.stateDir);
  await restarted.sync();
  assert.equal(await countOf(restarted.sync()), 1);
  assert.equal(made.state.said.length, 1, "said once, and no `units down:` line");
  assert.match(made.state.said[0] ?? "", /could not be read: systemctl list-units exited 1: Failed to connect to bus/);
});

test("HEY-330: the line is written at the first refresh, at each change and every 10 minutes, and Vector would not mark it an error", async () => {
  const made = machine();
  made.state.units.set(SERVER_UNIT, {});
  const { sync, clock } = board(made.seams);
  await sync();
  await sync();
  assert.deepEqual(made.state.said, [`units down: [{"unit":"${SERVER_UNIT}","since":${SINCE}}]`]);
  clock.at += AGAIN_MS;
  await sync();
  made.state.units.clear();
  await sync();
  assert.equal(made.state.said.length, 3);
  assert.equal(made.state.said[2], "units down: []");
  const errorWords = /match\(words, r'\(\?i\)(\(error\|.*?)'\)/.exec(readFileSync(join(MONITORING_DIR, "vector", "vector.yaml.in"), "utf8"))?.[1] ?? "";
  assert.match("it failed", new RegExp(errorWords, "i"), "POSITIVE CONTROL: the pattern is Vector's");
  for (const line of made.state.said) assert.doesNotMatch(line, new RegExp(errorWords, "i"));
});

test("HEY-330: a last line that may hold a secret is not quoted, and a long one is cut", async () => {
  const made = machine();
  made.state.units.set(SERVER_UNIT, {});
  made.state.line = `token ghp_${"a1B2".repeat(9)}`;
  const [secret] = await board(made.seams).sync();
  assert.match(secret?.reason ?? "", /its last line may hold a secret: read it on the host$/);
  made.state.line = ["-----BEGIN OPENSSH PRIVATE KEY-----", "c2hvcnQtbGFzdA"].join("\n");
  const [inKey] = await board(made.seams).sync();
  assert.match(inKey?.reason ?? "", /its last line may hold a secret: read it on the host$/);
  made.state.line = "no ".repeat(100);
  const [long] = await board(made.seams).sync();
  assert.ok(long?.reason.endsWith(`"${"no ".repeat(100).slice(0, 200)}…"`));
});

test("HEY-330: the terminal's item names who holds its port, and the one command that hands it over, asking the person first", async () => {
  const [item] = await board(held(`${APP}/ovis-tickets.service`).seams).sync();
  assert.match(item?.reason ?? "", /; port 7318 is held by ovis-tickets\.service \(pid 4242\)$/);
  assert.equal(item?.act, "ask the person first, since this ends ovis-tickets.service: on agents: systemctl --user disable --now ovis-tickets.service && atomaut start terminal");
});

for (const shared of ["atomaut-herdr.service", "atomaut-instance.service", "tmux.service"]) {
  test(`HEY-330: for a holder inside ${shared} only the process is ended, never the service`, async () => {
    const [item] = await board(held(`${APP}/${shared}`).seams).sync();
    assert.match(item?.reason ?? "", new RegExp(String.raw`held by ${shared} \(pid 4242\)$`));
    assert.equal(item?.act, "ask the person first, since this ends pid 4242: on agents: kill 4242 && atomaut start terminal");
  });
}

test("HEY-330: a holder that is this user's process outside any service is ended by its pid", async () => {
  const [item] = await board(held("/user.slice/user-501.slice/user@501.service/app.slice/run.scope").seams).sync();
  assert.match(item?.reason ?? "", /port 7318 is held by pid 4242, outside any service$/);
  assert.equal(item?.act, "ask the person first, since this ends pid 4242: on agents: kill 4242 && atomaut start terminal");
});

for (const [what, made, words] of ([
  ["another user's process", held("/system.slice/web.service", 0, null), /held by a process that cannot be seen/],
  ["a service of the system's", held("/system.slice/web.service"), /held by web\.service, which no command of this user hands over$/],
] as const)) {
  test(`HEY-330: for ${what} on the port the item says so and gives no hand-over command`, async () => {
    const [item] = await board(made.seams).sync();
    assert.match(item?.reason ?? "", words);
    assert.doesNotMatch(item?.act ?? "", /atomaut start terminal|kill |--now/);
  });
}

test("HEY-330: the port's holder is looked up when the item is new and then at most every 10 minutes", async () => {
  const made = held(`${APP}/ovis-tickets.service`);
  const { sync, clock } = board(made.seams);
  await sync();
  await sync();
  assert.equal(made.ports.length, 1);
  clock.at += AGAIN_MS;
  await sync();
  assert.equal(made.ports.length, 2);
});

/** A row of the store for the line `said` by the board of `host`, `ago` ms before the reading board's start. */
const row = (host: string, said: string, ago = 0): LogRow => ({ host, _msg: `ticket:serve: ${said}`, _time: new Date(START - ago).toISOString() });

test("HEY-330: the line one board writes gives the same item on the board that reads the store, and an empty list ends it", async () => {
  const there = held(`${APP}/ovis-tickets.service`);
  const [itsItem] = await board(there.seams).sync();
  const logs = await store();
  logs.state.lines = [row("agents", there.state.said[0] ?? ""), row("ai-server", `units down: [{"unit":"${SERVER_UNIT}","since":null}]`)];
  logs.state.own = [`${TERMINAL}: Failed with result 'exit-code'.`, `Failed to start ${TERMINAL} - herdr web terminal.`, `Stopped ${TERMINAL}.`, `Starting ${TERMINAL}...`, "it broke"];
  const { sync } = board(machine("ai-server").seams, logs.reading);
  assert.deepEqual(await sync(), [itsItem], "its own line in the store is left out");
  assert.match(logs.state.queries[0] ?? "", /^unit:="atomaut-instance\.service" _msg:~"\^ticket:serve: units down: /);
  assert.match(logs.state.queries[0] ?? "", /\| first 1 by \(_time desc\) partition by \(host\)$/);
  logs.state.lines = [row("agents", "units down: []")];
  assert.deepEqual(await sync(), []);
});

test("HEY-330: a unit's own line that starts as systemd's do is still the one quoted from the store", async () => {
  const logs = await store();
  logs.state.lines = [row("agents", `units down: [{"unit":"${SERVER_UNIT}","since":${SINCE}}]`)];
  logs.state.own = ["Failed to bind 127.0.0.1:8787: address in use", "listening on 127.0.0.1:8787"];
  const [item] = await board(machine("ai-server").seams, logs.reading).sync();
  assert.match(item?.reason ?? "", /its last line: "Failed to bind 127\.0\.0\.1:8787: address in use"$/);
});

test("HEY-330: a host silent for 2 hours keeps its items and says when it last spoke", async () => {
  const logs = await store();
  logs.state.lines = [row("agents", `units down: [{"unit":"${SERVER_UNIT}","since":${SINCE}}]`, 7_200_000)];
  const [item] = await board(machine("ai-server").seams, logs.reading).sync();
  assert.match(item?.reason ?? "", /it wrote no line of its own \(as agents last said at 04:00Z\)$/);
});

test("HEY-330: a store that does not answer, and a line that is not valid, keep the other host's last items", async () => {
  const logs = await store();
  logs.state.lines = [row("agents", `units down: [{"unit":"${SERVER_UNIT}","since":${SINCE}}]`)];
  const made = machine("ai-server");
  const { sync } = board(made.seams, logs.reading);
  const [first] = await sync();
  logs.state.lines = [row("agents", "units down: [{\"unit\":\"x; rm -rf ~\",\"since\":1}]")];
  assert.deepEqual(await sync(), [first]);
  logs.state.status = 500;
  await sync();
  assert.deepEqual(await sync(), [first]);
  assert.equal(made.state.said.filter((line) => line.startsWith("units-down:")).length, 2, "each said once");
});
