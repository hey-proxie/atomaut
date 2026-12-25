/** One row of the list: the ticket, what it says, and the fix for a warning. A warning sets doctor's exit code, as every board row's warning does. */
export type ReliabilityRow = Readonly<{ name: string; detail: string; warning: boolean; fix: string | null }>;
