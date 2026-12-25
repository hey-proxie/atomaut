/** A working note of a run: its text, whether the run has stalled, and whether it waits on someone. */
export type WorkingNote = Readonly<{ text: string; stalled: boolean; waiting: boolean }>;
