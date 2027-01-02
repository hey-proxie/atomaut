/** Types of the tests of `due.ts`. */
import type { verdictOf } from "../triage.test.support.ts";

export type Judgement = NonNullable<Parameters<typeof verdictOf>[1]> & Readonly<{ secondLook?: "agrees" | "not-run"; members?: readonly string[] }>;
