import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";

/** What one operation of the code host is answered with, or how a recorded one is called. */
export type HostAnswer = (...words: unknown[]) => unknown;

/** The code host's operations, as the guard's command asks them. */
export type HostRows = NonNullable<CodeHost["rows"]>;
