/**
 * Vector's own `vector test` and `vector validate` over the rendered configuration. Run with ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary>: CI runs it where a change reaches it, and each night.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse, stringify } from "yaml";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { secretPatterns } from "./journal.ts";
import { NOT_ERRORS, STILL_ERRORS, WARNINGS } from "./line-cases.test.support.ts";
import { EVENT_CASES } from "./line-cases/event-cases.test.support.ts";
import { TERMINAL_FAILED, TERMINAL_RECOVERED } from "./line-cases/journal-messages.test.support.ts";
import { MEMORY_KILLS, memoryKillLines } from "./line-cases/memory-kills.test.support.ts";
import { vectorConfig } from "./render.ts";
import { KEY_BLOCKS, lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, NAMED_SECRET_LINES, ORDINARY_LINES, SHORT_BODY_LINE } from "./secrets.test.support.ts";
import type { ConsoleLine, GaugeLine, RenderedConfig, SourcedTransform } from "./vector.host.types.ts";

const binary = process.env.ATOMAUT_VECTOR_BIN;
const skip = binary !== undefined && process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

const logInput = (fields: Record<string, string>) => [{ insert_at: "drop_secrets", type: "log", log_fields: fields }];

const levelOf = (level: "info" | "warn" | "error") => ([unit, line]: readonly [string, string]) =>
  outputOf(`${level}: ${unit} ${line}`, { message: line, _SYSTEMD_USER_UNIT: unit }, `.level == "${level}"`);

function outputOf(name: string, fields: Record<string, string>, assertion: string) {
  return { name, inputs: logInput(fields), outputs: [{ extract_from: "shape", conditions: [{ type: "vrl", source: assertion }] }] };
}

test("vector test: a line with a secret of each pattern reaches no output, and ordinary lines and units' events do", { skip }, () => {
  const directory = temporaryDirectory("vector-test-");
  const secretLines = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => [name, lineWith(name, secret)]), ...MORE_SECRET_LINES.map((line, index) => [`another shape ${index}`, line])];
  const tableLines = [
    ...NAMED_SECRET_LINES,
    ...KEY_BLOCKS.flatMap((block) => [block.join("\n"), block.join(" "), [...block.slice(0, -1), SHORT_BODY_LINE, block.at(-1)].join("\n")]),
    ...KEY_BLOCKS.flat(),
    ...longLines(),
    `an ordinary line\n\n  \n${MADE_UP_SECRETS["key-last-line"]}`,
  ].map((line, index) => [`table ${index}`, line]);
  const dropped = [...secretLines, ...tableLines].map(([name, message]) => ({ name, inputs: logInput({ message }), no_outputs_from: ["drop_secrets", "shape"] }));
  const kept = ORDINARY_LINES.map((line, index) => outputOf(`ordinary ${index}`, { message: line, _SYSTEMD_USER_UNIT: "a.service" }, `.message == ${JSON.stringify(line)} && .unit == "a.service"`));
  const events = EVENT_CASES.map(({ name, fields, event, level, unit }) =>
    outputOf(name, fields, `.event == "${event}" && .level == "${level}" && .unit == "${unit}" && !exists(._CMDLINE)`));
  const unchanged = [NOT_ERRORS, STILL_ERRORS, WARNINGS].flat().map(([unit, line], index) =>
    outputOf(`unchanged ${index}`, { message: line, _SYSTEMD_USER_UNIT: unit }, `.message == ${JSON.stringify(line)} && .unit == ${JSON.stringify(unit)}`));
  const cases = [...unchanged, ...dropped, ...kept, ...events, ...NOT_ERRORS.map(levelOf("info")), ...STILL_ERRORS.map(levelOf("error")), ...WARNINGS.map(levelOf("warn"))];
  const config = join(directory, "vector.yaml");
  writeFileSync(config, `${vectorConfig(directory, secretPatterns())}\n${stringify({ tests: cases })}`);
  const run = spawnSync(binary ?? "", ["test", config], { encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

/** A secret of each pattern at the start, the middle and the end of 64 KB of ordinary words. A key's body is a line of its own, and Vector reads an entry as one text, so it finds one at the entry's end alone. */
function longLines(): string[] {
  const words = "an ordinary word ".repeat(3900);
  return Object.entries(MADE_UP_SECRETS).flatMap(([name, secret]) => {
    if (lineWith(name, secret) === secret) return `${words}\n${secret}`;
    return [`${secret} ${words}`, `${words} ${secret} ${words}`, `${words} ${secret}`];
  });
}

const failed = (episode: string) => TERMINAL_FAILED.replace(/739d1fe5[0-9a-f-]+/, () => episode);

test("a terminal failure is an error of its own only when no recovery of its episode follows within the window", { skip }, () => {
  const windowMs = 3000;
  const recovered = TERMINAL_RECOVERED.replace(/739d1fe5[0-9a-f-]+/, "recovers");
  const said = linesOfTerminal([failed("recovers"), recovered, failed("lost"), "a later line"], windowMs);
  const added = said.filter((line) => line.level === "error");
  assert.deepEqual(added.map((line) => line.message), [`machine.local.failed with no recovery within a minute: ${failed("lost")}`]);
  assert.equal(said.filter((line) => line.level === "info").length, 4, "every line is stored as it came");
  const stopped = linesOfTerminal([failed("lost")], 60_000, 1000);
  assert.deepEqual(stopped.filter((line) => line.level === "error"), [], "a Vector that ends before the minute is over judges nothing");
});

test("a memory kill is an error of its own only when the cgroup the kernel named is not one break-check held", { skip }, () => {
  for (const [scope, errors] of MEMORY_KILLS) assertVectorKillErrors(scope, errors);
});

/** Check that Vector adds `errors` errors to the kernel's lines of a kill in `scope`, and stores each as it came. */
function assertVectorKillErrors(scope: string, errors: number): void {
  const said = linesOfKernel(memoryKillLines(scope));
  assert.equal(said.filter((line) => line.level === "error").length, errors, scope);
  assert.equal(said.filter((line) => line.level === "info").length, 4, "every line is stored as it came");
}

/** What the rendered transforms make of the kernel's `lines`. */
function linesOfKernel(lines: readonly string[]): ConsoleLine[] {
  const directory = temporaryDirectory("vector-kills-");
  const { transforms } = numbersConfig(directory);
  const source = { type: "remap", inputs: ["stand_in"], source: '.SYSLOG_IDENTIFIER = "kernel"\n.PRIORITY = "6"\nif starts_with(string!(.message), "Memory") { .PRIORITY = "3" }' };
  const shape = { ...(transforms.shape as object), inputs: ["as_journal"] };
  const config = join(directory, "vector.yaml");
  writeFileSync(config, stringify({ data_dir: directory, sources: { stand_in: { type: "stdin" } },
    transforms: { as_journal: source, shape, memory_kills: transforms.memory_kills, memory_kill_episodes: transforms.memory_kill_episodes, memory_kill_errors: transforms.memory_kill_errors },
    sinks: { out: { type: "console", inputs: ["shape", "memory_kill_errors"], encoding: { codec: "json" } } } }));
  const run = spawnSync("sh", ["-c", `(cat; sleep 7) | "$1" --quiet --config "$2"`, "sh", binary ?? "", config], { input: `${lines.join("\n")}\n`, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as ConsoleLine);
}

/** What the rendered transforms make of the terminal's `lines`, with the minute of an episode cut to `windowMs`, its input held open for `openMs`. */
function linesOfTerminal(lines: readonly string[], windowMs: number, openMs = windowMs + 3000): ConsoleLine[] {
  const directory = temporaryDirectory("vector-terminal-");
  const { transforms } = numbersConfig(directory);
  const episodes = { ...(transforms.terminal_episodes as object), expire_after_ms: windowMs, end_every_period_ms: windowMs };
  const judged = transforms.terminal_unrecovered as SourcedTransform;
  const unrecovered = { ...judged, source: judged.source.replace("< 60000", () => `< ${windowMs}`) };
  const source = { type: "remap", inputs: ["stand_in"], source: '._SYSTEMD_USER_UNIT = "atomaut-terminal.service"' };
  const shape = { ...(transforms.shape as object), inputs: ["as_journal"] };
  const config = join(directory, "vector.yaml");
  writeFileSync(config, stringify({ data_dir: directory, sources: { stand_in: { type: "stdin" } },
    transforms: { as_journal: source, shape, terminal_events: transforms.terminal_events, terminal_episodes: episodes, terminal_unrecovered: unrecovered },
    sinks: { out: { type: "console", inputs: ["shape", "terminal_unrecovered"], encoding: { codec: "json" } } } }));
  const input = `${lines.join("\n")}\n`;
  const run = spawnSync("sh", ["-c", `(cat; sleep ${Math.ceil(openMs / 1000)}) | "$1" --quiet --config "$2"`, "sh", binary ?? "", config], { input, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as ConsoleLine);
}

test("vector validate: the configuration is accepted where journalctl is of systemd 255", { skip }, () => {
  const directory = temporaryDirectory("vector-validate-");
  const journalctl = join(directory, "journalctl");
  writeFileSync(journalctl, '#!/bin/sh\necho "systemd 255 (255.4)"\n');
  chmodSync(journalctl, 0o755);
  const config = join(directory, "vector.yaml");
  writeFileSync(config, vectorConfig(directory, secretPatterns()));
  const environment = { ...process.env, PATH: `${directory}:${process.env.PATH}` };
  const run = spawnSync(binary ?? "", ["validate", "--skip-healthchecks", config], { encoding: "utf8", env: environment });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

const numbersConfig = (directory: string): RenderedConfig => parse(vectorConfig(directory, secretPatterns())) as RenderedConfig;

const sensor = (component: string) => ({ insert_at: "processor_sensor", type: "metric", metric: { name: "temperature_celsius", namespace: "host", kind: "absolute", tags: { component }, gauge: { value: 40 } } });

test("vector test: a processor's sensor is kept, a drive's is dropped, and a pressure line becomes seconds", { skip }, () => {
  const directory = temporaryDirectory("vector-numbers-");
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
  const directory = temporaryDirectory("vector-no-sensor-");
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

/** The name and value of each gauge sent for a cgroup whose limit is `max`, and whether it names a host. */
const sentFor = (max: string) => memoryFiguresOf({ type: "stdin" }, cgroupLine(max), 2).map(({ namespace, name, gauge, tags }) => [`${namespace}_${name}`, gauge.value, typeof tags.host]);

/** What the rendered transforms send for the figures `source` gives from `input`, held open for `seconds`. */
function memoryFiguresOf(source: object, input: string, seconds: number): GaugeLine[] {
  const directory = temporaryDirectory("vector-memory-");
  const { transforms } = numbersConfig(directory);
  const config = join(directory, "vector.yaml");
  writeFileSync(config, stringify({ data_dir: directory, sources: { collector_memory: source },
    transforms: { collector_memory_figures: transforms.collector_memory_figures, collector_memory_metrics: transforms.collector_memory_metrics },
    sinks: { out: { type: "console", inputs: ["collector_memory_metrics"], encoding: { codec: "json" } } } }));
  const run = spawnSync("sh", ["-c", `(cat; sleep ${seconds}) | timeout --signal=INT ${seconds + 2} "$1" --quiet --config "$2"`, "sh", binary ?? "", config], { input, encoding: "utf8", timeout: 60_000 });
  assert.doesNotMatch(run.stderr, /ERROR|WARN/);
  return run.stdout.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line) as GaugeLine);
}

const cgroupLine = (max: string) => `memory.current:1000 memory.max:${max} memory.swap.current:7 memory.stat:inactive_file 300 memory.stat:active_file 20\n`;

test("the collector's use is its memory less its file cache, beside its limit and its swap, and a limit of max sends none", { skip }, () => {
  const use = ["host_collector_memory_bytes", 680, "string"];
  const swap = ["host_collector_memory_swap_bytes", 7, "string"];
  assert.deepEqual(sentFor("2000"), [use, ["host_collector_memory_limit_bytes", 2000, "string"], swap]);
  assert.deepEqual(sentFor("max"), [use, swap]);
});

test("a real Vector reads the figures of its own cgroup", { skip }, () => {
  const { sources } = numbersConfig(temporaryDirectory("vector-cgroup-"));
  const read = memoryFiguresOf({ ...(sources.collector_memory as object), scheduled: { exec_interval_secs: 1 } }, "", 3);
  const use = read.find(({ name }) => name === "collector_memory_bytes");
  assert.ok((use?.gauge.value ?? 0) > 0, JSON.stringify(read));
});
