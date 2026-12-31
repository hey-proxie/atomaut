import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";

/** The pull request a test seeds on the code host, when not an open one that closes NBF-1. */
export type Asked = Readonly<{ body?: string; state?: "open" | "merged" | "closed" }>;

/** How a test's code host answers who names a ticket. */
export type Host = Readonly<{ pullsNaming: NonNullable<CodeHost["pullsNaming"]> }>;
