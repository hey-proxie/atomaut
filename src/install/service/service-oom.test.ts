/** HEY-141, HEY-143: the slice every run is in, the OOM settings of the board's services, and how a host installed before them gets them */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ioWeightWarning, keepRunsSlice, type ServiceName, startService, unitFor } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { didUpdate, runsSliceWiring } from "../update.ts";
import { stubServices, updateFixture } from "../update/update-fixture.ts";
import { IO_NOT_DELEGATED, memoryLines, RUNS_SLICE_TEXT, RUNS_WEIGHTS_TEXT } from "./service-memory.ts";

/** The services this stub host can write a unit for: the listener is macOS only, and the terminal needs herdr web ui. */
const ALL: readonly ServiceName[] = ["herdr", "instance", "ui", "auto-update", "watchdog"];
const DIR = [".config", "systemd", "user"];
const serviceFile = (home: string, ...path: string[]) => join(home, ...DIR, ...path);

/** The text of `name`'s unit under `services`, with the oneshot service of a timer. */
function textOf(name: ServiceName, services: Parameters<typeof unitFor>[1]): string {
  const unit = unitFor(name, services);
  return `${unit.text}${unit.companion?.text ?? ""}`;
}

/** A `platform` host with `names` registered, as an earlier release left it: units with no memory setting. */
function installed(names: readonly string[], platform: "linux" | "darwin" = "linux") {
  const home = temporaryDirectory("service-oom-");
  const stub = stubServices(home, {}, platform);
  for (const name of names) stub.files.set(serviceFile(home, `atomaut-${name}.service`), "[Service]\n");
  return { ...stub, home };
}

test("HEY-141: herdr, the instance and the ui run at OOMScoreAdjust=100, herdr alone outlives a killed process, and no other service has either", () => {
  const { services } = stubServices(temporaryDirectory("service-oom-"));
  const scored = ALL.filter((name) => /^OOMScoreAdjust=100$/m.test(textOf(name, services)));
  assert.deepEqual(scored, ["herdr", "instance", "ui"]);
  assert.deepEqual(ALL.filter((name) => /^OOMPolicy=continue$/m.test(textOf(name, services))), ["herdr"]);
  assert.deepEqual(ALL.filter((name) => textOf(name, services).includes("OOM")), scored, "no other value of either");
  assert.deepEqual((["terminal", "listener"] as const).map(memoryLines), ["", ""]);
  assert.match(unitFor("herdr", services).text, /\[Service\][\s\S]*OOMScoreAdjust=100\nOOMPolicy=continue\n[\s\S]*\[Install\]/, "both in the service section");
});

test("HEY-249: the instance and the ui alone are kept out of swap, and an update writes it on an installed host", () => {
  const { services } = stubServices(temporaryDirectory("service-oom-"));
  assert.deepEqual(ALL.filter((name) => /^MemorySwapMax=0$/m.test(textOf(name, services))), ["instance", "ui"]);
  const made = installed(["herdr", "instance", "ui"]);
  const rewired = { ...made.services, toolRoot: join(made.home, "tool", "current") };
  migrateInstall({ oldRoot: join(made.home, "tool", "versions", "v0.1.0"), tool: join(made.home, "tool"), home: made.home, env: rewired.env, services: rewired, hostPath: join(made.home, ".agent-org", "host.json"), binDir: made.home });
  for (const name of ["instance", "ui"]) {
    const path = serviceFile(made.home, `atomaut-${name}.service`);
    assert.match(present(made.files.get(path), "the unit file of the instance or ui service"), /^MemorySwapMax=0$/m, name);
  }
});

test("HEY-141: the launchd agents are unchanged", () => {
  const { services } = stubServices(temporaryDirectory("service-oom-"), {}, "darwin");
  for (const name of ["herdr", "instance", "ui"] as const) assert.doesNotMatch(unitFor(name, services).text, /OOM|Memory/);
});

test("HEY-143: the runs slice groups the runs and caps nothing", () => {
  assert.match(RUNS_SLICE_TEXT, /^\[Slice\]$/m);
  assert.doesNotMatch(RUNS_SLICE_TEXT, /Memory|cap/i);
});

/** The call that takes an earlier release's caps off a slice that is running. */
const LIFT = "systemctl --user set-property --runtime agent-org-runs.slice MemoryMax=infinity MemorySwapMax=infinity";
/** The call that weighs the runs below the board's services, on the slice that holds them (HEY-159). */
const WEIGH = "systemctl --user set-property --runtime agent.slice CPUWeight=25 IOWeight=25";

test("HEY-141: starting herdr writes the runs slice before the reload, and starting another service writes none", async () => {
  const made = stubServices(temporaryDirectory("service-oom-"));
  const slice = serviceFile(made.services.home, "agent-org-runs.slice");
  await startService("instance", made.services);
  assert.equal(made.files.has(slice), false);
  let atReload: string | undefined;
  const run = (file: string, arguments_: string[]) => {
    if (arguments_.includes("daemon-reload")) atReload = made.files.get(slice);
    return made.services.run(file, arguments_);
  };
  await startService("herdr", { ...made.services, run });
  assert.equal(atReload, RUNS_SLICE_TEXT);
  assert.deepEqual(made.calls.filter((call) => /daemon-reload|set-property/.test(call)).slice(-3), ["systemctl --user daemon-reload", LIFT, WEIGH], "a running slice loses its caps once the new unit is read, and is weighed");
});

test("HEY-143: herdr starts though a running slice's caps cannot be lifted", async () => {
  const made = stubServices(temporaryDirectory("service-oom-"));
  const run = (file: string, arguments_: string[]) => (arguments_.includes("set-property") ? { status: 1, stdout: "", stderr: "Access denied" } : made.services.run(file, arguments_));
  await startService("herdr", { ...made.services, run });
  assert.deepEqual(made.calls.slice(-1), ["systemctl --user start atomaut-herdr.service"]);
});

test("HEY-141: a host installed earlier gets the slice and a reload, its units left to the migration, and no start or restart", () => {
  const made = installed(["herdr", "instance"]);
  const slice = serviceFile(made.home, "agent-org-runs.slice");
  const weights = serviceFile(made.home, "agent.slice.d", "50-agent-org-weights.conf");
  assert.deepEqual(keepRunsSlice(made.services), [slice, weights]);
  assert.equal(made.files.get(slice), RUNS_SLICE_TEXT);
  assert.equal(made.files.get(serviceFile(made.home, "atomaut-herdr.service")), "[Service]\n", "the unit itself is not rewritten");
  assert.deepEqual(made.calls, ["systemctl --user daemon-reload", LIFT, WEIGH]);
  made.calls.length = 0;
  assert.deepEqual(keepRunsSlice(made.services), [], "the next update writes nothing");
  assert.deepEqual(made.calls, ["systemctl --user daemon-reload", LIFT, WEIGH], "and reloads, lifts and weighs again, so a refused call is retried");
});

test("HEY-159: the runs weigh 25 against the board's 100, in a drop-in of the slice that holds the runs and not of each scope", () => {
  const made = installed(["herdr"]);
  keepRunsSlice(made.services);
  const text = made.files.get(serviceFile(made.home, "agent.slice.d", "50-agent-org-weights.conf"));
  assert.equal(text, RUNS_WEIGHTS_TEXT);
  assert.match(text, /^\[Slice\]\nCPUWeight=25\nIOWeight=25\n$/);
  assert.ok(made.calls.includes(WEIGH));
});

test("HEY-159: a weight the slice refuses is said with systemd's words", () => {
  const made = installed(["herdr"]);
  const refusing = { ...made.services, run: (file: string, arguments_: string[]) => (arguments_.includes("IOWeight=25") ? { status: 1, stdout: "", stderr: "Access denied" } : made.services.run(file, arguments_)) };
  assert.throws(() => keepRunsSlice(refusing), /Access denied/);
});

test("HEY-159: a host whose user manager lacks the io controller is warned once, and one that has it is not", () => {
  const controllers = "/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/cgroup.subtree_control";
  const without = installed(["herdr"]);
  without.files.set(controllers, "cpu memory pids\n");
  assert.deepEqual(ioWeightWarning(without.services), [IO_NOT_DELEGATED]);
  const delegated = installed(["herdr"]);
  delegated.files.set(controllers, "cpu io memory pids\n");
  assert.deepEqual(ioWeightWarning(delegated.services), []);
  assert.deepEqual(ioWeightWarning(installed(["herdr"]).services), [], "a manager whose delegation cannot be read is not warned about");
  const mac = installed(["herdr"], "darwin");
  mac.files.set(controllers, "cpu memory pids\n");
  assert.deepEqual(ioWeightWarning(mac.services), [], "a Mac has none");
});

test("HEY-159: the update says the warning, beside what it wrote", () => {
  const made = installed(["herdr"]);
  made.files.set("/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/cgroup.subtree_control", "cpu memory pids\n");
  const said = runsSliceWiring(made.services).runsSlice().said;
  assert.equal(said.length, 2);
  assert.equal(said[1], IO_NOT_DELEGATED);
});

test("HEY-141: the update's migration rewrites an installed host's board units with their settings, and restarts no herdr", () => {
  const made = installed(["herdr", "instance", "ui"]);
  const services = { ...made.services, toolRoot: join(made.home, "tool", "current") };
  migrateInstall({ oldRoot: join(made.home, "tool", "versions", "v0.1.0"), tool: join(made.home, "tool"), home: made.home, env: services.env, services, hostPath: join(made.home, ".agent-org", "host.json"), binDir: made.home });
  for (const name of ["herdr", "instance", "ui"]) {
    const path = serviceFile(made.home, `atomaut-${name}.service`);
    assert.match(present(made.files.get(path), "the unit file of the instance or ui service"), /^OOMScoreAdjust=100$/m, name);
  }
  const unitFile = present(made.files.get(serviceFile(made.home, "atomaut-herdr.service")), "the unit file of the herdr service");
  assert.match(unitFile, /^OOMPolicy=continue$/m);
  assert.deepEqual(made.calls.filter((call) => /restart|start|stop/.test(call) && call.includes("herdr")), []);
});

test("HEY-141: a host with no herdr service, and a Mac, are left alone", () => {
  for (const made of [installed([]), installed(["instance"]), installed(["herdr"], "darwin")]) {
    assert.deepEqual(keepRunsSlice(made.services), []);
    assert.deepEqual(made.calls, []);
  }
});

test("HEY-141: the update writes the slice and says so, and a refused reload is said as an error", () => {
  const rig = updateFixture();
  rig.release("0.1.0");
  const stub = stubServices(rig.home);
  stub.files.set(serviceFile(rig.home, "atomaut-herdr.service"), "[Service]\n");
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ ...runsSliceWiring(stub.services) }));
  assert.ok(rig.said.some((line) => line.startsWith("atomaut update: wrote the slice the runs are accounted in: ")), rig.said.join("\n"));
  assert.ok(stub.files.has(serviceFile(rig.home, "agent-org-runs.slice")));

  const refused = installed(["herdr"]);
  const failing = { ...refused.services, run: () => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" }) };
  assert.deepEqual(runsSliceWiring(failing).runsSlice(), { said: [], failed: ["the runs' slice could not be set up: systemctl --user daemon-reload failed: Failed to connect to bus"] });

  const unlifted = installed(["herdr"]);
  const refusing = { ...unlifted.services, run: (file: string, arguments_: string[]) => (arguments_.includes("set-property") ? { status: 1, stdout: "", stderr: "Access denied" } : unlifted.services.run(file, arguments_)) };
  assert.match(runsSliceWiring(refusing).runsSlice().failed[0], /set-property --runtime agent-org-runs\.slice .*failed: Access denied$/);
});
