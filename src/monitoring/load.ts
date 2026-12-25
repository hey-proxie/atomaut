/**
 * `node src/monitoring/load.ts [--minutes=30] [--project=atomaut-monitoring] [--vector-pid=<pid>]`
 *
 * What the stack costs this host over the time given: bytes written to disk per second, memory, and the disk its volumes hold. The stack is the Compose project's containers and Vector with the
 * `journalctl` it starts. It reads cgroup and `/proc` counters and changes nothing.
 * @module
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { PROJECT } from "./install.ts";
import type { DeviceCheck, Load, LoadOptions, Part } from "./load.types.ts";

const MB = 1_000_000;
/** The ticket's limit for the load of recording (HEY-289). */
const WRITE_LIMIT_BYTES_PER_SECOND = 0.1 * MB;
const DEFAULT_MINUTES = 30;
const MS_PER_MINUTE = 60_000;

async function main(argv: string[]): Promise<void> {
  const { minutes, project, pid } = optionsOf(argv);
  const read = () => [...containerParts(project), vectorPart(pid)];
  const started = Date.now();
  const before = read();
  await sleep(minutes * MS_PER_MINUTE);
  const load = loadBetween(before, read(), (Date.now() - started) / 1000);
  console.log(loadReport(load, volumeSizes(project)));
}

function optionsOf(argv: string[]): LoadOptions {
  const { values } = parseArgs({ args: argv, options: { minutes: { type: "string" }, project: { type: "string", default: PROJECT }, "vector-pid": { type: "string" } } });
  const minutes = Number(values.minutes ?? DEFAULT_MINUTES);
  if (!(minutes > 0)) throw new Error("--minutes is a number above 0");
  const pid = values["vector-pid"] === undefined ? servicePid() : Number(values["vector-pid"]);
  return { minutes, project: values.project, pid };
}

function servicePid(): number {
  const show = ["--user", "show", "--property=MainPID", "--value", "monitoring-vector.service"];
  const pid = Number(execFileSync("systemctl", show, { encoding: "utf8" }));
  if (!pid) throw new Error("monitoring-vector.service is not running (or give --vector-pid)");
  return pid;
}

function containerParts(project: string): Part[] {
  const ids = docker(["ps", "--no-trunc", "--filter", `label=com.docker.compose.project=${project}`, "--format", '{{.ID}} {{.Label "com.docker.compose.service"}}']);
  if (ids === "") throw new Error(`no container of the Compose project ${project} is running`);
  return ids.split("\n").map((line) => containerPart(line));
}

/** The reading of one container, from a `line` of its id and its service name. */
function containerPart(line: string): Part {
  const [id, service] = line.split(" ", 2);
  const counter = (file: string) => readFileSync(`/sys/fs/cgroup/system.slice/docker-${id}.scope/${file}`, "utf8");
  return { name: service, written: writtenIn(counter("io.stat"), isStackedDevice), memory: heldMemory(Number(counter("memory.current")), counter("memory.stat")) };
}

/**
 * The bytes written in a cgroup's `ioStat`, counted once. On a stacked device (LVM, RAID) one write is listed for the device and again for each disk under it, so only the devices
 * `isStacked` says no to are added up.
 */
export function writtenIn(ioStat: string, isStacked: DeviceCheck): number {
  let total = 0;
  for (const line of ioStat.split("\n")) total += writtenOnLine(line, isStacked);
  return total;
}

/**
 * The bytes one line of a cgroup's `ioStat` says were written, or 0 for a stacked device or a line with no write count.
 * @param line one line of the `ioStat`
 * @param isStacked whether a device is stacked on others
 */
function writtenOnLine(line: string, isStacked: DeviceCheck): number {
  const [device, ...counters] = line.trim().split(/\s+/);
  const written = counters.find((counter) => counter.startsWith("wbytes="));
  return written === undefined || isStacked(device) ? 0 : Number(written.slice("wbytes=".length));
}

function isStackedDevice(device: string): boolean {
  const slaves = `/sys/dev/block/${device}/slaves`;
  return existsSync(slaves) && readdirSync(slaves).length > 0;
}

/** A cgroup's `current` memory without the file pages the kernel gives back when asked, which `memoryStat` lists: the figure `docker stats` shows. */
export function heldMemory(current: number, memoryStat: string): number {
  return current - Number(/^inactive_file (\d+)/m.exec(memoryStat)?.[1] ?? 0);
}

/** A user service's cgroup has no io controller, so Vector is read per process: `pid` and the `journalctl` it runs. */
function vectorPart(pid: number): Part {
  const processes = [pid, ...childrenOf(pid)];
  return {
    name: "vector",
    written: processes.reduce((total, each) => total + procCounter(`/proc/${each}/io`, "write_bytes"), 0),
    memory: processes.reduce((total, each) => total + procCounter(`/proc/${each}/status`, "VmRSS") * 1024, 0),
  };
}

/** A child is listed under the thread that started it, and Vector starts `journalctl` from a worker thread: so every thread of `pid` is asked. */
export function childrenOf(pid: number): number[] {
  return readdirSync(`/proc/${pid}/task`).flatMap((thread) => readFileSync(`/proc/${pid}/task/${thread}/children`, "utf8").trim().split(" ").filter(Boolean).map(Number));
}

export function procCounter(path: string, name: string): number {
  const found = new RegExp(String.raw`^${name}:\s+(\d+)`, "m").exec(readFileSync(path, "utf8"));
  if (found === null) throw new Error(`${path} has no ${name}`);
  return Number(found[1]);
}

/** The write rate of each part between the readings `before` and `after`, `seconds` apart. A part that is not in both, or whose counter went back, was restarted: the reading is refused. */
export function loadBetween(before: readonly Part[], after: readonly Part[], seconds: number): Load {
  const parts = before.map((part) => {
    const later = after.find((other) => other.name === part.name);
    if (later === undefined || later.written < part.written) throw new Error(`${part.name} was restarted during the measurement: measure again`);
    return { name: part.name, bytesPerSecond: (later.written - part.written) / seconds, memory: later.memory };
  });
  return { seconds, parts };
}

function volumeSizes(project: string): string {
  const volumes = docker(["system", "df", "--verbose", "--format", "{{range .Volumes}}{{.Name}} {{.Size}}\n{{end}}"]);
  return volumes.split("\n").filter((line) => line.startsWith(`${project}_`)).map((line) => `  volume ${line}`).join("\n");
}

function docker(arguments_: string[]): string {
  return execFileSync("docker", arguments_, { encoding: "utf8" }).trim();
}

export function loadReport(load: Load, volumes: string): string {
  const written = load.parts.reduce((total, part) => total + part.bytesPerSecond, 0);
  const memory = load.parts.reduce((total, part) => total + part.memory, 0);
  const rows = load.parts.map((part) => `  ${part.name}: ${megabytes(part.bytesPerSecond, 4)} MB/s written, ${megabytes(part.memory, 0)} MB of memory`);
  return [headline(load.seconds, written, memory), ...rows, volumes].join("\n");
}

function headline(seconds: number, written: number, memory: number): string {
  const verdict = written < WRITE_LIMIT_BYTES_PER_SECOND ? "under" : "NOT under";
  const limit = `the ${megabytes(WRITE_LIMIT_BYTES_PER_SECOND, 1)} MB/s limit`;
  return `Over ${Math.round(seconds)} s the stack wrote ${megabytes(written, 4)} MB/s, ${verdict} ${limit}, and holds ${megabytes(memory, 0)} MB of memory.`;
}

function megabytes(bytes: number, digits: number): string {
  return (bytes / MB).toFixed(digits);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main(process.argv.slice(2));
