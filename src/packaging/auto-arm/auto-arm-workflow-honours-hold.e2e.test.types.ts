/** What one run of the arming step left: its exit status, its output and the `gh` writes it made. */
export type Outcome = { status: number | null, stdout: string, writes: string[] };
