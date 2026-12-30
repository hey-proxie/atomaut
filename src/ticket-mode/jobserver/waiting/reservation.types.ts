import type { asked } from "../desk.test.support.ts";
import type { World } from "../desk.test.support.types.ts";
import type { Desk } from "../desk.ts";

/** What of an ask says how few jobs it may start with. `elastic` is that its holder asks again, so it starts on what is free. */
export type LeastOf = Readonly<{ jobs?: number; minJobs?: number; single?: boolean; elastic?: boolean }>;

/** The answers an ask of a test was given: what `asked` returns. */
export type Asked = ReturnType<typeof asked>;

/** The desk of a test with the small asks that keep coming, and the ones it has answered. */
export type Small = Readonly<{ desk: Desk; world: World; small: Asked[] }>;

/** The `minJobs` an ask names, when it names one. */
export type LeastOption = Readonly<{ minJobs?: number }>;

/** How long a wide ask waited, and the jobs it was granted. */
export type WaitedAndJobs = Readonly<{ waitedMs: number; jobs: number }>;
