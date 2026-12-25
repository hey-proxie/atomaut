/** What a test's port over clones is told: the labels the herd lists as idle, and the labels whose head is held. */
export type PortOverOptions = { listed?: string[]; heads?: string[] };

/** A review status the fake code host holds: its id, what it says and when it was created. */
export type StatusEntry = { id: number; description: string; created: number };
