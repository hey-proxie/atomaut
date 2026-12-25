import type { WritersView } from "../api/types.ts";
import type { useShell } from "../shell/ShellProvider.tsx";
import type { NewTicketForm } from "./new-ticket-model.types.ts";
import type { Run, Setter } from "./use-writer-runs.types.ts";

/** Where the request is: not sent, being sent, or refused with the server's sentence. An accepted request is a run in the strip, so the form is empty again. */
export type Sending = Readonly<{ phase: "idle" } | { phase: "sending" } | { phase: "refused"; sentence: string }>;

/** The New ticket request: its form and its change, where it is sent, whether it can be sent, and the send. */
export type NewTicketRequest = Readonly<{
  form: NewTicketForm;
  change: (fields: Partial<NewTicketForm>) => void;
  sending: Sending;
  /** Whether the request can be sent now, and what it says when it cannot (`writerStart`'s reason). */
  start: Readonly<{ enabled: boolean; reason: string | null }>;
  send: () => void;
}>;

/** Takes the runs the server answered an accepted request with. */
export type AcceptedRuns = (view: WritersView) => void;

/** The parts of the shell a request is sent with. */
export type Shell = Pick<ReturnType<typeof useShell>, "client" | "config" | "connection">;

/** The inputs of sending a request. */
export type SendInputs = Readonly<{
  shell: Shell;
  form: NewTicketForm;
  start: NewTicketRequest["start"];
  sending: Sending;
  setForm: Setter<NewTicketForm>;
  setSending: Setter<Sending>;
  accepted: AcceptedRuns;
}>;

/** The arguments of a refused request: the tab it was sent from, and the server's sentence. */
export type RefuseArguments = Readonly<{ tab: Window | null; sentence: string; setSending: Setter<Sending> }>;

/** The arguments of pointing the tab at the run's terminal. */
export type PointRunTabArguments = Readonly<{ tab: Window | null; run: Run | undefined; shell: Shell }>;
