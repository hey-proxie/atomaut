/** no-token: none -- the processes, their signals and `systemctl` are stand-ins */
import { test } from "node:test";
import assert from "node:assert/strict";
import { didFreeTerminalPort, portHolder, serviceOf } from "./holder.ts";
import type { ProcessFacts } from "./index.types.ts";
import type { FreeCase, RunAnswer } from "./holder.types.ts";
import { fakePortHost, launcherAndServer, LAUNCHER, oldCopy, SERVER, UID, UNIT_ENV } from "./port-host-fixture.ts";

const UNIT_CGROUP = "/user.slice/app.slice/atomaut-terminal.service";
const UNIT_SHOWN: RunAnswer = { status: 0, stdout: `${UNIT_CGROUP}\n` };

function free({ shown = UNIT_SHOWN, ...options }: FreeCase) {
  const made = fakePortHost(options);
  const ended = didFreeTerminalPort({ id: "atomaut-terminal.service", environment: { ...UNIT_ENV, PATH: "/bin" } }, { host: made.host, uid: UID, run: () => ({ ...shown, stderr: "" }) });
  return { ...made, ended };
}

/** The launcher and server with `over` on both, so neither of them is ours. */
const both = (over: Partial<ProcessFacts>): [number, ProcessFacts][] => launcherAndServer().map(([pid, facts]) => [pid, { ...facts, ...over }]);

test("HEY-296: an old copy is ended at its launcher first, which could start the server again, and only the unit's port is asked about", () => {
  const { ended, signals, ports } = free({});
  assert.equal(ended, true);
  assert.deepEqual(ports, [7318]);
  assert.deepEqual(signals, ["SIGTERM 100", "SIGKILL 101"], "this server outlives its launcher, so it is killed after the wait");
});

test("HEY-296: what outlives the wait after SIGTERM is killed, and the line names the pid and its program's folder", () => {
  const { ended, signals, said } = free({ ignoresTerm: [LAUNCHER] });
  assert.equal(ended, true);
  assert.deepEqual(signals, ["SIGTERM 100", "SIGKILL 100", "SIGKILL 101"]);
  assert.deepEqual(said, ["ended the old terminal copy that held port 7318: pid 100 (program folder /old/release)"]);
});

test("HEY-296: a server with no launcher of ours is ended itself", () => {
  const { ended, signals } = free({ processes: [[SERVER, oldCopy({ ppid: 55 })], [55, oldCopy({ environment: {} })]] });
  assert.equal(ended, true);
  assert.deepEqual(signals, ["SIGTERM 101"]);
});

for (const [what, over, why] of ([
  ["another user's", { uid: 0 }, /belongs to another user/],
  ["another port", { environment: { ...UNIT_ENV, PORT: "7400" } }, /its PORT is not the unit's/],
  ["another session's socket", { environment: { ...UNIT_ENV, HERDR_SOCKET: "/h/sessions/default/herdr.sock" } }, /its HERDR_SOCKET is not the unit's/],
  ["another state folder", { environment: { ...UNIT_ENV, HERDR_PLUGIN_STATE_DIR: "/h/state" } }, /its HERDR_PLUGIN_STATE_DIR is not the unit's/],
  ["another config folder", { environment: { ...UNIT_ENV, HERDR_PLUGIN_CONFIG_DIR: "/h/config" } }, /its HERDR_PLUGIN_CONFIG_DIR is not the unit's/],
  ["an unreadable environment", { environment: null }, /environment cannot be read/],
  ["an unreadable control group", { cgroup: null }, /control group cannot be read/],
] as const)) {
  test(`HEY-296: nothing is signalled for ${what} server, and one line names it and the condition`, () => {
    const { ended, signals, said } = free({ processes: both(over) });
    assert.equal(ended, false);
    assert.deepEqual(signals, []);
    assert.equal(said.length, 1);
    assert.match(said[0] ?? "", /^port 7318 is held by pid 101 \(program folder \/old\/release\), which was not ended: /);
    assert.match(said[0] ?? "", why);
    assert.doesNotMatch(said[0] ?? "", /sessions\/default|\/h\//, "no value of its environment is printed");
  });
}

test("HEY-296: the unit's own server is left, and nothing is said of it", () => {
  const { ended, signals, said } = free({ processes: both({ cgroup: `${UNIT_CGROUP}` }) });
  assert.deepEqual([ended, signals, said], [false, [], []]);
});

test("HEY-296: nothing is signalled when systemd cannot say which control group is the unit's", () => {
  const { signals, said } = free({ shown: { status: 1, stdout: "" } });
  assert.deepEqual(signals, []);
  assert.match(said[0] ?? "", /systemd does not say the control group/);
});

test("HEY-296: a holder whose process cannot be seen is said, by its user", () => {
  const other = free({ listeners: [{ uid: 0, pid: null }] });
  assert.deepEqual(other.said, ["port 7318 is held by a process of user 0, which was not ended: it belongs to another user"]);
  const own = free({ listeners: [{ uid: UID, pid: null }] });
  assert.match(own.said[0] ?? "", /its process cannot be seen/);
  assert.deepEqual([...other.signals, ...own.signals], []);
});

test("HEY-296: a free port is silent, and an unreadable one is said", () => {
  assert.deepEqual(free({ listeners: [] }).said, []);
  assert.match(free({ listeners: null }).said[0] ?? "", /who holds port 7318 cannot be read/);
});

test("HEY-296: a pid reused since it was judged is not signalled", () => {
  const made = fakePortHost({ ignoresTerm: [LAUNCHER, SERVER] });
  const reusing = { ...made.host, pause: () => { made.table.set(LAUNCHER, oldCopy({ startTime: "2" })); made.table.set(SERVER, oldCopy({ startTime: "2" })); } };
  didFreeTerminalPort({ id: "atomaut-terminal.service", environment: UNIT_ENV }, { host: reusing, uid: UID, run: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.deepEqual(made.signals, ["SIGTERM 100"], "no SIGKILL reaches the pid's new owner");
});

test("HEY-296: a copy that does not end is said, and counts as not ended", () => {
  const made = fakePortHost({ ignoresTerm: [LAUNCHER, SERVER] });
  const stuck = { ...made.host, signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => { made.signals.push(`${signal} ${pid}`); } };
  const ended = didFreeTerminalPort({ id: "atomaut-terminal.service", environment: UNIT_ENV }, { host: stuck, uid: UID, run: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.equal(ended, false);
  assert.match(made.said[0] ?? "", /did not end$/);
});

test("HEY-296: a listening child that is not ours is not signalled, and nor is the parent that matches", () => {
  const { ended, signals, said } = free({ processes: [[LAUNCHER, oldCopy()], [SERVER, oldCopy({ ppid: LAUNCHER, environment: null })]] });
  assert.deepEqual([ended, signals], [false, []]);
  assert.match(said[0] ?? "", /^port 7318 is held by pid 101 .* which was not ended: its environment cannot be read$/);
});

test("HEY-330: the line about a holder that is left names its service, and none for a process of a scope", () => {
  const inService = both({ environment: {}, cgroup: "/user.slice/user-501.slice/user@501.service/app.slice/ovis-tickets.service" });
  assert.match(free({ processes: inService }).said[0] ?? "", /^port 7318 is held by pid 101 of ovis-tickets\.service \(program folder \/old\/release\), which was not ended: /);
  const inScope = both({ environment: {}, cgroup: "/user.slice/user-501.slice/user@501.service/app.slice/run.scope" });
  assert.match(free({ processes: inScope }).said[0] ?? "", /^port 7318 is held by pid 101 \(program folder /);
});

for (const [what, cgroup, service] of ([
  ["a user's service", "/user.slice/user-501.slice/user@501.service/app.slice/a.service", { unit: "a.service", isUserUnit: true }],
  ["a user's scope, which is not the manager", "/user.slice/user-501.slice/user@501.service/app.slice/a.scope", { unit: null, isUserUnit: false }],
  ["a system service", "/system.slice/web.service", { unit: "web.service", isUserUnit: false }],
  ["an unread control group", null, { unit: null, isUserUnit: false }],
] as const)) {
  test(`HEY-330: the service of ${what}`, () => {
    assert.deepEqual(serviceOf(cgroup), service);
  });
}

test("HEY-330: who holds a port is asked without a signal, and the unit's own server is passed over", () => {
  const made = fakePortHost({ processes: both({ cgroup: UNIT_CGROUP }) });
  assert.equal(portHolder(7318, "atomaut-terminal.service", made.host), null);
  assert.deepEqual(portHolder(7318, "other.service", made.host), { uid: UID, pid: SERVER, unit: "atomaut-terminal.service", isUserUnit: false });
  assert.deepEqual(made.signals, []);
});
