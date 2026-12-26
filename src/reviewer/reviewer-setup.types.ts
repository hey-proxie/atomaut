/** What one run of the verdict door came to: its exit status, the `gh` calls it made in order, and its standard error. */
export type DoorRunResult = { status: number | null; calls: string[]; stderr: string; };
