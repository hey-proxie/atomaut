import type { poolFixture } from "../pool-fixture.ts";

export type Fixture = ReturnType<typeof poolFixture>;

export type Clock = { now: number };

export type Written = Readonly<{ key: string; outcome: Record<string, unknown>; at: number }>;
