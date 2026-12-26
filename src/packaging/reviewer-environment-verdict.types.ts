/** One run of the verdict door that the test sets up: the verdict word, the verdict's first line, the rest of it, and the directory to run in. */
export interface DoorRequest { directory: string; verdict: string; opener: string; body: string }

/** What one run of the verdict door left: its exit status, the reviews it posted, and what it wrote to stderr. */
export interface DoorOutcome { status: number | null; posted: string[]; stderr: string }
