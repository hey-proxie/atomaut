import type { Exposure } from "../../plugins/contracts/exposure.types.ts";

/** A service the exposure serves: `ui` or `terminal`, the port it is served on, the loopback port it listens on and the exposure proxies to, and the exposure that serves it. */
export type Served = Readonly<{ name: "ui" | "terminal"; port: number; local: number; exposure: Exposure }>;

/** What {@link reapplyServes} found at one served service's port: this board's entry already there, put back, another's (left alone), or a port it could not read or serve. */
export type ServeCheck = Readonly<{ service: "ui" | "terminal"; state: "present" | "reapplied" | "foreign" | "refused"; port: number | null; why?: string }>;
