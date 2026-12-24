// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the service manager, the logs and the sample file are stand-ins; no program is started
/** HEY-374: a service that restarted more than 10 times in an hour is named with its last error line, by the update and by `doctor`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { type ServiceName, unitFor } from "../service.ts";
import { stubServices } from "../update/update-fixture.ts";
import { diagnose } from "../doctor/diagnose.ts";
import { deps as doctorDeps } from "../doctor/fake-machine-fixture.ts";
import { errorLineOf } from "./error-line.ts";
import { restartingServices, type RestartSeams, sayRestarting } from "./finding.ts";
import { reportRestarts } from "./report.ts";
import { restartChecks } from "./row.ts";
import { countingSamples, samplesPath } from "./samples.ts";

const LOG = "starting\nProjectDeclarationRefusal: host.json: field primary REFUSED: it is missing\n    at file:///x.ts:1\n}\nNode.js v24.7.0\n";
const MINUTE = 60_000;

/** A machine of `platform` whose named services are loaded with the `runs` given, in the `state` given and logging `log`, and whose sample file holds what the last update wrote. */
function machine(runs: Partial<Record<ServiceName, number>>, { state = "waiting", log = LOG, platform = "darwin" as "darwin" | "linux" } = {}) {
  const stub = stubServices(tmpDir("restart-watch-"), {}, platform);
  const counts = { ...runs };
  const units = Object.fromEntries(Object.keys(runs).map((name) => [name, unitFor(name as ServiceName, stub.services)]));
  for (const unit of Object.values(units)) stub.files.set(unit.path, unit.text);
  const run = (file: string, args: string[]) => {
    const name = Object.keys(units).find((key) => args.join(" ").includes(units[key]!.id)) as ServiceName | undefined;
    if (name === undefined) return { status: 113, stdout: "", stderr: "" };
    if (file === "journalctl") return { status: 0, stdout: log, stderr: "" };
    const stdout = platform === "darwin" ? `\tstate = ${state}\n\truns = ${counts[name]}\n\tlast exit code = 1\n` : `NRestarts=${counts[name]}\nExecMainStatus=1\nActiveState=${state}\n`;
    return { status: 0, stdout, stderr: "" };
  };
  let at = 0;
  const seams: RestartSeams = { services: { ...stub.services, run }, now: () => at, readTail: () => log, writeAtomic: (path, text) => { stub.files.set(path, text); } };
  const update = (minute: number, next: typeof runs) => { at = minute * MINUTE; Object.assign(counts, next); return reportRestarts(seams); };
  const written = () => stub.files.get(samplesPath(stub.services.env, stub.services.home));
  return { seams, update, written, setNow: (minute: number) => { at = minute * MINUTE; } };
}

test("11 restarts in an hour are said with the last error line, and 10 are not", () => {
  const made = machine({ listener: 0, ui: 0 });
  made.update(0, { listener: 1, ui: 1 });
  const upkeep = made.update(10, { listener: 12, ui: 11 });
  assert.deepEqual(upkeep.failed, ["the listener service restarted 11 times in the last hour: ProjectDeclarationRefusal: host.json: field primary REFUSED: it is missing"]);
});

test("an interval job is never named, and starts older than an hour are not counted", () => {
  const made = machine({ watchdog: 1, "auto-update": 1, listener: 1 }, { state: "running" });
  made.update(0, {});
  assert.deepEqual(made.update(10, { watchdog: 500, "auto-update": 500 }).failed, []);
  assert.deepEqual(made.update(120, { listener: 100 }).failed, []);
});

test("a count that went back drops the samples from before it", () => {
  const samples = [{ service: "ui", at: 0, runs: 500 }, { service: "ui", at: MINUTE, runs: 2 }];
  assert.deepEqual(countingSamples(samples, { service: "ui", runs: 5 }, 2 * MINUTE), [samples[1]]);
  assert.deepEqual(countingSamples(samples, { service: "ui", runs: 1 }, 2 * MINUTE), []);
});

test("a job that states no runs has no reading", () => {
  const made = machine({ listener: 50 });
  const seams = { ...made.seams, services: { ...made.seams.services, run: () => ({ status: 0, stdout: "\tstate = waiting\n", stderr: "" }) } };
  assert.deepEqual(restartingServices(seams), []);
});

test("with no sample, a service that keeps failing is a warning that claims no hour, and a running one is nothing", () => {
  const made = machine({ listener: 3738 });
  const [row] = restartChecks({ restartingServices: () => restartingServices(made.seams) });
  assert.equal(row!.warning, true);
  assert.match(row!.detail, /^the listener service has run 3738 times since it was loaded and last exited 1: ProjectDeclarationRefusal/);
  assert.deepEqual(restartingServices(machine({ listener: 3738 }, { state: "running" }).seams), []);
  assert.equal(made.written(), undefined, "doctor's reading writes nothing");
});

test("doctor has one failing row for a service that keeps restarting, naming the log and the commands", async () => {
  const made = machine({ listener: 1 });
  made.update(0, {});
  made.update(10, { listener: 59 });
  const checks = await diagnose(doctorDeps({ restartingServices: () => restartingServices(made.seams) }));
  const row = checks.find(({ name }) => name === "listener restarts");
  assert.equal(row!.ok, false);
  assert.match(row!.detail, /restarted 58 times in the last hour/);
  assert.match(row!.fix!, /^read .*listener\.log; .*atomaut start listener.*atomaut stop listener/);
  assert.equal(row!.repair, undefined);
});

test("on Linux the count is systemd's NRestarts and the line comes from the journal", () => {
  const made = machine({ instance: 0 }, { platform: "linux" });
  made.update(0, {});
  made.update(10, { instance: 20 });
  assert.match(sayRestarting(restartingServices(made.seams)[0]!), /^the instance service restarted 20 times in the last hour: ProjectDeclarationRefusal/);
});

test("the error line is redacted, cut short, and the last line when none names an error", () => {
  const secret = `ERROR token=${"a".repeat(40)}`;
  assert.doesNotMatch(errorLineOf(secret)!, /aaaaaaaa/);
  assert.equal(errorLineOf(`ERROR ${"word ".repeat(100)}`)!.length, 200);
  assert.equal(errorLineOf("one\ntwo\n\n"), "two");
  assert.equal(errorLineOf(""), null);
});
