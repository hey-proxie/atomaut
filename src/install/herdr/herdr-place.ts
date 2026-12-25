// @ts-check
import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { readOrNull } from "../paths.ts";
import type { Run, ServiceDeps as ServiceDependencies } from "../service.ts";
import type { CgroupJobs, ExitedRun, HerdrPlace, LaunchdJobs, PlaceOf, PlaceReads, Proc, ServerLocation, ServerPlace } from "./herdr-place.types.ts";

/** The units the place is judged against: their names in the service manager. */
export const HERDR_UNIT = { systemd: "atomaut-herdr.service", launchd: "io.github.atomaut.herdr" } as const;
const INSTANCE_UNIT = { systemd: "atomaut-instance.service", launchd: "io.github.atomaut.instance" } as const;

/** Whether the control group `cgroup` is that of `unit`, or inside it; never for a unit with none (`""`). */
export const isWithin = (cgroup: string, unit: string): boolean => unit !== "" && (cgroup === unit || cgroup.startsWith(`${unit}/`));

/** How bad a place is for a restart of the instance: the worst of several servers is the one reported. */
const SEVERITY: Readonly<Record<"unit" | "elsewhere" | "instance", number>> = { unit: 0, elsewhere: 1, instance: 2 };

/**
 * Where the herdr server of `session` runs on this host.
 * @param services the platform, run, read and uid seams of the host
 * @param session the herdr session the workers run in
 */
export const hostHerdrPlace = (services: Pick<ServiceDependencies, "platform" | "run" | "read" | "uid">, session: string): HerdrPlace => herdrPlace(hostReads(services, session));

/**
 * The reads of this host: `/proc` and systemd on Linux, `ps` and launchd on macOS.
 * @param services the platform, run, read and uid seams of the host
 * @param session the herdr session the workers run in
 */
export function hostReads(services: Pick<ServiceDependencies, "platform" | "run" | "read" | "uid">, session: string): PlaceReads {
  const { platform, run } = services;
  return {
    platform, session,
    processes: () => (platform === "darwin" ? psProcesses(run) : linuxProcesses()),
    cgroupOf: (pid) => hostCgroupOf(services, pid),
    unitCgroup: (unit) => systemdCgroupOf(run, unit),
    groupOf: (pid) => numberOf(run("ps", ["-o", "pgid=", "-p", String(pid)])),
    jobPid: (label) => launchdPidOf(services, label),
  };
}

function hostCgroupOf(services: Pick<ServiceDependencies, "read">, pid: number): string | null {
  const text = services.read(`/proc/${pid}/cgroup`);
  return text === null ? null : cgroupPath(text);
}

function systemdCgroupOf(run: Run, unit: string): string | null {
  const result = run("systemctl", ["--user", "show", "--property=ControlGroup", "--value", unit]);
  return result.status === 0 ? result.stdout.trim() : null;
}

function launchdPidOf(services: Pick<ServiceDependencies, "run" | "uid">, label: string): number | null {
  const { run } = services;
  const result = run("launchctl", ["print", `gui/${services.uid}/${label}`]);
  const match = /^\s*pid = (\d+)\s*$/m.exec(result.stdout);
  return match !== null && result.status === 0 ? Number(match[1]) : null;
}

/**
 * The cgroup path a `/proc/<pid>/cgroup` file names: its unified (`0::`) line, or null on a host that has none.
 * @param text the contents of a `/proc/<pid>/cgroup` file
 */
export function cgroupPath(text: string): string | null {
  const line = text.split("\n").find((entry) => entry.startsWith("0::"));
  return line === undefined ? null : line.slice("0::".length);
}

/** Every process in `/proc`, with its command line. A process that exits while it is read is skipped. */
function linuxProcesses(): Proc[] | null {
  const entries = procEntries();
  if (entries === null) return null;
  return entries.filter((entry) => /^\d+$/.test(entry)).flatMap((entry) => {
    const cmdline = readOrNull(`/proc/${entry}/cmdline`);
    return cmdline === null ? [] : { pid: Number(entry), argv: cmdline.split("\0").filter((argument) => argument !== "") };
  });
}

function procEntries(): string[] | null {
  try {
    return readdirSync("/proc");
  } catch {
    return null;
  }
}

/**
 * Every process from `ps`, whose arguments are split on spaces: a herdr path with a space in it is not one this reads.
 * @param run the seam that runs a command and returns its status and output
 */
function psProcesses(run: Run): Proc[] | null {
  const result = run("ps", ["-axww", "-o", "pid=,args="]);
  if (result.status !== 0) return null;
  return result.stdout.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    return match === null ? [] : { pid: Number(match[1]), argv: match[2].split(/\s+/) };
  });
}

function numberOf(result: ExitedRun): number | null {
  const text = result.stdout.trim();
  return result.status === 0 && /^\d+$/.test(text) ? Number(text) : null;
}

/**
 * Where the server of `reads.session` runs. No server is `none`. Linux: a server whose cgroup is the herdr unit's, or inside it, is `unit`; the instance unit's, `instance`; any other, `elsewhere`
 * (the old transient scope, or one started by hand). macOS: the pid launchd runs the herdr job as, or a process in its group, is `unit`; a process in the instance job's group, `instance`.
 * @param reads the reads of the host, from `hostReads` or a test's fakes
 */
export function herdrPlace(reads: PlaceReads): HerdrPlace {
  if (reads.platform !== "linux" && reads.platform !== "darwin") return { kind: "unknown", why: `${reads.platform} is not a platform the instance runs on` };
  const processes = reads.processes();
  if (processes === null) return { kind: "unknown", why: "the process list cannot be read" };
  const servers = processes.filter((proc) => isHerdrServer(proc.argv, reads.session));
  if (servers.length === 0) return { kind: "none" };
  return reads.platform === "linux" ? inCgroup(servers, reads) : inProcessGroup(servers, reads);
}

function inProcessGroup(servers: readonly Proc[], reads: PlaceReads): HerdrPlace {
  const [herdrJob, instanceJob] = [reads.jobPid(HERDR_UNIT.launchd), reads.jobPid(INSTANCE_UNIT.launchd)];
  const groupOfJob = (job: number | null) => (job === null ? null : reads.groupOf(job));
  const [herdrGroup, instanceGroup] = [groupOfJob(herdrJob), groupOfJob(instanceJob)];
  return worstPlace(servers, (pid) => placeByGroup(pid, { herdrJob, herdrGroup, instanceGroup }, reads));
}

function placeByGroup(pid: number, { herdrJob, herdrGroup, instanceGroup }: LaunchdJobs, reads: PlaceReads): ServerPlace {
  const group = reads.groupOf(pid);
  if (group === null) return { kind: "unknown", why: `the process group of pid ${pid} cannot be read` };
  const where = `process group ${group}`;
  const isHerdr = pid === herdrJob || (herdrGroup !== null && group === herdrGroup);
  if (isHerdr) return { kind: "unit", where };
  if (instanceGroup !== null && group === instanceGroup) return { kind: "instance", where };
  return { kind: "elsewhere", where };
}

/** The worst of the places `placeOf` reads for `servers`, one by one: the first server that cannot be read ends it as `unknown`. */
function worstPlace(servers: readonly Proc[], placeOf: PlaceOf): HerdrPlace {
  const places: ServerLocation[] = [];
  for (const place of placesOf(servers, placeOf)) {
    if (place.kind === "unknown") return place;
    places.push(place);
  }
  return worst(places);
}

/** The places `placeOf` reads for `servers`, one by one, each read only when the one before it was located. */
function* placesOf(servers: readonly Proc[], placeOf: PlaceOf): Generator<ServerPlace> {
  for (const { pid } of servers) yield placeOf(pid);
}

function worst(places: readonly ServerLocation[]): HerdrPlace {
  const [first, ...rest] = places;
  if (first === undefined) throw new TypeError("no server place to take the worst of");
  let chosen = first;
  for (const place of rest) {
    if (SEVERITY[place.kind] > SEVERITY[chosen.kind]) chosen = place;
  }
  return chosen;
}

function inCgroup(servers: readonly Proc[], reads: PlaceReads): HerdrPlace {
  const herdr = reads.unitCgroup(HERDR_UNIT.systemd);
  const instance = reads.unitCgroup(INSTANCE_UNIT.systemd);
  if (herdr === null || instance === null) return { kind: "unknown", why: "systemd does not say the control groups of the herdr and instance units" };
  return worstPlace(servers, (pid) => placeByCgroup(pid, { herdr, instance }, reads));
}

function placeByCgroup(pid: number, { herdr, instance }: CgroupJobs, reads: PlaceReads): ServerPlace {
  const cgroup = reads.cgroupOf(pid);
  if (cgroup === null) return { kind: "unknown", why: `/proc/${pid}/cgroup cannot be read` };
  if (isWithin(cgroup, herdr)) return { kind: "unit", where: cgroup };
  if (isWithin(cgroup, instance)) return { kind: "instance", where: cgroup };
  return { kind: "elsewhere", where: cgroup };
}

/** Whether `argv` is a herdr server of `session`: `herdr`, `server`, and `--session <session>`, as `herdr --session tickets server` is started. */
export function isHerdrServer(argv: readonly string[], session: string): boolean {
  return basename(argv[0] ?? "") === "herdr" && argv.includes("server") && argv.some((argument, index) => argument === "--session" && argv[index + 1] === session);
}
