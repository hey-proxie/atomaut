/** What a scan reads through: a directory's entries, a file's text, who owns a path, the board's user and where `/proc` is. */
export type ForcedSaveSeams = Readonly<{
  list: (directory: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  ownerOf: (path: string) => Promise<number>;
  uid: number;
  procRoot: string;
}>;

/** The threads of one process seen waiting for a forced save: its program, and its run by the ticket's key or the unit, null outside every run. */
export type Waiter = Readonly<{ program: string; run: string | null; threads: number }>;

/** What one scan saw: the waiting processes, or the refusal that left it unable to say there are none. */
export type Scan = Readonly<{ waiters: readonly Waiter[] }> | Readonly<{ unreadable: string }>;

/** A scan and when its look was taken. */
export type KeptScan = Readonly<{ at: number; scan: Scan }>;

/** What the look at one process saw: what each thread waits in, and the process as a waiter when any waits for the commit. */
export type ProcessLook = Readonly<{ reads: readonly ThreadRead[]; waiter: Waiter | null }>;

/** Anything that holds a count of threads. */
export type Counted = Readonly<{ threads: number }>;

/** A process of a made-up `/proc`: its name, its `cgroup` text, what each thread waits in, whose it is and its command line. */
export type MadeUpProcess = Readonly<{ comm: string; cgroup: string; threads: readonly string[]; uid?: number; cmdline?: string }>;

/** A scan's answer when `wchan` could be read. */
export type CountedSaves = Extract<ForcedSavesRead, Readonly<{ waiting: number }>>;

/** The threads of one run, or of no run. */
export type RunThreads = Readonly<{ run: string | null; threads: number }>;

/** The threads of one program, by run, the most first. */
export type ProgramThreads = Readonly<{ program: string; threads: number; runs: readonly RunThreads[] }>;

/** What `GET /api/host` says of the forced saves of the last minute: every sighting of a waiting thread, by program and the most first, or why they cannot be read. */
export type ForcedSavesRead = Readonly<{ waiting: number; programs: readonly ProgramThreads[] }> | Readonly<{ unreadable: string }>;

/** What reading one thread's `wchan` came to: whether it waits for the commit, or the code it was refused with; both unset for a thread that ended. */
export type ThreadRead = Readonly<{ waits?: boolean; refused?: string }>;
