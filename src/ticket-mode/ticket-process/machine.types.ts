// @ts-check
/** What the board's pass reads and does on the machine. */
export type UnitSeams = Readonly<{
  /** The units of ticket processes that live now; rejects with what systemd said, as on a host without it. */
  liveUnits: () => Promise<readonly string[]>;
  /** Stop a unit and everything in it, and wait until it has ended; rejects with what systemd said. */
  stop: (unit: string) => Promise<void>;
}>;

/** What clears one unit of this user's manager, and reads how it stands after. */
export type UnitCleaner = Pick<UnitSeams, "stop"> & Readonly<{
  /** Forget that a unit failed; rejects with what systemd said, as for a unit it no longer holds. */
  resetFailed: (unit: string) => Promise<void>;
  /** The unit's `ActiveState`, which is `inactive` for a unit systemd does not hold; rejects with what systemd said. */
  activeState: (unit: string) => Promise<string>;
}>;

/** A lock file that was taken. */
export type Lock = Readonly<{ release: () => void }>;

/** A lock file that a live process holds: the pid of its holder. */
export type LockHeld = Readonly<{ holder: number }>;

/** What `atomaut process` reads and does on the machine. */
export type ProcessMachine = UnitSeams & Readonly<{
  /** `systemd-run --user` with `args`; rejects with what it said. */
  launch: (commandArguments: readonly string[]) => Promise<void>;
  /** Why `port` cannot be bound, or null when it can. */
  portProblem: (port: number) => Promise<string | null>;
  /** Whether `port` accepts a connection on 127.0.0.1. */
  accepts: (port: number) => Promise<boolean>;
  /** Whether the health address answers well. */
  isHealthy: (address: string) => Promise<boolean>;
  /** The run's unit of the scope the caller is in, or null outside every run's scope. */
  callerUnit: () => string | null;
  /** Take the lock file at `path`, or say which live process has it; one whose holder is gone is taken over. */
  lock: (path: string) => Lock | LockHeld;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}>;
