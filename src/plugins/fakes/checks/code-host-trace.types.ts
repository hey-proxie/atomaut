import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";

/** What the trace posts: the comments handed over by input, in order. */
export type FakeTrace = { inputComments: { repo: string; number: string; body: string }[] };

/** The operations of the trace over the world. */
export type TraceOperations = Pick<CodeHostRows, "commentOnRowByInput" | "rowSnapshotOf" | "apiTextOf" | "conditionalGetOf">;
