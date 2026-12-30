import type { Tracker } from "../../claim-runners-and-vocabulary.types.ts";

/** The tracker a key names, or the refusal that says why no tracker has it. */
export type TrackerLookup = { ok: true; tracker: Tracker; } | { ok: false; reason: string; };
