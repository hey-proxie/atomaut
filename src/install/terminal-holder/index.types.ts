/** A socket that listens on the port: its owner, and the process that holds it, or null when that cannot be seen. */
export type Listener = Readonly<{ uid: number; pid: number | null }>;

/** What is known of a process. A null is a thing that could not be read; `environment` holds only `SAME_AS_UNIT`. */
export type ProcessFacts = Readonly<{
  uid: number;
  ppid: number;
  /** When it started, so a pid that was reused is not taken for it. */
  startTime: string;
  cgroup: string | null;
  environment: Readonly<Record<string, string>> | null;
  /** The folder of its program. */
  folder: string | null;
}>;

/** The reads and signals this needs of the machine, and where its lines go. */
export type PortHost = Readonly<{
  /** The sockets listening where the unit would, or null when they cannot be read. */
  listeners: (port: number) => readonly Listener[] | null;
  /** The process `pid`, or null when it is gone. */
  process: (pid: number) => ProcessFacts | null;
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  pause: (ms: number) => void;
  say: (line: string) => void;
}>;

/** The service a control group is in, or null: `isUserUnit` says the user's own manager runs it, so `systemctl --user` acts on it. */
export type Service = Readonly<{ unit: string | null; isUserUnit: boolean }>;

/** Who holds a port: the user, and the process and its service where they can be seen. */
export type PortHolder = Service & Readonly<{ uid: number; pid: number | null }>;

/** The options of the stand-in machine of `fakePortHost`: its processes, who listens on the port, and the pids that outlive SIGTERM. */
export type FakePortOptions = Readonly<{ processes?: [number, ProcessFacts][]; listeners?: readonly Listener[] | false; ignoresTerm?: readonly number[] }>;

/** The release a plugin runs: its folder, that folder's name, such as `0.5.16-615f970e`, and whether it holds a launcher. */
export type PluginRelease = Readonly<{ directory: string; name: string; launcher: boolean }>;

/** Whether a path exists on the machine that is asked. */
export type PathExists = (path: string) => boolean;

/** What finding a release asks of the machine: whether a path exists, and its real path, or null when nothing is there. The default real path is this machine's; a stand-in for the files brings its own. */
export type PluginFiles = Readonly<{ exists: PathExists; realpath?: (path: string) => string | null }>;
