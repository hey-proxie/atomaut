import type { ReadText } from "./index.types.ts";

/** The canary's options as the host file's `machineryCanary` block sets them: a flag, and the numbers that bound a reading. */
export type CanaryOptions = { enabled: boolean, windowMinutes: number, degradeFactor: number, minRise: number, suppressionMinutes: number };

/** What the canary's options reader hands back: the options in force, and the problem with the host file's block if there is one. */
export type CanaryOptionsReading = { options: Readonly<CanaryOptions>, problem: string | null };

/** Where the canary's options are read from: the `host.json` path, and the function that reads its text. */
export type CanaryOptionsSource = { path?: string; read?: ReadText };

/** The `machineryCanary` block as the reader finds it in `host.json`: the raw block, or the problem that stops it being read. */
export type CanaryBlockRead = { block: unknown } | { problem: string };
