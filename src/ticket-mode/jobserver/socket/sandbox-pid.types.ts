/** What the lookup of a sandboxed pid reads of the host: each read answers nothing, and never throws, for what is gone or refused. */
export type PidReads = Readonly<{
  /** The pid namespace of the process `pid`, as `/proc/<pid>/ns/pid` names it, or null. */
  namespace: (pid: number | "self") => Promise<string | null>;
  pids: () => Promise<readonly number[]>;
  /** The text of `/proc/<pid>/status`, or "". */
  status: (pid: number) => Promise<string>;
}>;

/** The host's pid of the process that the pid namespace `namespace` knows as `pid`. */
export type HostPidOf = (pid: number, namespace: string) => Promise<number>;

/** A read of the host, which may reject. */
export type Read<T> = () => Promise<T>;
