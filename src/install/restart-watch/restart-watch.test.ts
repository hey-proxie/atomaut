// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the service manager, the logs and the sample file are stand-ins; no program is started
/** HEY-374: a service that restarted more than 10 times in an hour is named with its last error line, by the update and by `doctor`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorLineOf } from "./error-line.ts";
import { restartingServices, sayRestarting } from "./finding.ts";
import { readServices } from "./reading.ts";
import { restartChecks } from "./row.ts";
import { countingSamples } from "./samples.ts";
import { machine, MINUTE } from "./restart-watch-fixture.ts";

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

const PRINTED = { darwin: ["\tstate = waiting", "\truns = 50", "\tlast exit code = 1"], linux: ["NRestarts=50", "ExecMainStatus=1", "ActiveState=failed"] };

/**
 * Each printed field is needed: without any one of them the job has no reading.
 * @param platform the platform whose printed fields are checked
 */
function assertEachFieldNeeded(platform: "darwin" | "linux"): void {
  const printedLines = PRINTED[platform];
  assert.equal(readingsOf(platform, printedLines).length, 1, "control: every field printed");
  for (const missing of printedLines) assert.deepEqual(readingsOf(platform, printedLines.filter((line) => line !== missing)), [], `${platform} without ${missing.trim()}`);
}

/** What is read of a looping listener or instance on `platform` when the service manager prints `lines`. */
function readingsOf(platform: "darwin" | "linux", lines: readonly string[]) {
  const made = machine({ [platform === "darwin" ? "listener" : "instance"]: 50 }, { platform });
  const run = () => ({ status: 0, stdout: `${lines.join("\n")}\n`, stderr: "" });
  return readServices({ ...made.seams.services, run });
}

test("a job whose runs, last exit or state is not printed has no reading", () => {
  for (const platform of ["darwin", "linux"] as const) assertEachFieldNeeded(platform);
});

const neverExitedRun = () => ({ status: 0, stdout: "\tstate = running\n\truns = 1\n\tlast exit code = (never exited)\n", stderr: "" });

test("a job that launchd says never exited is read, with no error", () => {
  const made = machine({ listener: 1 });
  const run = neverExitedRun;
  assert.deepEqual(readServices({ ...made.seams.services, run }).map(({ service, lastExit }) => [service, lastExit]), [["listener", 0]]);
});

test("with no sample, a service that keeps failing is a warning that claims no hour, and a running one is nothing", () => {
  const made = machine({ listener: 3738 });
  const [row] = restartChecks({ restartingServices: () => restartingServices(made.seams) });
  assert.equal(row!.warning, true);
  assert.match(row!.detail, /^the listener service has run 3738 times since it was loaded and last exited 1: ProjectDeclarationRefusal/);
  assert.deepEqual(restartingServices(machine({ listener: 3738 }, { state: "running" }).seams), []);
  assert.equal(made.written(), undefined, "doctor's reading writes nothing");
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
