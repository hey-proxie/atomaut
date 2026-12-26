import type { FakeChecksAndClaims } from "../repository/code-host-fake-state.types.ts";

export type ChecksScope = { state: FakeChecksAndClaims; calls: string[] };
