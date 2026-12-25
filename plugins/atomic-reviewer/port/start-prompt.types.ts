import type { Seams } from "./port-context.types.ts";

/** A checkout's package note, which the board says of a checkout when it has one. */
export type PackageNote = { note?: string };

/** The options of a port over a green pull request: its base (none when undefined), the diff it works out, and the rest of the port's inputs. */
export type DiffPortOptions = { base: string | undefined; reviewDiff: Seams["reviewDiff"] };
