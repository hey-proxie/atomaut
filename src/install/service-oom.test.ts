// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl` and `systemctl` are a recording stand-in, and every unit is written into a temporary HOME
/** HEY-141: the slice every run is capped in, the OOM settings of the board's services, and how a host installed before them gets them */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { keepRunsSlice, startService, unitFor, type ServiceName } from "./service.ts";
import { memoryLines, RUNS_SLICE_TEXT } from "./service-memory.ts";
import { migrateInstall } from "./tool-migrate.ts";
import { runsSliceWiring, update } from "./update.ts";
import { stubServices, updateFixture } from "./update-fixture.ts";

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
  const home = tmpDir("service-oom-");
  const stub = stubServices(home, {}, platform);
  for (const name of names) stub.files.set(serviceFile(home, `agent-org-${name}.service`), "[Service]\n");
  return { ...stub, home };
}

test("HEY-141: herdr, the instance and the ui run at OOMScoreAdjust=100, herdr alone outlives a killed process, and no other service has either", () => {
  const { services } = stubServices(tmpDir("service-oom-"));
  const scored = ALL.filter((name) => /^OOMScoreAdjust=100$/m.test(textOf(name, services)));
  assert.deepEqual(scored, ["herdr", "instance", "ui"]);
  assert.deepEqual(ALL.filter((name) => /^OOMPolicy=continue$/m.test(textOf(name, services))), ["herdr"]);
  assert.deepEqual(ALL.filter((name) => textOf(name, services).includes("OOM")), scored, "no other value of either");
  assert.deepEqual((["terminal", "listener"] as const).map(memoryLines), ["", ""]);
  assert.match(unitFor("herdr", services).text, /\[Service\][\s\S]*OOMScoreAdjust=100\nOOMPolicy=continue\n[\s\S]*\[Install\]/, "both in the service section");
});

test("HEY-141: the launchd agents are unchanged", () => {
  const { services } = stubServices(tmpDir("service-oom-"), {}, "darwin");
  for (const name of ["herdr", "instance", "ui"] as const) assert.doesNotMatch(unitFor(name, services).text, /OOM|Memory/);
});

test("HEY-141: the runs slice caps all runs together at 80% with no swap", () => {
  assert.match(RUNS_SLICE_TEXT, /^\[Slice\]\nMemoryMax=80%\nMemorySwapMax=0$/m);
});

test("HEY-141: starting herdr writes the runs slice before the reload, and starting another service writes none", async () => {
  const made = stubServices(tmpDir("service-oom-"));
  const slice = serviceFile(made.services.home, "agent-org-runs.slice");
  await startService("instance", made.services);
  assert.equal(made.files.has(slice), false);
  let atReload: string | undefined;
  const run = (file: string, args: string[]) => {
    if (args.includes("daemon-reload")) atReload = made.files.get(slice);
    return made.services.run(file, args);
  };
  await startService("herdr", { ...made.services, run });
  assert.equal(atReload, RUNS_SLICE_TEXT);
});

test("HEY-141: a host installed earlier gets the slice and a reload, its units left to the migration, and no start or restart", () => {
  const made = installed(["herdr", "instance"]);
  const slice = serviceFile(made.home, "agent-org-runs.slice");
  assert.deepEqual(keepRunsSlice(made.services), [slice]);
  assert.equal(made.files.get(slice), RUNS_SLICE_TEXT);
  assert.equal(made.files.get(serviceFile(made.home, "agent-org-herdr.service")), "[Service]\n", "the unit itself is not rewritten");
  assert.deepEqual(made.calls, ["systemctl --user daemon-reload"]);
  made.calls.length = 0;
  assert.deepEqual(keepRunsSlice(made.services), [], "the next update writes nothing");
  assert.deepEqual(made.calls, ["systemctl --user daemon-reload"], "and reloads again, so a refused reload is retried");
});

test("HEY-141: the update's migration rewrites an installed host's board units with their settings, and restarts no herdr", () => {
  const made = installed(["herdr", "instance", "ui"]);
  const services = { ...made.services, toolRoot: join(made.home, "tool", "current") };
  migrateInstall({ oldRoot: join(made.home, "tool", "versions", "v0.1.0"), tool: join(made.home, "tool"), home: made.home, env: services.env, services, hostPath: join(made.home, ".agent-org", "host.json"), binDir: made.home });
  for (const name of ["herdr", "instance", "ui"]) assert.match(made.files.get(serviceFile(made.home, `agent-org-${name}.service`))!, /^OOMScoreAdjust=100$/m, name);
  assert.match(made.files.get(serviceFile(made.home, "agent-org-herdr.service"))!, /^OOMPolicy=continue$/m);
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
  stub.files.set(serviceFile(rig.home, "agent-org-herdr.service"), "[Service]\n");
  update({ version: undefined, channel: "release" }, rig.deps({ ...runsSliceWiring(stub.services) }));
  assert.ok(rig.said.some((line) => line.startsWith("agent-org update: wrote the cap on all runs' memory together: ")), rig.said.join("\n"));
  assert.ok(stub.files.has(serviceFile(rig.home, "agent-org-runs.slice")));

  const refused = installed(["herdr"]);
  const failing = { ...refused.services, run: () => ({ status: 1, stdout: "", stderr: "Failed to connect to bus" }) };
  assert.deepEqual(runsSliceWiring(failing).runsSlice(), { said: [], failed: ["the runs' memory cap could not be set: systemctl --user daemon-reload failed: Failed to connect to bus"] });
});
