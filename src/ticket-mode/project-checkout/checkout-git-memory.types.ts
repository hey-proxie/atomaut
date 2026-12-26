/** A checkout as the reading sees it: the commit times (s) of what `HEAD` lacks of `origin/main`, oldest first, the branch it is on (`null` when detached), and whether it has the origin ref. */
export type MemoryCheckout = { lacks: number[]; branch: string | null; fetched: boolean };
