/** Whether the fetch of origin/main worked, and the reason it did not when it failed. */
export type FetchState = { ok: true; } | { ok: false; why: string; };

/** One file as origin/main has it: its text when it was read, whether origin/main was asked, and why. */
export type FileReading = { text: string | null; asked: boolean; why: string; };

/** The memo of the fetch of origin/main: its state once the fetch has been tried, and nothing before. */
export type FetchMemory = { state: FetchState | undefined };

/** One directory as origin/main has it: its files when they were read, whether origin/main was asked, and why. */
export type DirectoryReading = { files: Map<string, string> | null; asked: boolean; why: string; };
