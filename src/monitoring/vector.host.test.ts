// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only the Vector binary the caller names, on files of its own, with a stand-in journalctl
/**
 * Vector's own `vector test` and `vector validate` over the rendered configuration. Run with ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary>: CI has no Vector.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { secretPatterns } from "./journal.ts";
import { EVENT_CASES, NOT_ERRORS, STILL_ERRORS } from "./line-cases.test.support.ts";
import { vectorConfig } from "./render.ts";
import { lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "./secrets.test.support.ts";

const binary = process.env.ATOMAUT_VECTOR_BIN;
const skip = process.env.ATOMAUT_HOST_TESTS === "1" && binary !== undefined ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

const logInput = (fields: Record<string, string>) => [{ insert_at: "drop_secrets", type: "log", log_fields: fields }];

const levelOf = (level: "info" | "error") => ([unit, line]: readonly [string, string]) =>
  outputOf(`${level}: ${unit} ${line}`, { message: line, _SYSTEMD_USER_UNIT: unit }, `.level == "${level}"`);

function outputOf(name: string, fields: Record<string, string>, assertion: string) {
  return { name, inputs: logInput(fields), outputs: [{ extract_from: "shape", conditions: [{ type: "vrl", source: assertion }] }] };
}

test("vector test: a line with a secret of each pattern reaches no output, and ordinary lines and units' events do", { skip }, () => {
  const directory = tmpDir("vector-test-");
  const secretLines = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => [name, lineWith(name, secret)]), ...MORE_SECRET_LINES.map((line, index) => [`another shape ${index}`, line])];
  const dropped = secretLines.map(([name, message]) => ({ name, inputs: logInput({ message }), no_outputs_from: ["drop_secrets", "shape"] }));
  const kept = ORDINARY_LINES.map((line, index) => outputOf(`ordinary ${index}`, { message: line, _SYSTEMD_USER_UNIT: "a.service" }, `.message == ${JSON.stringify(line)} && .unit == "a.service"`));
  const events = EVENT_CASES.map(({ name, fields, event, level, unit }) =>
    outputOf(name, fields, `.event == "${event}" && .level == "${level}" && .unit == "${unit}" && !exists(._CMDLINE)`));
  const config = join(directory, "vector.yaml");
  writeFileSync(config, `${vectorConfig(directory, secretPatterns())}\n${stringify({ tests: [...dropped, ...kept, ...events, ...NOT_ERRORS.map(levelOf("info")), ...STILL_ERRORS.map(levelOf("error"))] })}`);
  const run = spawnSync(binary ?? "", ["test", config], { encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test("vector validate: the configuration is accepted where journalctl is of systemd 255", { skip }, () => {
  const directory = tmpDir("vector-validate-");
  const journalctl = join(directory, "journalctl");
  writeFileSync(journalctl, '#!/bin/sh\necho "systemd 255 (255.4)"\n');
  chmodSync(journalctl, 0o755);
  const config = join(directory, "vector.yaml");
  writeFileSync(config, vectorConfig(directory, secretPatterns()));
  const env = { ...process.env, PATH: `${directory}:${process.env.PATH}` };
  const run = spawnSync(binary ?? "", ["validate", "--skip-healthchecks", config], { encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

type Config = { sources: Record<string, Record<string, unknown>>; transforms: Record<string, unknown>; sinks: unknown; tests?: unknown };

const numbersConfig = (directory: string): Config => parse(vectorConfig(directory, secretPatterns())) as Config;

test("vector test: a processor's sensor is kept, a drive's is dropped, and a pressure line becomes seconds", { skip }, () => {
  const directory = tmpDir("vector-numbers-");
  const sensor = (component: string) => ({ insert_at: "processor_sensor", type: "metric", metric: { name: "temperature_celsius", namespace: "host", kind: "absolute", tags: { component }, gauge: { value: 40 } } });
  const kept = ["k10temp Tctl", "zenpower Tdie", "coretemp Package id 0", "cpu_thermal temp1"].map((component) =>
    ({ name: component, inputs: [sensor(component)], outputs: [{ extract_from: "processor_sensor", conditions: [{ type: "vrl", source: `.tags.component == "${component}"` }] }] }));
  const dropped = ["nvme Composite", "coretemp Core 0"].map((component) => ({ name: component, inputs: [sensor(component)], no_outputs_from: ["processor_sensor"] }));
  const pressure = ["some", "full"].map((kind) => ({ name: `pressure ${kind}`, inputs: [{ insert_at: "pressure_lines", type: "log", log_fields: { message: `/proc/pressure/io:${kind} avg10=0.00 avg60=0.00 avg300=0.00 total=2500000` } }],
    outputs: [{ extract_from: "pressure_lines", conditions: [{ type: "vrl", source: `.resource == "io" && .kind == "${kind}" && .seconds == 2.5` }] }] }));
  const unreadable = { name: "a line with no total", inputs: [{ insert_at: "pressure_lines", type: "log", log_fields: { message: "grep: /proc/pressure/cpu: No such file or directory" } }], no_outputs_from: ["pressure_lines"] };
  const config = join(directory, "vector.yaml");
  writeFileSync(config, `${vectorConfig(directory, secretPatterns())}\n${stringify({ tests: [...kept, ...dropped, ...pressure, unreadable] })}`);
  const run = spawnSync(binary ?? "", ["test", config], { encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test("a host with no temperature sensor sends processor figures, no temperature and no error", { skip }, () => {
  const directory = tmpDir("vector-no-sensor-");
  const full = numbersConfig(directory);
  const { host, pressure } = full.sources;
  const transforms = Object.fromEntries(["processor_sensor", "pressure_lines", "pressure_metrics"].map((name) => [name, full.transforms[name]]));
  const config = join(directory, "vector.yaml");
  writeFileSync(config, stringify({ data_dir: directory, sources: { host: { ...host, scrape_interval_secs: 1 }, pressure }, transforms,
    sinks: { out: { type: "console", inputs: ["processor_sensor", "pressure_metrics"], encoding: { codec: "json" } } } }));
  const run = runWithNoSensor(config);
  assert.match(run.stdout, /"name":"cpu_seconds_total"/, run.stderr);
  assert.doesNotMatch(run.stdout, /"name":"temperature_/);
  assert.doesNotMatch(run.stderr, /ERROR|WARN/);
});

/** Run Vector on `config` for 5 seconds where /sys/class is empty, which is a host with no sensor. `timeout` ends it, as Vector runs until it is told to stop. */
function runWithNoSensor(config: string) {
  return spawnSync("bwrap", ["--dev-bind", "/", "/", "--tmpfs", "/sys/class", "timeout", "--signal=INT", "5", binary ?? "", "--config", config], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
