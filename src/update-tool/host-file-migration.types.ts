import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

/** The start of the program, or a test's stand-in for it. */
export type StartProgram = (file: string, commandArguments: string[], options: SpawnSyncOptionsWithStringEncoding) => Pick<SpawnSyncReturns<string>, "status" | "signal" | "stdout" | "stderr">;

/** The checkout whose program is run, the host file it migrates, and where its lines go. */
export type CheckoutMigration = { root: string; hostPath: string; start?: StartProgram; out?: Pick<Console, "log" | "error"> };

/** How a test's `updateCheckout` ends: what the start of the program answers. */
export type Ending = Partial<ReturnType<StartProgram>>;
/** The checkout a test updates: whether the release moves it, whether it holds the program, and how the program ends. */
export type CheckoutCase = { moves?: boolean; hasProgram?: boolean; ending?: Ending };
/** The lines a test captures from an update. */
export type SaidLines = { log: string[]; error: string[] };
/** A host file and the names in its folder, as an update left them. */
export type MigratedHostFile = { text: string; files: string[] };
/** How the program ended. */
export type ProgramEnding = Pick<SpawnSyncReturns<string>, "status" | "signal">;
/** A file a test's release commits, by its path in the repository. */
export type ReleasedFile = { path: string; text: string };
/** The body of a test that may set or delete `ATOMAUT_HOST`. */
export type HostNameBody<Result> = () => Promise<Result>;
