import type { Environment } from "./paths.types.ts";

/** The program a terminal runs: its arguments, its environment and the folder it starts in. */
export type TerminalProgram = Readonly<{ argv: string[]; environment: Record<string, string>; workingDirectory: string }>;

/** The session and port the terminal service serves. */
export type TerminalTarget = { session: string; port: number };

/** A terminal built from a prebuilt release, which runs the release's own program. */
export type TerminalFromRelease = Readonly<{ release: string; launcher: boolean; bun: string | null }>;

/** A terminal built from the plugin's source, which runs under `bun`. */
export type TerminalFromSource = Readonly<{ release?: null; bun: string }>;

/**
 * What the terminal's program is built from. `root` is the plugin's installed folder. With a `release`, the folder of the prebuilt release to run, bun only adds itself to PATH when the machine has one;
 * without one, the plugin runs from its source, under `bun`.
 */
export type TerminalOptions = Readonly<{ env: Environment; home: string; session: string; port: number; root: string; path: string }>
  & (TerminalFromRelease | TerminalFromSource);

/** A plugin's folder and the time it was seen, for a test of the terminal's directories. */
export type DatedRoot = { root: string; at: number };
