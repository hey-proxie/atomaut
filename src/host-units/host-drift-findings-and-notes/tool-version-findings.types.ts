import type { agreement, readFacts } from "../../lib/versions/tool-version-agreement-program.ts";
import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `readToolVersionAgreement`: the host, the clock, and the facts to compare, for tests. */
export type ToolVersionReadingOptions = { host?: HostConfig; now?: number; facts?: ReturnType<typeof readFacts>; };

/** The comparison of the runners' tool versions with the newest release, and the clock it was made at. */
export type ToolVersionReading = { now: number; result: ReturnType<typeof agreement>; };
