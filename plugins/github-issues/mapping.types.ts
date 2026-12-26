/** The status a workflow state is read from: its state and its state reason. */
export type StateStatus = Readonly<{ state: string; state_reason: string | null }>;
