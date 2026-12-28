/**
 * How the stand-ins hold: `gh` (for GH_SECONDS) and `herdr` (for HERDR_SECONDS, every call) with `"sleep"`, as the script's timed run does, or the gated ones until the file `gate` exists, which is how a test holds a `gh` call and the tick's `herdr agent list`
 * for exactly as long as it reads and so measures nothing with a clock. Both are asynchronous calls of the board thread, so they hold nothing of it.
 */
export type GhHold = Readonly<{ kind: "sleep" }> | Readonly<{ kind: "gate"; gate: string; doneLog: string }>;

/** The variables the preload that holds the board thread reads (`loop-load-hold.ts`): the file that starts the hold, the gate that ends it and the log it writes. */
export type BoardHold = Readonly<{ env: Readonly<Record<string, string>> }>;

/** What the throwaway instance is started with: its folder, its two ports, how the `gh` stand-in holds, whether the board thread is held, and whether it is quiet. */
export type ThrowawaySeams = { dir: string; port: number; uiPort: number; hold: GhHold; boardHold: BoardHold | null; quiet: boolean; passes?: "asked" };

/** The environment the throwaway instance runs in, and the logs its stand-ins write. */
export type ThrowawayRun = Readonly<{ env: NodeJS.ProcessEnv; ghLog: string; herdrLog: string }>;

/** What the host files of the throwaway instance are written from: its folder, the state folder, and its two ports. */
export type HostFilesInput = { dir: string; stateDirectory: string; port: number; uiPort: number };

/** What the stand-ins are written from: the throwaway folder, the folder they are put in, and how they hold. */
export type StandInsInput = { dir: string; stub: string; hold: GhHold };

/** What the environment of the throwaway instance is made from: its folder, the stand-ins' folder, the board thread's hold, and whether it is quiet. */
export type EnvironmentInput = { dir: string; stub: string; boardHold: BoardHold | null; quiet: boolean; passes?: "asked" };

/** How a memory base is removed: the account's own, which is never touched, and where one that is left is said. */
export type MemoryBaseRemoval = Readonly<{ accountBase?: string; say?: (line: string) => void }>;
