import type { Clock } from "../../sources/watched.types.ts";
import type { HostFiles } from "./host-files.types.ts";

/** An assertion that a command line only reads the system. */
export type ArgvAssertion = (argv: readonly string[]) => void;

/** Runs a command and gives what it printed. */
export type ArgvRunner = (argv: string[]) => Promise<string>;

/** What the real reads use: the clock, and the files `hostFiles` names; each defaults to the live host. */
export type WatchReadersOptions = Readonly<{ now?: Clock; files?: Partial<HostFiles> }>;
