import type { UntypedFixture } from "./index.types.ts";

/** What one end-to-end ancestry read is given: the clone, the releases and changes it reads, and the calls it records. */
export type ReadAncestryInput = { clone: string; releases: UntypedFixture[]; merged: UntypedFixture[]; calls: string[] };
