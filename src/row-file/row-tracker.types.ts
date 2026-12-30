import type { Tracker } from "../project/project-config.types.ts";

/** The tracker a row is filed in, and whether its Region was too unreadable to tell which one. */
export type TrackerChoice = { tracker: Tracker; unreadable: boolean; };

/** The answer to `--tracker=<key>`: the declared tracker, or the refusal that names every declared key. */
export type TrackerLookup = { tracker: Tracker; } | { refusal: string; };
