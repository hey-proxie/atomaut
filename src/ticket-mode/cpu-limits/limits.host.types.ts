/** A scope of busy processes to start: its slice, its name, how many spin, the properties it starts with, and the CPUs they are pinned to, if any. */
export type BusyScope = Readonly<{ slice: string; unit: string; count: number; properties?: readonly string[]; cpus?: string }>;

/** The busy processes started beside the booked work, and what limits them once both run, over the slice's directory and the booked work's scope. */
export type Hog = Readonly<{ unit: string; properties?: readonly string[]; hold?: (directory: string, booked: string) => Promise<void> }>;

/** The cores the booked work used, and the busy processes beside it when there were any. */
export type Used = Readonly<{ booked: number; hog: number }>;
