/** Types of `standing.ts`. */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Note } from "../triage.types.ts";

/** A kept verdict that stands, with the held group of its note, the note as it was judged, and whether a person opened any of its findings again. */
export type Standing = Readonly<{ kept: TriageVerdict; group: HeldGroup; note: Note; isReopened: boolean }>;
