import type { CodeHost } from "../contracts/code-host.types.ts";

/** The operations the fake host has only when a test adds them. */
export type AddedByTests = "canPushTo" | "readArtifactFile" | "readArtifactFiles" | "readCallCounts" | "readAllowances";

/** The fake as a code host: it has every other optional operation. */
export type FakeHost = Required<Omit<CodeHost, AddedByTests>> & Pick<CodeHost, AddedByTests>;

/** A function that maps one item of a list to another value. */
export type ItemMap<T, U> = (item: T) => U;
