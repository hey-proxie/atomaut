/** What the door's run rejects with: its exit status, `null` when it never ran, and what it wrote on stderr. */
export type DoorFailure = { status: number | null; stderr?: string; message: string };
