import type { HerdrHost } from "./herdr-terminals.types.ts";

/** How the recording host differs from a plain one. */
export type Recording = Partial<HerdrHost> & Readonly<{ answers?: Answers }>;

/** What the recording herdr answers a verb with. */
export type Answers = (verb: string) => string;

/** One call of herdr's: the seam it went over, its arguments, its time limit, and what else the caller said of it. */
export type Sent = readonly [seam: "herdrCall" | "herdrAsync" | "herdrProbe", arguments_: string, timeoutMs: number, ...options: unknown[]];
