import type { Failure } from "../../test/fixtures.types.ts";

/** A page as the lifecycle tests draw it: its address, and how it is drawn when its read fails as `fails`. */
export type PageFixture = Readonly<{ path: string; draw: (fails: Failure) => void }>;
