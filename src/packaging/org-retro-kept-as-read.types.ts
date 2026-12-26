/** Called on each acceptance read with the count of reads made so far, and may cost the clock or throw. */
export type AcceptanceReadHook = (count: number) => void;
