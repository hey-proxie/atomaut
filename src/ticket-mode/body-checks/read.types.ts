import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { BodyChecks } from "./list.types.ts";

export type Kept = Readonly<{ at: number; list: BodyChecks | null }>;

/** What the reads are made through: the code host and the clock. */
export type Reads = Readonly<{ codeHost: CodeHost; now: () => number }>;
