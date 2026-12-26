import type { Answer, Body, Write } from "./index.types.ts";

/** The thrown error of a try that ended by throwing. */
export type Thrown = Readonly<{ error: unknown }>;

/** How a try ended: the route's answer or throw, and whether the tracker's failure is why. */
export type Tried = Readonly<{ answer: Answer; thrown: Thrown | null; transient: boolean }>;

/** What a write is made of when it is first asked for. */
export type Asked = Readonly<{ signature: string; path: string; body: Body; write: Write; startedAt: number }>;
