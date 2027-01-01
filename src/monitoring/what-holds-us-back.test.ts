// @ts-check
/** HEY-338: the dashboard asks only for what Vector or the board sends, and Vector is configured to collect it */
import assert from "node:assert/strict";
import { matchesGlob } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { present } from "../lib/present.ts";
import { boardUseFigures } from "../ticket-mode/board-figures/board-use-figures.ts";
import { ask, lease } from "../ticket-mode/board-figures/budget-figures.test.support.ts";
import { boardFigures } from "../ticket-mode/board-figures/figures.ts";
import { flowFigures } from "../ticket-mode/board-figures/flow-figures.ts";
import { BOTTLENECK } from "../ticket-mode/board-figures/ticket-waits.ts";
import { hostSample, scopeSample } from "../ticket-mode/host-pressure/samples.test.support.ts";
import { dashboardFile, queriedBy } from "./dashboard-queries.test.support.ts";
import { secretPatterns } from "./journal.ts";
import { vectorConfig } from "./render.ts";
import type { LineStyle, Panel, VectorConfigFile } from "./what-holds-us-back.types.ts";

const dashboard = dashboardFile("what-holds-us-back.json");

/** What Vector's sources and `log_to_metric` name each metric this dashboard may ask for. */
const VECTOR_METRICS = ["host_load1", "host_cpu_seconds_total", "host_pressure_seconds_total", "host_temperature_celsius", "host_disk_read_bytes_total", "host_disk_written_bytes_total", "host_filesystem_used_ratio", "host_boot_time"];

const config = parse(vectorConfig("/data", secretPatterns())) as VectorConfigFile;
const isLeftOut = (device: string) => present(config.sources.host.disk, "the host disk collector settings of the vector config").devices.excludes.some((pattern) => matchesGlob(device, pattern));

/** The names of the figures a board with a lease, a command that waits for cores and a readable host sends. */
function boardSends(): string[] {
  const services = [{ service: "bookctx.service", bytes: 0, recentBytes: 1024 ** 3 }];
  const sample = hostSample({ services, scopes: [scopeSample({ unit: "u", scope: "build.scope", bytes: 1024 ** 3, cores: 1 })] });
  const host = { sample, state: null, ledger: [lease({ scope: "build.scope" })], peaks: {}, runs: 1, couldHold: { cores: { wide: 0, fixed: 0 }, seconds: { wide: 0, fixed: 0 } } };
  const reads = { queue: { entries: [], max: 1, paused: false }, now: 0, load: 0, cores: 1, reviewing: 0, isStartShut: false, host, waits: [ask({ freeJobs: 0 })], earlier: new Map() };
  const flow = flowFigures("h", { own: null, github: null, repositories: [], limits: null, claude: null, deploy: { version: "v1.0.0", at: 0 }, now: 0 });
  const own = boardUseFigures("h", 1, { threads: { main: 1 }, gc: { minor: 1 }, programs: { git: 1 } });
  return [...boardFigures("h", reads), ...flow, ...own].map((sample) => sample.labels.__name__);
}

/** The metrics the dashboard queries. */
const queried = (): string[] => queriedBy(dashboard);

const panelTitled = (title: string) => dashboard.panels.find((panel) => panel.title === title);

/** The line fill each memory query of `panel` is drawn with, by the figure it asks for; undefined is the solid default. */
function lineFills(panel: Panel): Record<string, unknown> {
  const memory = (panel.targets ?? []).filter(({ expr }) => expr.includes("_bytes"));
  return Object.fromEntries(memory.map(({ refId, expr }) => {
    const own = (panel.fieldConfig?.overrides ?? []).filter(({ matcher }) => matcher.id === "byFrameRefID" && matcher.options === refId);
    const style = own.flatMap(({ properties }) => properties).find(({ id }) => id === "custom.lineStyle");
    return [/atomaut_\w+/.exec(expr)?.[0] ?? expr, (style?.value as LineStyle | undefined)?.fill];
  }));
}

test("HEY-496: the panels of the bottleneck figures are there, and each new figure is asked for", () => {
  for (const title of ["What holds us back now", "Who holds the cores", "Booked memory", "Commands waiting for cores", "Longest wait for cores", "Tickets that wait"]) assert.ok(panelTitled(title), title);
  const NEW = ["cores_total", "cores_free", "cores_runs", "cores_services", "cores_leased", "memory_free_bytes", "memory_leased_bytes", "memory_lease_used_bytes", "memory_waits", "memory_services_bytes", "core_waits", "core_wait_longest_seconds", "commands_waiting_otherwise", "tickets_waiting_on_tickets", "tickets_waiting_outside", "bottleneck"];
  const asked = new Set(queried());
  assert.deepEqual(NEW.map((name) => `atomaut_${name}`).filter((name) => !asked.has(name)), []);
});

test("HEY-496: the top line has words for every code, a no-figures text, and sits above the first row", () => {
  const top = present(panelTitled("What holds us back now"), "the panel titled What holds us back now");
  const words = present(present(top.fieldConfig, "the field config of the top panel").defaults.mappings, "the value mappings of the top panel")[0].options;
  assert.deepEqual(Object.keys(words).map(Number), Object.values(BOTTLENECK).toSorted((a, b) => a - b));
  assert.deepEqual(Object.values(words).map(({ text }) => text), ["Nothing: queued work is starting", "No work queued", "Cores", "Slots", "Tickets waiting on tickets", "Something else: see Queued tickets by reason"]);
  assert.equal(present(top.fieldConfig, "the field config of the top panel").defaults.noValue, "This host's board sends no figures");
  assert.ok(top.gridPos.y + top.gridPos.h <= present(dashboard.panels.find((panel) => panel.type === "row"), "the first row panel of the dashboard").gridPos.y);
});

test("HEY-560: a panel of its own shows booked beside used by lease name, the used line dashed and nothing stacked", () => {
  const panel = present(panelTitled("Booked and used memory"), "the panel titled Booked and used memory");
  const above = present(panelTitled("Booked memory"), "the panel titled Booked memory").gridPos;
  assert.deepEqual(panel.gridPos, { x: 0, y: above.y + above.h, w: 24, h: 8 });
  const expressions = (panel.targets ?? []).map((target) => target.expr).join(" ");
  for (const name of ["atomaut_memory_leased_bytes", "atomaut_memory_lease_used_bytes"]) assert.ok(expressions.includes(`sum by (name) (${name}`), name);
  const { custom } = present(panel.fieldConfig, "the field config of the booked and used panel").defaults;
  assert.equal(present(custom, "its custom settings").stacking?.mode, "none");
  assert.deepEqual(lineFills(panel), { atomaut_memory_leased_bytes: undefined, atomaut_memory_lease_used_bytes: "dash" });
});

test("HEY-528: a panel each shows the free cores a run could have held and the oldest 'could hold' line", () => {
  const cores = present(panelTitled("Free cores a run could have held"), "the panel titled Free cores a run could have held");
  const age = present(panelTitled("Oldest 'could hold' line"), "the panel titled Oldest could hold line");
  assert.ok(cores && age);
  const asked = queried();
  for (const name of ["atomaut_cores_could_hold", "atomaut_could_hold_seconds"]) assert.ok(asked.includes(name), name);
  for (const panel of [cores, age]) assert.equal(present(panel.fieldConfig, "the field config of the free cores or oldest panel").defaults.noValue, "This host's board sends no figures");
});

test("HEY-338: every metric the dashboard queries is one that Vector or the board sends", () => {
  const board = boardSends();
  const sent = new Set([...VECTOR_METRICS, ...board]);
  const asked = queried();
  assert.ok(asked.includes("atomaut_slots_used") && asked.includes("host_cpu_seconds_total"));
  assert.deepEqual(asked.filter((name) => !sent.has(name)), []);
});

test("HEY-338: Vector collects what those metrics come from, and ships the pressure counter", () => {
  assert.deepEqual(config.sources.host.collectors, ["cpu", "disk", "load", "memory", "filesystem", "temperature", "host"]);
  assert.deepEqual(present(config.transforms.pressure_metrics.metrics, "the metrics of the pressure transform in the vector config").map(({ namespace, name }) => `${namespace}_${name}`), ["host_pressure_seconds_total"]);
  assert.deepEqual(config.sinks.metrics.inputs, ["processor_sensor", "root_drive", "pressure_metrics", "collector_memory_metrics", "name_dropped_secrets"]);
});

test("HEY-338: a host with no temperature sensor, or no board figures, is said in words", () => {
  const noValue = (title: string) => dashboard.panels.find((panel) => panel.title === title)?.fieldConfig?.defaults.noValue;
  assert.equal(noValue("Processor temperature"), "No sensor on this host");
  for (const title of ["Queued tickets by reason", "Runs by state", "Is work queued?"]) assert.equal(noValue(title), "This host's board sends no figures", title);
  assert.equal(dashboard.title, "What holds us back");
  assert.equal(dashboard.uid, "what-holds-us-back");
});

test("HEY-338: drive activity leaves out partitions and mapped or mirrored volumes, and keeps whole drives", () => {
  assert.deepEqual(["sda1", "nvme0n1p2", "mmcblk0p1", "vda1", "xvda1", "md0", "dm-0", "loop3"].filter((device) => !isLeftOut(device)), []);
  assert.deepEqual(["sda", "nvme0n1", "mmcblk0", "vda", "xvda"].filter(isLeftOut), []);
});

test("HEY-338: the root drive is collected whatever its device is called, and once", () => {
  const { host, root_drive: root } = config.sources;
  assert.deepEqual(root.filesystem, { mountpoints: { includes: ["/"] } });
  assert.ok(present(host.filesystem.mountpoints.excludes, "the excluded mountpoints of the host filesystem collector").includes("/"));
});

test("HEY-581: a panel directly under booked and used memory shows booked and used cores by lease name, the used line dashed", () => {
  const panel = present(panelTitled("Booked and used cores"), "the panel titled Booked and used cores");
  const above = present(panelTitled("Booked and used memory"), "the panel titled Booked and used memory").gridPos;
  assert.deepEqual(panel.gridPos, { x: 0, y: above.y + above.h, w: 24, h: 8 });
  assert.deepEqual((panel.targets ?? []).map(({ expr }) => expr), ['sum by (name) (atomaut_cores_leased{host=~"$host"})', 'sum by (name) (atomaut_cores_lease_used{host=~"$host"})']);
  const { custom, noValue } = present(panel.fieldConfig, "the field config of the cores panel").defaults;
  assert.equal(present(custom, "its custom settings").stacking?.mode, "none");
  assert.equal(noValue, "This host's board sends no figures");
  const dashed = (panel.fieldConfig?.overrides ?? []).filter(({ properties }) => properties.some(({ id }) => id === "custom.lineStyle"));
  assert.deepEqual(dashed.map(({ matcher }) => matcher.options), ["B"]);
  const overlapping = dashboard.panels.filter((each) => each !== panel && each.gridPos.y < panel.gridPos.y + panel.gridPos.h && panel.gridPos.y < each.gridPos.y + each.gridPos.h);
  assert.deepEqual(overlapping.map(({ title }) => title), []);
});

test("HEY-677: two panels straight under processor use show the board's own, and the programs it starts", () => {
  const above = present(panelTitled("Processor use and job slots"), "the panel titled Processor use and job slots").gridPos;
  const cpu = present(panelTitled("The board's own processor use"), "the panel of the board's own processor use");
  const programs = present(panelTitled("Programs the board starts"), "the panel of the programs the board starts");
  assert.deepEqual([cpu.gridPos, programs.gridPos], [{ x: 0, y: above.y + above.h, w: 12, h: 8 }, { x: 12, y: above.y + above.h, w: 12, h: 8 }]);
  assert.deepEqual((cpu.targets ?? []).map(({ expr }) => expr), ['sum by (host) (rate(atomaut_board_cpu_seconds_total{host=~"$host"}[5m]))', 'sum by (thread) (rate(atomaut_board_thread_cpu_seconds_total{host=~"$host"}[5m]))']);
  assert.deepEqual((programs.targets ?? []).map(({ expr }) => expr), ['60 * topk(10, sum by (program) (rate(atomaut_board_programs_total{host=~"$host"}[5m])))']);
  for (const panel of [cpu, programs]) assertPlacedAlone(panel);
});

/** That `panel` says when no figure comes, and covers no other panel. */
function assertPlacedAlone(panel: Panel): void {
  assert.equal(present(panel.fieldConfig, "the field config of a board use panel").defaults.noValue, "This host's board sends no figures");
  const overlapping = dashboard.panels.filter((each) => each !== panel && areOverlapping(each.gridPos, panel.gridPos));
  assert.deepEqual(overlapping.map(({ title }) => title), []);
}

const areOverlapping = (one: Panel["gridPos"], other: Panel["gridPos"]): boolean =>
  one.y < other.y + other.h && other.y < one.y + one.h && one.x < other.x + other.w && other.x < one.x + one.w;
