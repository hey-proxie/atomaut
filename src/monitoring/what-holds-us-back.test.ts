// @ts-check
/** HEY-338: the dashboard asks only for what Vector or the board sends, and Vector is configured to collect it */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { boardFigures } from "../ticket-mode/board-figures/figures.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { vectorConfig } from "./render.ts";

type Panel = Readonly<{ title: string; targets?: readonly { expr: string }[]; fieldConfig?: { defaults: { noValue?: string } } }>;

const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/what-holds-us-back.json"), "utf8")) as { uid: string; title: string; panels: Panel[] };

/** What Vector's sources and `log_to_metric` name each metric this dashboard may ask for. */
const VECTOR_METRICS = ["host_load1", "host_cpu_seconds_total", "host_pressure_seconds_total", "host_temperature_celsius", "host_disk_read_bytes_total", "host_disk_written_bytes_total", "host_filesystem_used_ratio"];

type HostSource = Readonly<{ collectors: string[]; disk?: { devices: { excludes: string[] } }; filesystem: { devices?: { includes: string[] }; mountpoints: { includes?: string[]; excludes?: string[] } } }>;

const config = parse(vectorConfig("/data", secretPatterns())) as { sources: { host: HostSource; root_drive: HostSource }; transforms: Record<string, { metrics?: { namespace: string; name: string }[] }>; sinks: { metrics: { inputs: string[] } } };

test("HEY-338: every metric the dashboard queries is one that Vector or the board sends", () => {
  const board = boardFigures("h", { queue: { entries: [], max: 1, paused: false }, now: 0, load: 0, cores: 1, reviewing: 0, isStartShut: false }).map((sample) => sample.labels.__name__);
  const sent = new Set([...VECTOR_METRICS, ...board]);
  const asked = dashboard.panels.flatMap((panel) => panel.targets ?? []).flatMap(({ expr }) => expr.match(/\b(?:host|atomaut)_[a-z0-9_]+/g) ?? []);
  assert.ok(asked.includes("atomaut_slots_used") && asked.includes("host_cpu_seconds_total"));
  assert.deepEqual(asked.filter((name) => !sent.has(name)), []);
});

test("HEY-338: Vector collects what those metrics come from, and ships the pressure counter", () => {
  assert.deepEqual(config.sources.host.collectors, ["cpu", "disk", "load", "memory", "filesystem", "temperature"]);
  assert.deepEqual(config.transforms.pressure_metrics!.metrics!.map(({ namespace, name }) => `${namespace}_${name}`), ["host_pressure_seconds_total"]);
  assert.deepEqual(config.sinks.metrics.inputs, ["processor_sensor", "root_drive", "pressure_metrics", "name_dropped_secrets"]);
});

test("HEY-338: a host with no temperature sensor, or no board figures, is said in words", () => {
  const noValue = (title: string) => dashboard.panels.find((panel) => panel.title === title)?.fieldConfig?.defaults.noValue;
  assert.equal(noValue("Processor temperature"), "No sensor on this host");
  for (const title of ["Queued tickets by reason", "Runs by state", "Is work queued?"]) assert.equal(noValue(title), "This host's board sends no figures", title);
  assert.equal(dashboard.title, "What holds us back");
  assert.equal(dashboard.uid, "what-holds-us-back");
});

test("HEY-338: drive activity leaves out partitions and mapped or mirrored volumes, and keeps whole drives", () => {
  const isLeftOut = (device: string) => config.sources.host.disk!.devices.excludes.some((pattern) => matchesGlob(device, pattern));
  assert.deepEqual(["sda1", "nvme0n1p2", "mmcblk0p1", "vda1", "xvda1", "md0", "dm-0", "loop3"].filter((device) => !isLeftOut(device)), []);
  assert.deepEqual(["sda", "nvme0n1", "mmcblk0", "vda", "xvda"].filter(isLeftOut), []);
});

test("HEY-338: the root drive is collected whatever its device is called, and once", () => {
  const { host, root_drive: root } = config.sources;
  assert.deepEqual(root.filesystem, { mountpoints: { includes: ["/"] } });
  assert.ok(host.filesystem.mountpoints.excludes!.includes("/"));
});
