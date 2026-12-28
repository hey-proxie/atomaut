import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import type { Placement } from "./writer-placement.types.ts";
/** What the brief is written from. */
export type BoardFiledBrief = Readonly<{
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string; team: string | null; pickTeam: string | null; writing: TrackerWriting;
}>;
