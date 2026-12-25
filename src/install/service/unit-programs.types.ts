// @ts-check
/** The types of `unit-programs.ts`: the place a terminal program is built at. */
import type { Env as Environment } from "../paths.types.ts";

/** Where a terminal program runs: everything it is built from but the release, and the machine's bun, or null when it has none. */
export type TerminalPlace = Readonly<{ machine: Readonly<{ env: Environment; home: string; session: string; port: number; root: string; path: string }>; bun: string | null }>;
