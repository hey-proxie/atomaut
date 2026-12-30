import type { TicketView } from "../../api/types.ts";
import type { useShell } from "../../shell/ShellProvider.tsx";
import type { QueueOptions } from "../tickets-model.types.ts";
import type { QueueNow } from "./use-queue-now.types.ts";
import type { BatchState, Selection } from "./use-queue-state.types.ts";

/** What the page's buttons do, and what they last said. */
export type TicketActions = Readonly<{
  /** A request is out: Queue waits for its answer before it can be pressed again. */
  busy: boolean;
  /** The server's sentence for the last action it refused, or null. */
  refusal: string | null;
  clearRefusal: () => void;
  /** What the last Queue its children said, or null. */
  notice: string | null;
  queueSelected: () => void;
  queueChildren: (ticket: TicketView) => void;
  grill: (ticket: TicketView) => void;
}>;

/** What the actions read and change: the selection, the next batch, what its options come to, and how the page learns of the queue an answer gives. */
export type ActionInputs = Readonly<{ selection: Selection; batch: BatchState; options: QueueOptions; learn: QueueNow["learn"] }>;

/** The shell values the actions use. */
export type Shell = ReturnType<typeof useShell>;

/** Everything one action needs: its inputs, the shell's values, and the setters of the page's state. */
export type ActionContext = ActionInputs & Readonly<{
  client: Shell["client"];
  config: Shell["config"];
  connection: Shell["connection"];
  queue: Shell["queue"];
  setBusy: (isBusy: boolean) => void;
  setRefusal: (refusal: string | null) => void;
  setNotice: (notice: string | null) => void;
}>;
