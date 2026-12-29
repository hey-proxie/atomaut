import type { writing } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";

/** A comment the tracker was asked to post. */
export type Said = Readonly<{ key: string; body: string }>;

/** How a run of the test ends: what it writes, what refuses its comment, and what is on the board before it starts. */
export type Told = Readonly<{ outcome?: Record<string, unknown>; refusal?: string; prepare?: (fixture: ReturnType<typeof writing>) => void }>;
