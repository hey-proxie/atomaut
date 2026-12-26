/**
 * Where the server of a session runs. `where` names the cgroup or process group, so a failing row can say it.
 * Herdr holds every worker's pane, so a server in its own unit survives a restart of the instance, the ui or the terminal, while one inside the instance's cgroup dies with the instance and every pane with it.
 * A server elsewhere survives a restart, but one the instance started itself carries the instance's working directory.
 * A place that cannot be read is `unknown`, and `unknown` is never read as the unit.
 */
export type HerdrPlace =
  | { kind: "none" }
  | { kind: "unit"; where: string }
  | { kind: "instance"; where: string }
  | { kind: "elsewhere"; where: string }
  | { kind: "unknown"; why: string };

/** A process: its id, and its argument vector. */
export type Proc = { pid: number; argv: readonly string[] };

/** Every read the place check makes, each injected, so a test drives it without a host. */
export type PlaceReads = Readonly<{
  platform: NodeJS.Platform;
  /** The herdr session the workers run in: `tickets.herdrSession`. */
  session: string;
  processes: () => readonly Proc[] | null;
  /** Linux: a process's cgroup path, from the `0::` line of `/proc/<pid>/cgroup`, or null when it cannot be read. */
  cgroupOf: (pid: number) => string | null;
  /** Linux: a unit's control group, `""` when systemd gives it none (not running), or null when systemd cannot say. */
  unitCgroup: (unit: string) => string | null;
  /** macOS: a process's process group, or null when it cannot be read. */
  groupOf: (pid: number) => number | null;
  /** macOS: the pid launchd runs a job as, or null when it runs none. */
  jobPid: (label: string) => number | null;
}>;

/** The pids of the herdr and instance launchd jobs, and the process groups they run in. */
export type LaunchdJobs = Readonly<{ herdrJob: number | null; herdrGroup: number | null; instanceGroup: number | null }>;

/** The control groups of the herdr and instance systemd units. */
export type CgroupJobs = Readonly<{ herdr: string; instance: string }>;

/** A server that runs and can be read: where it is, judged against the units. */
export type ServerLocation = { kind: "unit" | "elsewhere" | "instance"; where: string };

/** Where one server of the session is: a located server, or one whose place cannot be read. */
export type ServerPlace = ServerLocation | Extract<HerdrPlace, { kind: "unknown" }>;

/** What a command's run gave back: its exit status, when it has one, and its output. */
export type ExitedRun = { status: number | null; stdout: string };

/** Reads where one server of the session is, by its process id. */
export type PlaceOf = (pid: number) => ServerPlace;
