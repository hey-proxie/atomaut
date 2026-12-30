/** One button of a brief's `chairman-options` block. */
export type ChairmanOption = { id: string; label: string };

/** The buttons a brief offers, or why they cannot be read. */
export type OptionsReading = { options: ChairmanOption[]; problem: string | null; };
