import type { TrackerWriting } from "../../plugins/contracts/tracker.ts";

import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import type { Placement } from "../run-filing/writer-placement.types.ts";
import { type WriterForm } from "../queue/queue-entries-and-outcomes.ts";

import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";
import { type Ticket } from "../ticket-source/source.ts";

/** The inputs of the brief of a writer that files tickets. */
export type WriterBriefInputs = {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  writing: TrackerWriting;
  renamed?: RenamedTools;
  team?: string | null;
  pickTeam: string | null;
  ticket?: Ticket;
  boardFiles?: boolean;
};

/** The inputs of the brief of one writer run. */
export type WriterRunInputs = {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  writing: TrackerWriting; renamed: RenamedTools; team: string | null; pickTeam: string | null;
};

/** What a writer's team is chosen from: the team, the team picked, and the writing. */
export type WriterTeamInput = { team: string | null; pickTeam: string | null; writing: TrackerWriting };
